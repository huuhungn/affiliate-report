"""The local server: version, capabilities, updater, desktop controls and the static web app. No business data."""

from __future__ import annotations

import json
import threading

from fastapi.testclient import TestClient

import affiliate_report.api as api_module
from affiliate_report.api import _runtime_capabilities, create_app
from affiliate_report.version import APP_VERSION


def api(tmp_path, monkeypatch, *, base_url="http://127.0.0.1", client=("127.0.0.1", 50000)):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{(tmp_path / 'affiliate_report.db').as_posix()}")
    return TestClient(create_app(), base_url=base_url, client=client)


def test_health_and_meta_report_the_version_and_capabilities_only(tmp_path, monkeypatch):
    client = api(tmp_path, monkeypatch)

    assert client.app.version == APP_VERSION
    assert client.get("/health").json() == {"status": "ok", "app_version": APP_VERSION}
    meta = client.get("/api/v1/meta").json()

    assert meta["app_version"] == APP_VERSION
    assert meta["runtime_platform"] == "windows"
    assert meta["capabilities"]["update_check"]["available"] is True
    assert meta["capabilities"]["legacy_unmigrated"] is False
    assert not {"accounts", "account_items", "statuses", "kpi_definitions"} & meta.keys()
    assert not {"database_backend", "data_admin", "legacy_export", "legacy_frozen"} & meta["capabilities"].keys()
    # Nothing on this device is created for the old data: no database file appears.
    assert not (tmp_path / "affiliate_report.db").exists()
    assert "set-cookie" not in client.get("/api/v1/meta").headers


def test_android_capabilities_need_the_private_token(tmp_path, monkeypatch):
    monkeypatch.setenv("APP_PLATFORM", "android")
    monkeypatch.setenv("ANDROID_LOCAL_TOKEN", "t" * 43)
    client = api(tmp_path, monkeypatch)

    assert client.get("/api/v1/meta").status_code == 401
    assert client.post("/api/v1/update/android/prepare").status_code == 401
    assert client.post("/api/v1/admin/update/install", json={"confirmation": "CAP NHAT UNG DUNG"}).status_code == 401
    meta = client.get("/api/v1/meta", headers={"X-Android-Local-Token": "t" * 43}).json()
    assert meta["runtime_platform"] == "android"
    assert meta["capabilities"]["android_update"]["available"] is True
    assert meta["capabilities"]["update_check"]["available"] is False
    capabilities = _runtime_capabilities(client.app)
    assert capabilities["update_install"]["available"] is False


def test_local_mode_rejects_non_loopback_requests_even_if_asgi_is_exposed(tmp_path, monkeypatch):
    client = api(tmp_path, monkeypatch, base_url="http://report.example.test", client=("192.0.2.10", 50000))

    assert client.get("/health").status_code == 200
    assert client.get("/auth/me").status_code == 403
    assert client.get("/api/v1/meta").status_code == 403
    assert client.get("/api/v1/admin/update/progress").status_code == 403
    assert client.post("/api/v1/admin/update/install", json={"confirmation": "CAP NHAT UNG DUNG"}).status_code == 403


def test_the_business_data_routes_are_gone(tmp_path, monkeypatch):
    client = api(tmp_path, monkeypatch)

    for method, path in (
        ("get", "/api/v1/accounts"),
        ("post", "/api/v1/imports"),
        ("get", "/api/v1/imports"),
        ("get", "/api/v1/orders"),
        ("get", "/api/v1/orders/export.xlsx"),
        ("get", "/api/v1/reports/daily.xlsx"),
        ("get", "/api/v1/overview"),
        ("get", "/api/v1/analytics"),
        ("get", "/api/v1/targets"),
        ("get", "/api/v1/samples"),
        ("get", "/api/v1/ui/preferences"),
        ("get", "/api/v1/ui/saved-views"),
        ("get", "/api/v1/legacy/export"),
        ("post", "/api/v1/legacy/backup"),
        ("post", "/api/v1/legacy/oracle"),
        ("post", "/api/v1/legacy/freeze"),
        ("get", "/auth/login"),
        ("get", "/api/v1/pairing"),
        ("get", "/api/v1/sync/status"),
        ("post", "/api/v1/admin/reset-data"),
    ):
        assert getattr(client, method)(path).status_code in (404, 405), path


def test_credentialed_cors_rejects_wildcard(tmp_path, monkeypatch):
    monkeypatch.setenv("API_CORS_ORIGINS", "*")

    try:
        api(tmp_path, monkeypatch)
    except ValueError as exc:
        assert "không được dùng *" in str(exc)
    else:
        raise AssertionError("Wildcard credentialed CORS must be rejected")


def test_no_cross_origin_access_by_default(tmp_path, monkeypatch):
    monkeypatch.delenv("API_CORS_ORIGINS", raising=False)
    client = api(tmp_path, monkeypatch)

    response = client.options(
        "/api/v1/meta",
        headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET"},
    )

    assert "access-control-allow-origin" not in response.headers


def test_local_owner_can_check_and_schedule_verified_update(tmp_path, monkeypatch):
    client = api(tmp_path, monkeypatch)
    installer = tmp_path / "AffiliateReportSetup-v1.2.1.exe"
    installer.write_bytes(b"verified")
    bootstrap = tmp_path / "TikTokAffiliateUpdater-v1.0.0.ps1"
    bootstrap.write_bytes(b"bootstrap")
    scheduled = {}
    pending_workers = []

    monkeypatch.setattr(
        api_module,
        "check_for_update",
        lambda: {
            "current_version": APP_VERSION,
            "latest_version": "1.2.1",
            "available": True,
            "installable": True,
            "release_url": "https://github.com/example/release",
        },
    )
    monkeypatch.setattr(api_module, "_automatic_update_supported", lambda _app: True)
    monkeypatch.setattr(
        api_module,
        "download_latest_update",
        lambda _data_dir, expected_version, progress_callback=None: {
            "version": expected_version,
            "installer_path": str(installer),
            "sha256": "A" * 64,
            "bootstrap_path": str(bootstrap),
            "bootstrap_sha256": "B" * 64,
            "bootstrap_protocol": 1,
            "bootstrap_version": "1.0.0",
            "release_url": "https://github.com/example/release",
        },
    )

    def capture_schedule(path, sha256, log_path, shutdown, **kwargs):
        scheduled.update(
            path=path,
            sha256=sha256,
            log_path=log_path,
            shutdown=shutdown,
            **kwargs,
        )

    monkeypatch.setattr(api_module, "schedule_installer", capture_schedule)
    monkeypatch.setattr(api_module, "_start_update_worker", pending_workers.append)
    client.app.state.update_shutdown = lambda: None

    checked = client.get("/api/v1/admin/update")
    wrong = client.post("/api/v1/admin/update/install", json={"confirmation": "UPDATE"})
    installed = client.post(
        "/api/v1/admin/update/install",
        json={"confirmation": "CAP NHAT UNG DUNG"},
    )
    duplicate = client.post(
        "/api/v1/admin/update/install",
        json={"confirmation": "CAP NHAT UNG DUNG"},
    )

    assert checked.status_code == 200
    assert checked.json()["automatic_install_supported"] is True
    assert wrong.status_code == 422
    assert installed.status_code == 200
    assert installed.json() == {
        "status": "started",
        "version": "1.2.1",
        "release_url": "https://github.com/example/release",
    }
    assert len(pending_workers) == 1
    pending_workers.pop()()
    assert scheduled["path"] == installer
    assert scheduled["sha256"] == "A" * 64
    assert scheduled["log_path"].name == "updater.log"
    assert scheduled["status_path"].name == "update-status.json"
    assert scheduled["target_version"] == "1.2.1"
    assert scheduled["bootstrap_path"] == bootstrap
    assert scheduled["bootstrap_sha256"] == "B" * 64
    assert scheduled["bootstrap_protocol"] == 1
    assert scheduled["bootstrap_version"] == "1.0.0"
    assert scheduled["installer_size"] == installer.stat().st_size
    assert scheduled["instance_state_path"].name == "instance.json"
    progress = client.get("/api/v1/admin/update/progress")
    assert progress.status_code == 200
    assert progress.json()["phase"] == "verifying"
    assert progress.json()["percent"] == 100.0
    assert duplicate.status_code == 409


def test_update_progress_fails_a_download_left_by_an_earlier_app_run(tmp_path, monkeypatch):
    # Only the running app downloads and verifies. A phase written before it started (a crash or restart mid
    # download) can never finish, so the update page must offer a retry instead of following it forever.
    client = api(tmp_path, monkeypatch)
    status_path = tmp_path / "update-status.json"
    for phase in ("downloading", "verifying"):
        raw = {
            "schema": "tiktok-affiliate-report.update-status.v1",
            "phase": phase,
            "target_version": "2.0.4",
            "bytes_downloaded": 50,
            "bytes_total": 100,
            "error": None,
            "updated_at": "2026-01-01T00:00:00Z",
        }
        status_path.write_text(json.dumps(raw), encoding="utf-8")

        body = client.get("/api/v1/admin/update/progress").json()

        assert body["phase"] == "failed"
        assert body["error"] == "Không thể hoàn tất cài đặt bản cập nhật."
        assert body["error_action"].startswith("Bấm “Thử lại”")
        assert json.loads(status_path.read_text(encoding="utf-8")) == raw

    api_module.write_update_status(status_path, phase="downloading", target_version="2.0.4", bytes_downloaded=50, bytes_total=100)
    body = client.get("/api/v1/admin/update/progress").json()
    assert (body["phase"], body["error"], body["percent"]) == ("downloading", None, 50.0)


def test_update_progress_hides_technical_error_and_returns_next_action(tmp_path, monkeypatch):
    client = api(tmp_path, monkeypatch)
    status_path = tmp_path / "update-status.json"
    technical_error = r"Installer exited with code 5 at C:\Users\Administrator\AppData\Local\Temp\installer.exe"
    api_module.write_update_status(
        status_path,
        phase="failed",
        target_version="2.0.4",
        bytes_downloaded=100,
        bytes_total=100,
        error=technical_error,
    )

    response = client.get("/api/v1/admin/update/progress")

    assert response.status_code == 200
    assert response.json()["error"] == "Không thể hoàn tất cài đặt bản cập nhật."
    assert response.json()["error_action"] == "Bấm “Thử lại” để tải lại gói. Nếu lỗi tiếp diễn, hãy mở trang phát hành hoặc liên hệ người hỗ trợ."
    assert technical_error not in response.text
    assert json.loads(status_path.read_text(encoding="utf-8"))["error"] == technical_error


def test_installed_local_owner_can_shutdown_app(tmp_path, monkeypatch):
    client = api(tmp_path, monkeypatch)
    stopped = threading.Event()
    client.app.state.update_shutdown = stopped.set
    monkeypatch.setattr(api_module, "_desktop_shutdown_supported", lambda _app: True)
    monkeypatch.setenv("DESKTOP_CONTROL_TOKEN", "test-desktop-token")

    current = client.get("/auth/me").json()
    assert current["desktop_app"] is True
    assert current["desktop_control_token"] == "test-desktop-token"
    assert client.post("/api/v1/admin/shutdown").status_code == 403
    response = client.post(
        "/api/v1/admin/shutdown",
        headers={"X-Desktop-Control-Token": "test-desktop-token"},
    )

    assert response.status_code == 200
    assert response.json() == {"status": "shutting_down"}
    assert stopped.wait(1)

    monkeypatch.setattr(api_module, "_desktop_shutdown_supported", lambda _app: False)
    assert client.post(
        "/api/v1/admin/shutdown",
        headers={"X-Desktop-Control-Token": "test-desktop-token"},
    ).status_code == 409


def test_optional_static_web_mount_keeps_api_routes(tmp_path, monkeypatch):
    static_dir = tmp_path / "web"
    static_dir.mkdir()
    (static_dir / "index.html").write_text("<h1>Ops Cockpit</h1>", encoding="utf-8")
    javascript = "const commerce = 'affiliate-report';\n" * 200
    (static_dir / "commerce.js").write_text(javascript, encoding="utf-8")
    expected_javascript = (static_dir / "commerce.js").read_bytes()
    (static_dir / "sw.js").write_text(
        'const CACHE = "tiktok-affiliate-report-shell-__APP_VERSION__";',
        encoding="utf-8",
    )
    monkeypatch.setenv("WEB_STATIC_DIR", str(static_dir))
    client = api(tmp_path, monkeypatch)

    assert client.get("/health").json() == {"status": "ok", "app_version": APP_VERSION}
    index = client.get("/")
    assert "Ops Cockpit" in index.text
    # Không có header này, WebView/trình duyệt có thể tự phục vụ bản HTML cũ sau khi app đã
    # update xong mà không hỏi lại server — đúng triệu chứng "update xong vẫn thấy UI cũ".
    assert index.headers["cache-control"] == "no-cache"
    service_worker = client.get("/sw.js")
    assert service_worker.status_code == 200
    assert "__APP_VERSION__" not in service_worker.text
    assert f"tiktok-affiliate-report-shell-{APP_VERSION}" in service_worker.text
    assert service_worker.headers["cache-control"] == "no-cache, no-store, must-revalidate"
    compressed = client.get("/commerce.js", headers={"Accept-Encoding": "gzip"})
    assert compressed.status_code == 200
    assert compressed.headers["content-encoding"] == "gzip"
    assert "Accept-Encoding" in compressed.headers["vary"]
    # HTTPX decompresses the body for callers; the transport contract still advertises gzip.
    assert compressed.content == expected_javascript


def test_static_export_mount_resolves_flattened_rsc_payloads_without_open_rewrites(tmp_path, monkeypatch):
    static_dir = tmp_path / "web"
    analytics = static_dir / "analytics"
    settings = static_dir / "settings" / "update"
    (analytics / "__next.analytics").mkdir(parents=True)
    (settings / "__next.settings" / "update").mkdir(parents=True)
    (static_dir / "index.html").write_text("<h1>Ops Cockpit</h1>", encoding="utf-8")
    (analytics / "__next.analytics" / "__PAGE__.txt").write_text("analytics-page", encoding="utf-8")
    (settings / "__next.settings" / "update.txt").write_text("settings-update", encoding="utf-8")
    (settings / "__next.settings" / "update" / "__PAGE__.txt").write_text("settings-update-page", encoding="utf-8")
    monkeypatch.setenv("WEB_STATIC_DIR", str(static_dir))
    client = api(tmp_path, monkeypatch)

    assert client.get("/analytics/__next.analytics.__PAGE__.txt").text == "analytics-page"
    assert client.get("/settings/update/__next.settings.update.txt").text == "settings-update"
    assert client.get("/settings/update/__next.settings.update.__PAGE__.txt").text == "settings-update-page"
    assert client.get("/analytics/__next.analytics.missing.txt").status_code == 404
    assert client.get("/analytics/__next.analytics...secret.txt").status_code == 404


def test_static_export_caches_only_hashed_next_assets_for_a_year(tmp_path, monkeypatch):
    static_dir = tmp_path / "web"
    chunks = static_dir / "_next" / "static" / "chunks"
    chunks.mkdir(parents=True)
    (static_dir / "index.html").write_text("<h1>Ops Cockpit</h1>", encoding="utf-8")
    # The real export ships a 404 page, which Starlette serves through get_response with status 404.
    (static_dir / "404.html").write_text("<h1>Not found</h1>", encoding="utf-8")
    (chunks / "0abc123.js").write_text("export {};", encoding="utf-8")
    monkeypatch.setenv("WEB_STATIC_DIR", str(static_dir))
    client = api(tmp_path, monkeypatch)
    year = "public, max-age=31536000, immutable"

    # Next.js names every file under /_next/static/ by its content hash or the per-build id,
    # so a new build never serves different bytes at an old URL.
    asset = client.get("/_next/static/chunks/0abc123.js")
    assert asset.status_code == 200
    assert asset.headers["cache-control"] == year
    revalidated = client.get("/_next/static/chunks/0abc123.js", headers={"If-None-Match": asset.headers["etag"]})
    assert revalidated.status_code == 304
    assert revalidated.headers["cache-control"] == year
    # A missing asset is not pinned, and HTML keeps revalidating so an update shows at once.
    missing = client.get("/_next/static/chunks/not-built-yet.js")
    assert missing.status_code == 404
    assert missing.headers["cache-control"] == "no-cache"
    assert client.get("/").headers["cache-control"] == "no-cache"
