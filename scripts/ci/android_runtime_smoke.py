from __future__ import annotations

import argparse
import json
import os
import time
from pathlib import Path

import httpx


ACCOUNT = "ANDROIDSMOKE"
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
    """Counts the seed leaves behind, compared after a restart or an upgrade."""
    meta = client.get("/api/v1/meta").json()
    history = client.get("/api/v1/imports", params={"account": ACCOUNT, "limit": 10}).json()
    orders = client.get("/api/v1/orders", params={"account": ACCOUNT}).json()
    samples = client.get("/api/v1/samples", params={"account": ACCOUNT}).json()
    return {
        "account": ACCOUNT in meta.get("accounts", []),
        "imports": sorted(item["id"] for item in history.get("items", [])),
        "orders": orders.get("total", 0),
        "samples": samples.get("count", 0),
    }


def _seed(client: httpx.Client, fixture: Path, state: Path) -> dict:
    health = _wait(client)
    if health.get("app_version") != "3.0.0":
        raise RuntimeError(f"Unexpected Android runtime version: {health!r}")
    _assert_routes(client)
    account = client.post(
        "/api/v1/accounts",
        json={"code": ACCOUNT, "display_name": "Android Smoke", "display_order": 10},
    )
    if account.status_code not in {201, 409}:
        raise RuntimeError(f"Could not seed Android account: {account.status_code} {account.text}")
    with fixture.open("rb") as stream:
        imported = client.post(
            "/api/v1/imports",
            data={"account": ACCOUNT},
            files={"file": (fixture.name, stream, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
            timeout=120,
        )
    imported.raise_for_status()
    result = imported.json()
    if result.get("inserted", 0) + result.get("updated", 0) + result.get("unchanged", 0) < 1:
        raise RuntimeError(f"Real Excel fixture produced no accepted rows: {result!r}")
    sample = client.post(
        "/api/v1/samples",
        json={"account": ACCOUNT, "product_names": ["Android smoke sample"], "deadline_at": "2030-01-01T00:00:00+07:00"},
    )
    sample.raise_for_status()
    snapshot = _snapshot(client)
    if not snapshot["account"] or not snapshot["imports"] or snapshot["orders"] < 1 or snapshot["samples"] < 1:
        raise RuntimeError(f"Seed left no data to compare: {snapshot!r}")
    state.write_text(json.dumps(snapshot), encoding="utf-8")
    return {"health": health, "import": result, "snapshot": snapshot}


def _verify_persistence(client: httpx.Client, state: Path, expected_version: str) -> dict:
    health = _wait(client)
    if health.get("app_version") != expected_version:
        raise RuntimeError(f"Android runtime did not upgrade to {expected_version}: {health!r}")
    seeded = json.loads(state.read_text(encoding="utf-8"))
    snapshot = _snapshot(client)
    if snapshot != seeded:
        raise RuntimeError(f"Android restart or upgrade changed the seeded data: {seeded!r} -> {snapshot!r}")
    return {"health": health, "snapshot": snapshot}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--phase", choices=("seed", "persist"), required=True)
    parser.add_argument("--base-url", default="http://127.0.0.1:9876")
    parser.add_argument("--fixture", type=Path, default=Path("tests/fixtures/affiliate_orders_e2e-sample.xlsx"))
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--expected-version", default="3.0.0")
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
            result = _seed(client, args.fixture, args.state)
        else:
            result = _verify_persistence(client, args.state, args.expected_version)
    print(json.dumps({"phase": args.phase, **result}, sort_keys=True))


if __name__ == "__main__":
    main()
