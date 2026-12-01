from __future__ import annotations

from datetime import date

from affiliate_report.accounts import create_account
from affiliate_report.db import import_rows
from affiliate_report.reports import analytics, data_range
from tests.test_api import api, normalized
from tests.test_api_auth import login, oidc_api
from tests.test_imports import engine, raw_row

ORDER_DATE = "Ngày đặt hàng"
STATUS = "Trạng thái quyết toán đơn hàng"


def _march_engine():
    e = engine()
    create_account(e, "CHIISTORE")
    import_rows(
        e,
        filename="march.xlsx",
        file_bytes=b"march",
        account="CHIISTORE",
        rows=[
            raw_row(order="O1", sku="S1", order_date="02/03/2026 08:00:00"),
            raw_row(order="O2", sku="S2", gmv="50.000", commission="5.000", order_date="05/03/2026 08:00:00"),
        ],
    )
    return e


# Captured from origin/main (b7124fb) for the same rows: the fix must not move any KPI value.
MARCH_SUMMARY = {
    "orders": 2,
    "order_lines": 2,
    "gross_gmv": 150000,
    "actual_gmv": 150000,
    "initial_commission": 35000,
    "actual_commission": 35000,
    "final_received": 14000,
    "units_sold": 4,
    "units_refunded": 2,
    "effective_commission_rate": 35000 / 150000,
    "refund_rate": 0.5,
    "ineligible_rate": 0.0,
    "final_received_variance": -21000,
    "latest_order_date": "2026-03-05T08:00:00",
}


def test_previous_period_is_null_when_previous_range_was_never_imported():
    e = _march_engine()

    result = analytics(e, accounts=["CHIISTORE"], start=date(2026, 3, 1), end=date(2026, 3, 31), today=date(2026, 3, 10))

    assert result["previous_period"] is None
    # Only the comparison changes: the KPI values of the viewed range stay exactly the same.
    assert result["summary"] == MARCH_SUMMARY


def test_previous_period_summary_is_unchanged_when_previous_range_has_rows():
    e = _march_engine()
    import_rows(
        e,
        filename="february.xlsx",
        file_bytes=b"february",
        account="CHIISTORE",
        rows=[raw_row(order="O0", sku="S0", gmv="80.000", commission="8.000", order_date="10/02/2026 08:00:00")],
    )

    result = analytics(e, accounts=["CHIISTORE"], start=date(2026, 3, 1), end=date(2026, 3, 31), today=date(2026, 3, 10))

    assert result["summary"] == MARCH_SUMMARY
    assert result["previous_period"] == {
        "range": {"start": "2026-01-29", "end": "2026-02-28"},
        "summary": {
            "orders": 1,
            "order_lines": 1,
            "gross_gmv": 80000,
            "actual_gmv": 80000,
            "initial_commission": 18000,
            "actual_commission": 18000,
            "final_received": 7000,
            "units_sold": 2,
            "units_refunded": 1,
            "effective_commission_rate": 0.225,
            "refund_rate": 0.5,
            "ineligible_rate": 0.0,
            "final_received_variance": -11000,
            "latest_order_date": "2026-02-10T08:00:00",
        },
    }


def test_status_filter_keeps_a_real_zero_comparison_when_previous_range_was_imported():
    e = _march_engine()
    import_rows(
        e,
        filename="february.xlsx",
        file_bytes=b"february",
        account="CHIISTORE",
        rows=[raw_row(order="O0", sku="S0", order_date="10/02/2026 08:00:00")],
    )

    result = analytics(
        e,
        accounts=["CHIISTORE"],
        start=date(2026, 3, 1),
        end=date(2026, 3, 31),
        statuses=["ineligible"],
        today=date(2026, 3, 10),
    )

    # February was imported (settled rows only), so "no ineligible orders" is a real zero.
    assert result["previous_period"]["summary"]["orders"] == 0
    assert result["previous_period"]["range"] == {"start": "2026-01-29", "end": "2026-02-28"}


def test_data_range_ignores_dates_and_is_null_without_rows():
    e = _march_engine()

    assert data_range(e, ["CHIISTORE"]) == {"first_order_date": "2026-03-02", "last_order_date": "2026-03-05"}
    assert data_range(e, ["CHIISTORE"], statuses=["ineligible"]) == {"first_order_date": None, "last_order_date": None}
    assert data_range(e, []) == {"first_order_date": None, "last_order_date": None}
    assert data_range(e, ["CHIISTORE"], search="O2") == {"first_order_date": "2026-03-05", "last_order_date": "2026-03-05"}


def test_overview_and_orders_report_data_range_for_selected_accounts(tmp_path):
    client, e = api(tmp_path)
    empty = {"first_order_date": None, "last_order_date": None}
    december = {"start": "2026-12-01", "end": "2026-12-31"}

    assert client.get("/api/v1/overview", params=december).json()["data_range"] == empty
    assert client.get("/api/v1/orders", params=december).json()["data_range"] == empty

    import_rows(e, filename="a.xlsx", file_bytes=b"a", account="CHIISTORE", rows=[normalized(**{ORDER_DATE: "10/03/2026 08:00:00"})])
    import_rows(e, filename="b.xlsx", file_bytes=b"b", account="EMLINHNOIY", rows=[
        normalized("EMLINHNOIY", **{ORDER_DATE: "02/08/2026 08:00:00", STATUS: "Không đủ điều kiện"}),
    ])

    overview = client.get("/api/v1/overview", params=december).json()
    orders = client.get("/api/v1/orders", params=december).json()
    assert overview["items"] == [] and orders["total"] == 0
    assert overview["data_range"] == orders["data_range"] == {"first_order_date": "2026-03-10", "last_order_date": "2026-08-02"}

    chii = {**december, "account": "CHIISTORE"}
    assert client.get("/api/v1/overview", params=chii).json()["data_range"] == {"first_order_date": "2026-03-10", "last_order_date": "2026-03-10"}
    assert client.get("/api/v1/orders", params=chii).json()["data_range"] == {"first_order_date": "2026-03-10", "last_order_date": "2026-03-10"}
    assert client.get("/api/v1/overview", params={**december, "account": "THAOBRA"}).json()["data_range"] == empty
    assert client.get("/api/v1/overview", params={**december, "status": "ineligible"}).json()["data_range"] == {
        "first_order_date": "2026-08-02",
        "last_order_date": "2026-08-02",
    }


def test_data_range_never_reveals_accounts_outside_the_callers_access(tmp_path):
    client, e, auth = oidc_api(tmp_path)
    import_rows(e, filename="a.xlsx", file_bytes=b"a", account="CHIISTORE", rows=[normalized(**{ORDER_DATE: "10/03/2026 08:00:00"})])
    import_rows(e, filename="b.xlsx", file_bytes=b"b", account="EMLINHNOIY", rows=[normalized("EMLINHNOIY", **{ORDER_DATE: "02/08/2026 08:00:00"})])
    viewer, _ = login(client, auth, "viewer@example.test", "viewer")
    auth.update_user(viewer.user_id or 0, accounts=["CHIISTORE"])
    only_chii = {"first_order_date": "2026-03-10", "last_order_date": "2026-03-10"}

    for path in ("/api/v1/overview", "/api/v1/orders"):
        assert client.get(path).json()["data_range"] == only_chii
        assert client.get(path, params={"account": "ALL"}).json()["data_range"] == only_chii
        assert client.get(path, params={"account": "EMLINHNOIY"}).status_code == 403

    auth.update_user(viewer.user_id or 0, accounts=[])
    for path in ("/api/v1/overview", "/api/v1/orders"):
        assert client.get(path).json()["data_range"] == {"first_order_date": None, "last_order_date": None}
