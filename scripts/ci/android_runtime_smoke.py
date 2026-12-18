from __future__ import annotations

import argparse
import json
import os
import time
from pathlib import Path

import httpx


ROUTES = (
    "/",
    "/analytics/",
    "/orders/",
    "/imports/",
    "/targets/",
    "/samples/",
    "/accounts/",
    "/settings/preferences/",
    "/settings/cloud/",
    "/settings/update/",
    "/login/",  # the cloud-mode sign-in page ships in the APK
)


def _wait(client: httpx.Client, timeout: float = 90) -> dict:
    deadline = time.monotonic() + timeout
    error = "not started"
    while time.monotonic() < deadline:
        try:
            response = client.get("/health", timeout=3)
            response.raise_for_status()
            return response.json()
        except Exception as exc:  # noqa: BLE001 - preserve last runtime failure in CI
            error = str(exc)
            time.sleep(1)
    raise RuntimeError(f"Android loopback runtime did not become healthy: {error}")


def _assert_routes(client: httpx.Client) -> None:
    for route in ROUTES:
        response = client.get(route)
        if response.status_code != 200 or "<!DOCTYPE html" not in response.text[:200]:
            raise RuntimeError(f"Static route {route} failed: HTTP {response.status_code}")


def _snapshot(client: httpx.Client) -> dict:
    """What the runtime reports about itself, compared after a restart or an upgrade.

    The request carries the local token the app stored under files/ when it first started. A wiped or replaced
    app data folder means a new token and a 401 here, so a pass also proves the folder survived.
    """
    response = client.get("/api/v1/meta")
    response.raise_for_status()
    meta = response.json()
    if "accounts" in meta:
        raise RuntimeError(f"Android runtime still serves business data: {sorted(meta)!r}")
    return {
        "runtime_platform": meta.get("runtime_platform"),
        "app_version": meta.get("app_version"),
        "legacy_unmigrated": meta.get("capabilities", {}).get("legacy_unmigrated"),
    }

def _seed(client: httpx.Client, state: Path) -> dict:
    health = _wait(client)
    if health.get("app_version") != "3.1.0":
        raise RuntimeError(f"Unexpected Android runtime version: {health!r}")
    _assert_routes(client)
    snapshot = _snapshot(client)
    # A fresh install has no data from before the cloud, so it has nothing to move with v3.1.0.
    if snapshot != {"runtime_platform": "android", "app_version": health["app_version"], "legacy_unmigrated": False}:
        raise RuntimeError(f"Unexpected Android runtime meta: {snapshot!r}")
    state.write_text(json.dumps(snapshot), encoding="utf-8")
    return {"health": health, "snapshot": snapshot}

def _verify_persistence(client: httpx.Client, state: Path, expected_version: str) -> dict:
    health = _wait(client)
    if health.get("app_version") != expected_version:
        raise RuntimeError(f"Android runtime did not upgrade to {expected_version}: {health!r}")
    _assert_routes(client)
    seeded = {**json.loads(state.read_text(encoding="utf-8")), "app_version": expected_version}
    snapshot = _snapshot(client)
    if snapshot != seeded:
        raise RuntimeError(f"Android restart or upgrade changed the runtime state: {seeded!r} -> {snapshot!r}")
    return {"health": health, "snapshot": snapshot}

def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--phase", choices=("seed", "persist"), required=True)
    parser.add_argument("--base-url", default="http://127.0.0.1:9876")
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--expected-version", default="3.1.0")
    parser.add_argument("--android-token", default=os.getenv("ANDROID_LOCAL_TOKEN", ""))
    args = parser.parse_args()
    if len(args.android_token) < 32:
        raise RuntimeError("Private Android local token is required for runtime smoke")
    with httpx.Client(
        base_url=args.base_url,
        headers={"X-Android-Local-Token": args.android_token},
        follow_redirects=True,
        timeout=30,
    ) as client:
        if args.phase == "seed":
            result = _seed(client, args.state)
        else:
            result = _verify_persistence(client, args.state, args.expected_version)
    print(json.dumps({"phase": args.phase, **result}, sort_keys=True))


if __name__ == "__main__":
    main()
