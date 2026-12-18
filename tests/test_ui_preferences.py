from __future__ import annotations

from fastapi.testclient import TestClient

from affiliate_report.api import create_app
from affiliate_report.auth import AuthService, AuthSettings
from affiliate_report.db import get_engine
from tests.test_api import api


DEFAULT_WIDGETS = [
    "today_pulse",
    "target_progress",
    "action_alerts",
    "trend",
    "account_contribution",
    "settlement",
    "data_freshness",
    "recent_imports",
]


def local_api(tmp_path):
    engine = get_engine(f"sqlite:///{(tmp_path / 'local-ui.db').as_posix()}")
    app = create_app(engine, AuthService(engine, AuthSettings()))
    return TestClient(app, base_url="http://127.0.0.1", client=("127.0.0.1", 50000)), engine


def test_local_preferences_defaults_validate_and_persist(tmp_path):
    client, _ = local_api(tmp_path)

    defaults = client.get("/api/v1/ui/preferences")
    assert defaults.status_code == 200
    assert defaults.json()["theme"] == "system"
    assert defaults.json()["dashboard_layout"]["order"] == DEFAULT_WIDGETS

    invalid = client.patch("/api/v1/ui/preferences", json={"dashboard_layout": {"schema": 1, "order": ["today_pulse"], "hidden": []}},)
    assert invalid.status_code == 422

    updated = client.patch(
        "/api/v1/ui/preferences",
        json={
            "theme": "dark",
            "sidebar_collapsed": True,
            "dashboard_layout": {"schema": 1, "order": list(reversed(DEFAULT_WIDGETS)), "hidden": ["recent_imports"]},
        },
    )
    assert updated.status_code == 200
    assert updated.json()["theme"] == "dark"
    assert updated.json()["sidebar_collapsed"] is True
    assert client.get("/api/v1/ui/preferences").json()["dashboard_layout"]["hidden"] == ["recent_imports"]


def test_saved_views_are_sanitized(tmp_path):
    client, _ = api(tmp_path)
    payload = {
        "route": "orders",
        "name": "  Đơn cần kiểm tra  ",
        "filters": {"schema": 1, "account": ["CHIISTORE"], "status": ["pending"], "size": 50},
        "is_default": True,
    }

    created = client.post("/api/v1/ui/saved-views", json=payload)
    assert created.status_code == 200
    view_id = created.json()["id"]
    assert created.json()["name"] == "Đơn cần kiểm tra"
    assert client.post("/api/v1/ui/saved-views", json={**payload, "name": "Không hợp lệ", "filters": {"unknown": True}}).status_code == 422
    assert client.post("/api/v1/ui/saved-views", json={**payload, "name": "Trạng thái sai", "filters": {"status": ["settled", "mystery"]}}).status_code == 422
    assert client.post("/api/v1/ui/saved-views", json={**payload, "name": "Account sai", "filters": {"account": ["all"]}}).status_code == 422
    assert client.post("/api/v1/ui/saved-views", json=payload).status_code == 409
    second = client.post("/api/v1/ui/saved-views", json={**payload, "name": "Mặc định mới"})
    assert second.status_code == 200
    owner_views = client.get("/api/v1/ui/saved-views", params={"route": "orders"}).json()["items"]
    assert [item["name"] for item in owner_views if item["is_default"]] == ["Mặc định mới"]

    patched = client.patch(f"/api/v1/ui/saved-views/{view_id}", json={"name": "Đã đối soát", "filters": {"schema": 1, "direction": "desc"}})
    assert patched.status_code == 200
    assert patched.json()["name"] == "Đã đối soát"
