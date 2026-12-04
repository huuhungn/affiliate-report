from __future__ import annotations

from datetime import date

import pytest

from affiliate_report.db import import_rows
from affiliate_report.reports import analytics
from tests.test_api import api, normalized
from tests.test_api_auth import login, oidc_api
from tests.test_import_changes import backend_engine  # noqa: F401  (pytest fixture: SQLite, plus PostgreSQL when POSTGRES_TEST_URL is set)

STATUS_TEXT = {"pending": "Đang chờ", "ineligible": "Không đủ điều kiện", "settled": "Đã quyết toán"}
MARCH = {"start": "2026-03-01", "end": "2026-03-31"}


def line(order, when, status="settled", sku="S1", account="CHIISTORE"):
    # Every line earns the sample's 20.000 estimated commission (tests.test_api.raw_export_row).
    return normalized(account, **{
        "ID đơn hàng": order,
        "ID SKU": sku,
        "Ngày đặt hàng": when,
        "Trạng thái quyết toán đơn hàng": STATUS_TEXT[status],
    })


def seed(engine):
    # 2026-03-02 is a Monday. An order exactly at midnight is a real time (hour 0), an order whose
    # two lines carry different times sits at its earliest one, and "/" is a line with no order date.
    import_rows(engine, filename="affiliate_orders_h1.xlsx", file_bytes=b"h1", account="CHIISTORE", rows=[
        line("O1", "02/03/2026 20:15:00"),
        line("O1", "02/03/2026 20:15:00", sku="S2"),
        line("O2", "02/03/2026 20:40:00", status="ineligible"),
        line("O3", "03/03/2026 00:00:00"),
        line("O4", "08/03/2026 23:59:59", status="pending"),
        # The later line comes first, so "earliest" cannot pass as "first imported".
        line("O5", "04/03/2026 10:05:00", sku="S2"),
        line("O5", "04/03/2026 09:10:00"),
        line("O6", "/"),
        line("O7", "28/02/2026 21:00:00"),
    ])
    # Same order id under another account is another order (the summary's account|order_id rule).
    import_rows(engine, filename="affiliate_orders_h2.xlsx", file_bytes=b"h2", account="EMLINHNOIY", rows=[
        line("O1", "02/03/2026 20:05:00", account="EMLINHNOIY"),
    ])


def cell(body, weekday, hour):
    return next(item for item in body["cells"] if item["weekday"] == weekday and item["hour"] == hour)


SCOPES = [
    {},
    MARCH,
    {**MARCH, "status": ["settled"]},
    {**MARCH, "status": ["ineligible", "pending"]},
    {"account": ["EMLINHNOIY"]},
    {"account": ["CHIISTORE"], "status": ["settled"]},
    {"start": "2026-04-01", "end": "2026-04-30"},
]


def scope_args(params):
    return {
        "accounts": params.get("account") or ["CHIISTORE", "EMLINHNOIY", "THAOBRA"],
        "start": date.fromisoformat(params["start"]) if "start" in params else None,
        "end": date.fromisoformat(params["end"]) if "end" in params else None,
        "statuses": params.get("status"),
    }


def test_golden_analytics_summary_for_the_hour_fixture(backend_engine):
    # Pins the summary the heatmap must add up to; passes before the heatmap exists.
    seed(backend_engine)
    expected = {
        0: (8, 180_000),  # ten lines of 20.000, O6 without a date included, ineligible O2 earns 0
        1: (6, 140_000),  # March: O7 (February) and O6 (no date) fall outside the range
        2: (4, 120_000),
        3: (2, 20_000),
        4: (1, 20_000),
        5: (5, 140_000),
        6: (0, 0),
    }
    for index, params in enumerate(SCOPES):
        summary = analytics(backend_engine, **scope_args(params))["summary"]
        assert (summary["orders"], summary["actual_commission"]) == expected[index], params


def test_order_hours_cells_add_up_to_the_analytics_summary(backend_engine):
    from affiliate_report.reports import order_hours

    seed(backend_engine)
    for params in SCOPES:
        args = scope_args(params)
        body = order_hours(backend_engine, **args)
        summary = analytics(backend_engine, **args)["summary"]
        assert len(body["cells"]) == 7 * 24
        assert [(item["weekday"], item["hour"]) for item in body["cells"]] == [(day, hour) for day in range(7) for hour in range(24)]
        assert sum(item["actual_commission"] for item in body["cells"]) + body["no_time"]["actual_commission"] == summary["actual_commission"], params
        # Each order sits in exactly one cell, so the counts add up the way the summary counts orders.
        assert sum(item["orders"] for item in body["cells"]) + body["no_time"]["orders"] == summary["orders"], params
        assert (body["orders"], body["actual_commission"]) == (summary["orders"], summary["actual_commission"]), params


def test_order_hours_places_orders_by_weekday_and_hour(tmp_path):
    client, engine = api(tmp_path)
    seed(engine)

    body = client.get("/api/v1/analytics/order-hours", params=MARCH).json()

    assert body["filters"] == {"accounts": ["CHIISTORE", "EMLINHNOIY", "THAOBRA"], "start": "2026-03-01", "end": "2026-03-31", "statuses": []}
    # Monday 20h: O1 (two lines) and O2 of CHIISTORE plus O1 of EMLINHNOIY; the ineligible O2 earns 0.
    assert cell(body, 0, 20) == {"weekday": 0, "hour": 20, "orders": 3, "actual_commission": 60_000}
    # Exactly midnight is a real order time, not a missing one.
    assert cell(body, 1, 0) == {"weekday": 1, "hour": 0, "orders": 1, "actual_commission": 20_000}
    # O5's lines are at 09:10 and 10:05: the whole order sits at its earliest time.
    assert cell(body, 2, 9) == {"weekday": 2, "hour": 9, "orders": 1, "actual_commission": 40_000}
    assert cell(body, 2, 10) == {"weekday": 2, "hour": 10, "orders": 0, "actual_commission": 0}
    assert cell(body, 6, 23) == {"weekday": 6, "hour": 23, "orders": 1, "actual_commission": 20_000}
    assert body["no_time"] == {"orders": 0, "actual_commission": 0}

    whole = client.get("/api/v1/analytics/order-hours").json()
    # Without a date filter the line without an order date is counted apart, never at hour 0.
    assert whole["no_time"] == {"orders": 1, "actual_commission": 20_000}
    assert cell(whole, 1, 0)["orders"] == 1
    assert cell(whole, 5, 21) == {"weekday": 5, "hour": 21, "orders": 1, "actual_commission": 20_000}

    empty = client.get("/api/v1/analytics/order-hours", params={"start": "2026-04-01", "end": "2026-04-30"}).json()
    assert empty["orders"] == 0 and empty["no_time"]["orders"] == 0
    assert all(item["orders"] == 0 and item["actual_commission"] == 0 for item in empty["cells"])

    assert client.get("/api/v1/analytics/order-hours", params={"start": "2026-03-31", "end": "2026-03-01"}).status_code == 422


def test_order_hours_only_reads_accounts_the_caller_may_see(tmp_path):
    client, engine, auth = oidc_api(tmp_path)
    seed(engine)
    viewer, _ = login(client, auth, "viewer@example.test", "viewer")
    auth.update_user(viewer.user_id or 0, accounts=["EMLINHNOIY"])

    body = client.get("/api/v1/analytics/order-hours").json()

    assert body["filters"]["accounts"] == ["EMLINHNOIY"]
    assert body["orders"] == 1 and cell(body, 0, 20)["orders"] == 1
    assert client.get("/api/v1/analytics/order-hours", params={"account": "CHIISTORE"}).status_code == 403


def test_order_hours_rejects_a_reversed_range(backend_engine):
    from affiliate_report.reports import order_hours

    with pytest.raises(ValueError):
        order_hours(backend_engine, start=date(2026, 3, 31), end=date(2026, 3, 1))
