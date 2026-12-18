from __future__ import annotations

from types import SimpleNamespace

from fastapi.testclient import TestClient
from sqlalchemy.engine import make_url

from tests.test_api import api, normalized
from affiliate_report.api import _runtime_capabilities, create_app
from affiliate_report.db import get_engine, import_rows


def test_local_mode_rejects_non_loopback_requests_even_if_asgi_is_exposed(tmp_path):
    engine = get_engine(f"sqlite:///{(tmp_path / 'local-public.db').as_posix()}")
    client = TestClient(create_app(engine), base_url="http://report.example.test", client=("192.0.2.10", 50000))

    assert client.get("/health").status_code == 200
    assert client.get("/auth/me").status_code == 403
    assert client.get("/api/v1/meta").status_code == 403


def test_the_removed_shared_deployment_routes_are_gone(tmp_path):
    client, _ = api(tmp_path)

    for method, path in (
        ("get", "/auth/login"),
        ("get", "/auth/callback?code=x&state=x"),
        ("post", "/auth/logout"),
        ("get", "/api/v1/admin/users"),
        ("get", "/api/v1/pairing"),
        ("get", "/api/v1/sync/status"),
        ("post", "/api/v1/admin/reset-data"),
        ("get", "/api/v1/admin/backups"),
    ):
        assert getattr(client, method)(path).status_code in (404, 405), path


def test_credentialed_cors_rejects_wildcard(tmp_path, monkeypatch):
    engine = get_engine(f"sqlite:///{(tmp_path / 'cors.db').as_posix()}")
    monkeypatch.setenv("API_CORS_ORIGINS", "*")

    try:
        create_app(engine)
    except ValueError as exc:
        assert "không được dùng *" in str(exc)
    else:
        raise AssertionError("Wildcard credentialed CORS must be rejected")


def test_no_cross_origin_access_by_default(tmp_path, monkeypatch):
    monkeypatch.delenv("API_CORS_ORIGINS", raising=False)
    client = TestClient(create_app(get_engine(f"sqlite:///{(tmp_path / 'cors.db').as_posix()}")))

    response = client.options(
        "/api/v1/meta",
        headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "X-CSRF-Token"},
    )

    assert "access-control-allow-origin" not in response.headers


def test_owner_can_edit_all_target_and_validation_rejects_bad_values(tmp_path):
    client, _ = api(tmp_path)

    assert client.put("/api/v1/targets/ALL/not-a-month", json={"daily_target_commission": 1}).status_code == 422
    assert client.put("/api/v1/targets/ALL/2026-03", json={"daily_target_commission": -1}).status_code == 422
    assert client.put("/api/v1/targets/ALL/2026-03", json={"daily_target_commission": 1_000_000_000_001}).status_code == 422
    updated = client.put("/api/v1/targets/ALL/2026-03", json={"daily_target_commission": 999})
    replaced = client.put("/api/v1/targets/ALL/2026-03", json={"daily_target_commission": 1000})

    assert updated.status_code == 200
    assert replaced.status_code == 200
    targets = client.get("/api/v1/targets", params={"account": "ALL", "month": "2026-03"}).json()["items"]
    assert targets == [{"account": "ALL", "month": "2026-03", "daily_target_commission": 1000}]


def test_shared_sqlite_disables_data_tools_and_the_updater(tmp_path):
    client, _ = api(tmp_path)
    client.app.state.engine = SimpleNamespace(
        dialect=SimpleNamespace(name="sqlite"),
        url=make_url("sqlite:///shared.db?cache=shared"),
    )

    capability = _runtime_capabilities(client.app)

    assert capability["data_admin"]["available"] is False
    assert "shared sqlite" in capability["data_admin"]["reason"].lower()
    assert capability["update_check"]["available"] is False
    assert "database sqlite" in capability["update_check"]["reason"].lower()
    assert client.get("/api/v1/admin/update/progress").status_code == 409
    assert client.post("/api/v1/admin/update/install", json={"confirmation": "CAP NHAT UNG DUNG"}).status_code == 409


def test_account_freshness_lists_every_account(tmp_path):
    client, engine = api(tmp_path)
    import_rows(engine, filename="a.xlsx", file_bytes=b"a", account="CHIISTORE", rows=[normalized()])
    import_rows(engine, filename="b.xlsx", file_bytes=b"b", account="EMLINHNOIY", rows=[normalized("EMLINHNOIY")])

    owner_view = client.get("/api/v1/analytics").json()["data_quality"]["account_freshness"]
    selected = client.get("/api/v1/analytics", params={"account": "THAOBRA"}).json()["data_quality"]["account_freshness"]

    assert [row["account"] for row in owner_view] == ["CHIISTORE", "EMLINHNOIY", "THAOBRA"]
    assert owner_view[0]["last_import_at"] and owner_view[0]["latest_order_date"]
    assert owner_view[2] == {"account": "THAOBRA", "last_import_at": None, "latest_order_date": None}
    assert selected == [{"account": "THAOBRA", "last_import_at": None, "latest_order_date": None}]
