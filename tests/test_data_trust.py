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
        # The only February batch spans one day, so the rest of the range was never imported.
        "partial": True,
        "missing": [
            {"account": "CHIISTORE", "start": "2026-01-29", "end": "2026-02-09"},
            {"account": "CHIISTORE", "start": "2026-02-11", "end": "2026-02-28"},
        ],
    }


FEBRUARY = {"start": "2026-02-01", "end": "2026-02-28"}


def _march_1_to_28(e, accounts: list[str], statuses: list[str] | None = None) -> dict:
    # March 1-28 has the same length as February, so the previous range is exactly February.
    return analytics(e, accounts=accounts, statuses=statuses, start=date(2026, 3, 1), end=date(2026, 3, 28), today=date(2026, 3, 10))


def _import_february(e, name: str, days: list[str], account: str = "CHIISTORE"):
    rows = [raw_row(order=f"{account}-{day}", sku="S1", account=account, order_date=f"{day}/02/2026 08:00:00") for day in days]
    import_rows(e, filename=f"{name}.xlsx", file_bytes=name.encode(), account=account, rows=rows)


def test_previous_period_imported_only_from_day_25_is_partial():
    e = _march_engine()
    _import_february(e, "late-february", ["25", "28"])

    result = _march_1_to_28(e, ["CHIISTORE"])

    assert result["summary"] == MARCH_SUMMARY
    previous = result["previous_period"]
    assert previous["range"] == FEBRUARY
    assert previous["summary"]["orders"] == 2
    assert previous["partial"] is True
    assert previous["missing"] == [{"account": "CHIISTORE", "start": "2026-02-01", "end": "2026-02-24"}]


def test_previous_period_lists_every_scope_account_without_previous_data():
    e = _march_engine()
    _import_february(e, "february", ["01", "28"])
    # EMLINHNOIY has March rows only; THAOBRA never imported anything.
    import_rows(e, filename="em-march.xlsx", file_bytes=b"em-march", account="EMLINHNOIY", rows=[
        raw_row(order="E1", sku="S1", account="EMLINHNOIY", order_date="03/03/2026 08:00:00"),
    ])
    create_account(e, "THAOBRA")

    result = _march_1_to_28(e, ["CHIISTORE", "EMLINHNOIY", "THAOBRA"])

    assert result["previous_period"]["partial"] is True
    assert result["previous_period"]["missing"] == [
        {"account": "EMLINHNOIY", **FEBRUARY},
        {"account": "THAOBRA", **FEBRUARY},
    ]


def test_a_day_without_orders_inside_an_imported_batch_counts_as_covered():
    e = _march_engine()
    # One export from Feb 1 to Feb 28: the 26 days in between had no orders but were imported.
    _import_february(e, "february", ["01", "28"])

    result = _march_1_to_28(e, ["CHIISTORE"])

    assert result["previous_period"]["partial"] is False
    assert result["previous_period"]["missing"] == []
    assert result["previous_period"]["summary"]["orders"] == 2
    assert result["summary"] == MARCH_SUMMARY


def test_status_filters_do_not_change_previous_period_coverage():
    e = _march_engine()
    _import_february(e, "february", ["01", "28"])

    result = _march_1_to_28(e, ["CHIISTORE"], statuses=["ineligible"])

    assert result["previous_period"]["partial"] is False
    assert result["previous_period"]["summary"]["orders"] == 0


# Captured from origin/main (f3702b6) for the same rows: coverage must not move any KPI value.
GOLDEN_PREVIOUS_SUMMARY = {
    "orders": 4,
    "order_lines": 4,
    "gross_gmv": 230000,
    "actual_gmv": 190000,
    "initial_commission": 66000,
    "actual_commission": 52000,
    "final_received": 28000,
    "units_sold": 8,
    "units_refunded": 4,
    "effective_commission_rate": 0.2736842105263158,
    "refund_rate": 0.5,
    "ineligible_rate": 0.25,
    "final_received_variance": -24000,
    "latest_order_date": "2026-02-20T10:00:00",
}


def test_summary_and_previous_summary_match_main_across_overlapping_batches():
    e = _march_engine()
    ineligible = {"status": "Không đủ điều kiện", "settlement_date": "/"}
    f2 = raw_row(order="F2", sku="S2", gmv="40.000", commission="4.000", order_date="10/02/2026 09:00:00", **ineligible)
    import_rows(e, filename="feb-a.xlsx", file_bytes=b"feb-a", account="CHIISTORE", rows=[
        raw_row(order="F1", sku="S1", order_date="01/02/2026 08:00:00"),
        f2,
    ])
    import_rows(e, filename="feb-b.xlsx", file_bytes=b"feb-b", account="CHIISTORE", rows=[
        f2,
        raw_row(order="F3", sku="S3", gmv="70.000", commission="9.000", status="Chưa thanh toán", order_date="20/02/2026 10:00:00", settlement_date="/"),
        raw_row(order="F1", sku="S1", gmv="90.000", order_date="01/02/2026 08:00:00"),
    ])
    import_rows(e, filename="feb-em.xlsx", file_bytes=b"feb-em", account="EMLINHNOIY", rows=[
        raw_row(order="E1", sku="S1", account="EMLINHNOIY", gmv="30.000", commission="3.000", order_date="14/02/2026 08:00:00"),
    ])

    result = _march_1_to_28(e, ["CHIISTORE", "EMLINHNOIY"])

    assert result["summary"] == MARCH_SUMMARY
    assert result["previous_period"]["range"] == FEBRUARY
    assert result["previous_period"]["summary"] == GOLDEN_PREVIOUS_SUMMARY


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


def test_status_filter_still_reports_no_comparison_when_previous_range_was_never_imported():
    e = _march_engine()

    result = analytics(
        e,
        accounts=["CHIISTORE"],
        start=date(2026, 3, 1),
        end=date(2026, 3, 31),
        statuses=["settled"],
        today=date(2026, 3, 10),
    )

    assert result["previous_period"] is None
    assert result["summary"]["orders"] == 2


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
    # A scope that already has rows does not pay for the extra lookup.
    march = {"start": "2026-03-01", "end": "2026-03-31"}
    assert client.get("/api/v1/overview", params=march).json()["data_range"] is None
    assert client.get("/api/v1/orders", params=march).json()["data_range"] is None


def test_data_range_never_reveals_accounts_outside_the_callers_access(tmp_path):
    client, e, auth = oidc_api(tmp_path)
    import_rows(e, filename="a.xlsx", file_bytes=b"a", account="CHIISTORE", rows=[normalized(**{ORDER_DATE: "10/03/2026 08:00:00"})])
    import_rows(e, filename="b.xlsx", file_bytes=b"b", account="EMLINHNOIY", rows=[
        normalized("EMLINHNOIY", **{ORDER_DATE: "15/02/2026 08:00:00", "ID đơn hàng": "O-EM-1"}),
    ])
    viewer, _ = login(client, auth, "viewer@example.test", "viewer")
    auth.update_user(viewer.user_id or 0, accounts=["CHIISTORE"])
    only_chii = {"first_order_date": "2026-03-10", "last_order_date": "2026-03-10"}
    empty = {"first_order_date": None, "last_order_date": None}
    december = {"start": "2026-12-01", "end": "2026-12-31"}

    for path in ("/api/v1/overview", "/api/v1/orders"):
        assert client.get(path, params=december).json()["data_range"] == only_chii
        assert client.get(path, params={**december, "account": "ALL"}).json()["data_range"] == only_chii
        assert client.get(path, params={**december, "account": "EMLINHNOIY"}).status_code == 403
        assert client.get(path, params={**december, "account": ["chiistore", "EMLINHNOIY"]}).status_code == 403
        assert client.get(path, params={**december, "account": ["ALL", "CHIISTORE"]}).status_code == 422
    # Searching for another account's order id must not reveal when that order happened.
    assert client.get("/api/v1/orders", params={"search": "O-EM-1"}).json()["data_range"] == empty

    # Only EMLINHNOIY has rows in the previous range: the viewer gets "no comparison", not its existence.
    march = {"start": "2026-03-01", "end": "2026-03-31"}
    assert client.get("/api/v1/analytics", params=march).json()["previous_period"] is None
    assert client.get("/api/v1/analytics", params={**march, "status": "ineligible"}).json()["previous_period"] is None

    auth.update_user(viewer.user_id or 0, accounts=[])
    for path in ("/api/v1/overview", "/api/v1/orders"):
        assert client.get(path, params=december).json()["data_range"] == empty

    login(client, auth, "owner@example.test", "owner")
    assert client.get("/api/v1/analytics", params=march).json()["previous_period"]["summary"]["orders"] == 1
    assert client.get("/api/v1/orders", params={**december, "search": "O-EM-1"}).json()["data_range"] == {
        "first_order_date": "2026-02-15",
        "last_order_date": "2026-02-15",
    }


def test_previous_period_missing_list_never_names_accounts_outside_the_callers_access(tmp_path):
    client, e, auth = oidc_api(tmp_path)
    _import_february(e, "chii-late-february", ["25", "28"])
    _import_february(e, "em-mid-february", ["10"], account="EMLINHNOIY")
    viewer, _ = login(client, auth, "viewer@example.test", "viewer")
    auth.update_user(viewer.user_id or 0, accounts=["CHIISTORE"])
    march = {"start": "2026-03-01", "end": "2026-03-28"}
    chii_gap = {"account": "CHIISTORE", "start": "2026-02-01", "end": "2026-02-24"}

    for params in (march, {**march, "account": "ALL"}, {**march, "account": "CHIISTORE"}):
        response = client.get("/api/v1/analytics", params=params)
        previous = response.json()["previous_period"]
        assert previous["partial"] is True
        assert previous["missing"] == [chii_gap]
        assert "EMLINHNOIY" not in response.text and "THAOBRA" not in response.text

    login(client, auth, "owner@example.test", "owner")
    assert client.get("/api/v1/analytics", params=march).json()["previous_period"]["missing"] == [
        chii_gap,
        {"account": "EMLINHNOIY", "start": "2026-02-01", "end": "2026-02-09"},
        {"account": "EMLINHNOIY", "start": "2026-02-11", "end": "2026-02-28"},
        {"account": "THAOBRA", **FEBRUARY},
    ]


def test_the_whole_scope_lists_every_permitted_account_for_the_compare_link(tmp_path):
    """The dashboard's "compare the fully imported accounts" link is filters.accounts minus previous_period.missing.

    With no account in the URL, filters.accounts must still list the permitted scope, or the link disappears.
    """
    client, e = api(tmp_path)
    import_rows(e, filename="march-10.xlsx", file_bytes=b"march-10", account="CHIISTORE", rows=[
        normalized(**{"ID đơn hàng": "O1", ORDER_DATE: "10/03/2026 10:00:00"}),
    ])

    body = client.get("/api/v1/analytics", params={"start": "2026-03-11", "end": "2026-03-11"}).json()

    assert sorted(body["filters"]["accounts"]) == ["CHIISTORE", "EMLINHNOIY", "THAOBRA"]
    missing = {gap["account"] for gap in body["previous_period"]["missing"]}
    assert missing == {"EMLINHNOIY", "THAOBRA"}
    assert [account for account in body["filters"]["accounts"] if account not in missing] == ["CHIISTORE"]
