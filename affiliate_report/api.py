"""The local server of the Windows app.

Since v3.2 every business record lives in Cloud Firestore and the web app reads and writes it directly. This server
serves the static web app, reports the version, platform and capabilities, and runs the Windows self-updater and the
desktop controls. Since v3.3 the Android app has no server: it serves the export itself and checks updates in the
page. It never reads or writes business data: an old SQLite database on disk is only looked at read-only
(legacy_data.py).
"""

from __future__ import annotations

import os
import secrets
import sys
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Callable, Literal

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from starlette.middleware.gzip import GZipMiddleware

from .auth import is_loopback_host
from .legacy_data import legacy_database_path, legacy_unmigrated
from .static_export import StaticExportFiles, service_worker_response
from .updater import (
    INSTALL_CONFIRMATION_PHRASE,
    UpdateError,
    check_for_update,
    download_latest_update,
    public_update_issue,
    read_update_status,
    schedule_installer,
    write_update_status,
)
from .version import APP_VERSION

class InstallUpdateRequest(BaseModel):
    confirmation: str


def _cors_origins() -> list[str]:
    # No cross-origin access unless a developer opts in (run_api.py does for the Next.js dev server).
    raw = os.getenv("API_CORS_ORIGINS", "")
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


def _automatic_update_supported(app: FastAPI) -> bool:
    return (
        os.name == "nt"
        and bool(getattr(sys, "frozen", False))
        and callable(getattr(app.state, "update_shutdown", None))
    )


def _desktop_shutdown_supported(app: FastAPI) -> bool:
    return _automatic_update_supported(app) and bool(os.getenv("DESKTOP_CONTROL_TOKEN"))


def _capability(available: bool, reason: str | None = None) -> dict[str, Any]:
    return {"available": available, "reason": None if available else reason}


def _runtime_platform() -> Literal["windows", "web"]:
    configured = (
        os.getenv("APP_PLATFORM", "").strip().lower()
        or os.getenv("AFFILIATE_RUNTIME_PLATFORM", "").strip().lower()
    )
    if configured in {"windows", "web"}:
        return configured  # type: ignore[return-value]
    # Windows is the default, also when tests run on a Linux runner; a plain web server sets APP_PLATFORM=web.
    return "windows"


def _runtime_capabilities(app: FastAPI) -> dict[str, Any]:
    runtime_platform = _runtime_platform()
    windows = runtime_platform == "windows"
    update_reason = "Trình cập nhật Windows chỉ khả dụng trong ứng dụng Windows đã cài đặt."
    return {
        "runtime_platform": runtime_platform,
        "update_check": _capability(windows, update_reason),
        "update_install": _capability(
            windows and _automatic_update_supported(app),
            "Cài tự động chỉ khả dụng trong bản Windows đã cài đặt." if windows else update_reason,
        ),
        # The old local database holds data no cloud migration moved: the web app asks to install v3.1.0 first.
        "legacy_unmigrated": app.state.legacy_unmigrated,
    }


def _require_capability(capability: dict[str, Any]) -> None:
    if not capability["available"]:
        raise HTTPException(status_code=409, detail=capability["reason"])


def _start_update_worker(target: Callable[[], None]) -> None:
    threading.Thread(target=target, name="app-updater", daemon=True).start()


def create_app() -> FastAPI:
    app = FastAPI(
        title="Affiliate Report local server",
        description="Static web app, version, updater and desktop controls: loopback only, no business data.",
        version=APP_VERSION,
    )
    legacy_database = legacy_database_path()
    # The updater keeps its downloads, status and logs next to where the old database is (or would be).
    app.state.data_dir = legacy_database.parent
    app.state.data_dir.mkdir(parents=True, exist_ok=True)
    app.state.legacy_unmigrated = legacy_unmigrated(legacy_database)
    app.state.update_lock = threading.Lock()
    # Same format as update-status.json timestamps, so the two compare as strings.
    app.state.started_at = datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")
    app.state.update_scheduled = False

    origins = _cors_origins()
    if "*" in origins:
        raise ValueError("API_CORS_ORIGINS không được dùng * khi cookie credentials được bật.")
    if origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=origins,
            allow_credentials=True,
            allow_methods=["GET", "POST", "OPTIONS"],
            allow_headers=["Accept", "Content-Type", "X-Desktop-Control-Token"],
        )
    # The static export is served by this same process; compressing text assets speeds up first paint.
    app.add_middleware(GZipMiddleware, minimum_size=500, compresslevel=6)

    def local_owner(request: Request) -> None:
        """The person at this device: a loopback request."""
        if (
            request.client is None
            or not is_loopback_host(request.client.host)
            or not is_loopback_host(request.url.hostname)
        ):
            raise HTTPException(status_code=403, detail="Local auth is restricted to loopback")

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "app_version": APP_VERSION}

    @app.get("/auth/me")
    def me(_: None = Depends(local_owner)) -> dict[str, Any]:
        # The signed-in cloud user is who you are; this only adds the exit button of the installed desktop app.
        desktop_app = _desktop_shutdown_supported(app)
        return {
            "desktop_app": desktop_app,
            "desktop_control_token": os.getenv("DESKTOP_CONTROL_TOKEN") if desktop_app else None,
        }

    @app.get("/api/v1/meta")
    def meta(_: None = Depends(local_owner)) -> dict[str, Any]:
        return {
            # Hiện ngay ở thanh bên: trước đây chỉ owner xem được, nằm sâu trong Cài đặt >
            # Cập nhật, nên người báo lỗi thường không biết mình đang chạy bản nào.
            "app_version": APP_VERSION,
            "runtime_platform": _runtime_platform(),
            "capabilities": _runtime_capabilities(app),
        }

    @app.get("/api/v1/admin/update")
    def check_update_endpoint(_: None = Depends(local_owner)) -> dict[str, Any]:
        _require_capability(_runtime_capabilities(app)["update_check"])
        try:
            result = check_for_update()
        except UpdateError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc
        result["automatic_install_supported"] = _automatic_update_supported(app)
        return result

    @app.get("/api/v1/admin/update/progress")
    def update_progress_endpoint(_: None = Depends(local_owner)) -> dict[str, Any]:
        _require_capability(_runtime_capabilities(app)["update_check"])
        try:
            result = read_update_status(app.state.data_dir / "update-status.json")
        except UpdateError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        if result["phase"] in {"downloading", "verifying"} and result["updated_at"] < app.state.started_at:
            # Only the running app downloads and verifies; a phase written before it started cannot finish.
            result = {**result, "phase": "failed", "error": "Update interrupted before the installer started."}
        downloaded = int(result.get("bytes_downloaded") or 0)
        total = int(result.get("bytes_total") or 0)
        public_error, error_action = public_update_issue(str(result.get("phase") or ""), result.get("error"))
        result["error"] = public_error
        result["error_action"] = error_action
        result["current_version"] = APP_VERSION
        result["percent"] = round(downloaded * 100 / total, 1) if total > 0 else None
        return result

    @app.post("/api/v1/admin/update/install")
    def install_update_endpoint(request: InstallUpdateRequest, _: None = Depends(local_owner)) -> dict[str, Any]:
        if request.confirmation != INSTALL_CONFIRMATION_PHRASE:
            raise HTTPException(status_code=422, detail=f"confirmation must be {INSTALL_CONFIRMATION_PHRASE!r}")
        _require_capability(_runtime_capabilities(app)["update_install"])
        shutdown = getattr(app.state, "update_shutdown", None)
        data_dir: Path = app.state.data_dir
        status_path = data_dir / "update-status.json"
        with app.state.update_lock:
            if app.state.update_scheduled:
                raise HTTPException(status_code=409, detail="An update is already scheduled.")
            try:
                latest = check_for_update()
                if not latest["available"]:
                    raise ValueError("Ứng dụng đang ở phiên bản mới nhất.")
                version = str(latest["latest_version"])
                write_update_status(
                    status_path,
                    phase="downloading",
                    target_version=version,
                )
            except ValueError as exc:
                raise HTTPException(status_code=409, detail=str(exc)) from exc
            except UpdateError as exc:
                raise HTTPException(status_code=502, detail=str(exc)) from exc
            app.state.update_scheduled = True
            release_url = str(latest["release_url"])

            def run_update() -> None:
                try:
                    def report_download(downloaded_bytes: int, total_bytes: int) -> None:
                        write_update_status(
                            status_path,
                            phase="downloading",
                            target_version=version,
                            bytes_downloaded=downloaded_bytes,
                            bytes_total=total_bytes,
                        )

                    downloaded = download_latest_update(data_dir, expected_version=version, progress_callback=report_download)
                    downloaded_version = str(downloaded["version"])
                    installer_path = Path(downloaded["installer_path"])
                    write_update_status(
                        status_path,
                        phase="verifying",
                        target_version=downloaded_version,
                        bytes_downloaded=installer_path.stat().st_size,
                        bytes_total=installer_path.stat().st_size,
                    )
                    schedule_installer(
                        installer_path,
                        downloaded["sha256"],
                        data_dir / "updater.log",
                        shutdown,
                        status_path=status_path,
                        target_version=downloaded_version,
                        bootstrap_path=Path(downloaded["bootstrap_path"]),
                        bootstrap_sha256=str(downloaded["bootstrap_sha256"]),
                        bootstrap_protocol=int(downloaded["bootstrap_protocol"]),
                        bootstrap_version=str(downloaded["bootstrap_version"]),
                        installer_size=installer_path.stat().st_size,
                        instance_state_path=data_dir / "instance.json",
                    )
                except Exception as exc:
                    try:
                        write_update_status(
                            status_path,
                            phase="failed",
                            target_version=version,
                            error=str(exc),
                        )
                    except Exception as status_exc:
                        print(f"Update failed: {exc}; status write failed: {status_exc}")
                    with app.state.update_lock:
                        app.state.update_scheduled = False

        try:
            _start_update_worker(run_update)
        except RuntimeError as exc:
            with app.state.update_lock:
                app.state.update_scheduled = False
            write_update_status(
                status_path,
                phase="failed",
                target_version=version,
                error="Không thể khởi chạy tiến trình cập nhật.",
            )
            raise HTTPException(status_code=500, detail="Không thể khởi chạy tiến trình cập nhật.") from exc
        return {
            "status": "started",
            "version": version,
            "release_url": release_url,
        }

    @app.post("/api/v1/admin/shutdown")
    def shutdown_endpoint(request: Request, _: None = Depends(local_owner)) -> dict[str, str]:
        if not _desktop_shutdown_supported(app):
            raise HTTPException(status_code=409, detail="Shutdown is only available in the installed local Windows app.")
        expected = os.getenv("DESKTOP_CONTROL_TOKEN", "")
        supplied = request.headers.get("X-Desktop-Control-Token", "")
        if not supplied or not secrets.compare_digest(supplied, expected):
            raise HTTPException(status_code=403, detail="Desktop control token is invalid.")
        shutdown = getattr(app.state, "update_shutdown", None)
        timer = threading.Timer(0.15, shutdown)
        timer.daemon = True
        timer.start()
        return {"status": "shutting_down"}

    static_dir = os.getenv("WEB_STATIC_DIR")
    if static_dir and os.path.isdir(static_dir):
        if os.path.isfile(os.path.join(static_dir, "sw.js")):
            @app.get("/sw.js", include_in_schema=False)
            def versioned_service_worker():
                return service_worker_response(static_dir, APP_VERSION)

        app.mount("/", StaticExportFiles(directory=static_dir, html=True), name="web")

    return app


app = create_app()
