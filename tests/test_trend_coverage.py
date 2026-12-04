from __future__ import annotations

import json
from datetime import date, datetime
from pathlib import Path

import pandas as pd
from sqlalchemy import update

from affiliate_report.accounts import create_account
from affiliate_report.db import import_batches, import_rows, monthly_targets, raw_import_rows
from affiliate_report.imports import undo_confirmation_phrase, undo_import
from affiliate_report.reports import analytics, daily_report
from tests.test_api_auth import login, oidc_api
from tests.test_imports import engine, raw_row

TODAY = date(2026, 12, 2)
# Fixed import time, so latest_import_at and the account freshness stay stable.
IMPORTED_AT = datetime(2026, 3, 7, 1, 2, 3)
# Crosses February into March: the target snapshot is skipped and the month trend has two rows.
START, END = date(2026, 2, 25), date(2026, 3, 6)


def _golden_engine():
    e = engine()
    create_account(e, "CHIISTORE")
    create_account(e, "EMLINHNOIY")
    import_rows(
        e,
        filename="golden-chii.xlsx",
        file_bytes=b"golden-chii",
        account="CHIISTORE",
        rows=[
            raw_row(order="C0", sku="S1", account="CHIISTORE", order_date="20/02/2026 08:00:00"),
            raw_row(order="C1", sku="S1", account="CHIISTORE", order_date="27/02/2026 08:00:00"),
            raw_row(order="C2", sku="S1", account="CHIISTORE", gmv="50.000", commission="5.000", order_date="01/03/2026 09:00:00"),
            raw_row(order="C2", sku="S2", account="CHIISTORE", status="Không đủ điều kiện", order_date="01/03/2026 09:30:00"),
            raw_row(order="C3", sku="S1", account="CHIISTORE", status="Đang chờ", settlement_date="", order_date="04/03/2026 10:00:00"),
        ],
    )
    import_rows(
        e,
        filename="golden-emlinh.xlsx",
        file_bytes=b"golden-emlinh",
        account="EMLINHNOIY",
        rows=[
            raw_row(order="E1", sku="S1", account="EMLINHNOIY", gmv="200.000", commission="20.000", order_date="02/03/2026 11:00:00"),
            raw_row(order="E2", sku="S1", account="EMLINHNOIY", status="Không đủ điều kiện", order_date="05/03/2026 12:00:00"),
        ],
    )
    with e.begin() as conn:
        conn.execute(update(import_batches).values(created_at=IMPORTED_AT))
        conn.execute(monthly_targets.insert(), [
            {"account": "ALL", "month": date(2026, 3, 1), "daily_target_commission": 30000},
            {"account": "CHIISTORE", "month": date(2026, 3, 1), "daily_target_commission": 10000},
            {"account": "EMLINHNOIY", "month": date(2026, 3, 1), "daily_target_commission": 15000},
            {"account": "CHIISTORE", "month": date(2026, 2, 1), "daily_target_commission": 8000},
        ])
    return e


def _golden_outputs(e) -> dict:
    """Every output the golden test freezes, in plain JSON types."""
    def frame(df):
        return json.loads(df.to_json(orient="records"))

    return {
        "analytics": {
            group_by: json.loads(json.dumps(analytics(e, start=START, end=END, group_by=group_by, today=TODAY), default=str))
            for group_by in ("day", "week", "month")
        },
        "daily_report": {
            "full_scope": frame(daily_report(e, start=START, end=END)),
            "subset": frame(daily_report(e, accounts=["CHIISTORE"], start=START, end=END)),
            "status_filter": frame(daily_report(e, start=START, end=END, statuses=["settled"])),
        },
    }


# Captured from main (73a17b9) with _golden_outputs: the per-day coverage must not move any KPI value.
GOLDEN = json.loads((Path(__file__).parent / "fixtures" / "trend_coverage_golden.json").read_text(encoding="utf-8"))


def test_golden_outputs_other_than_the_day_trend_are_unchanged():
    out = _golden_outputs(_golden_engine())

    for group_by in ("day", "week", "month"):
        # The per-account range coverage is new in data_quality; tests/test_coverage_freshness.py freezes the rest of it.
        out["analytics"][group_by]["data_quality"].pop("range_coverage", None)
        result = {key: value for key, value in out["analytics"][group_by].items() if key not in {"trend", "coverage"}}
        golden = {key: value for key, value in GOLDEN["analytics"][group_by].items() if key != "trend"}
        assert result == golden, group_by
    assert out["analytics"]["week"]["trend"] == GOLDEN["analytics"]["week"]["trend"]
    assert out["analytics"]["month"]["trend"] == GOLDEN["analytics"]["month"]["trend"]
    assert out["daily_report"] == GOLDEN["daily_report"]


def test_golden_day_rows_keep_their_values_and_still_add_up_to_the_summary():
    day = _golden_outputs(_golden_engine())["analytics"]["day"]
    by_period = {row["period"]: row for row in day["trend"]}

    for row in GOLDEN["analytics"]["day"]["trend"]:
        assert {key: by_period[row["period"]][key] for key in row} == row
    commission = [row["actual_commission"] for row in day["trend"] if row["actual_commission"] is not None]
    assert sum(commission) == day["summary"]["actual_commission"] == 85000


# --- Daily targets: daily_report's per-day target must not move ------------------------------

# Crosses February into March, so every scope's target steps at the month boundary.
TARGET_START, TARGET_END = date(2026, 2, 26), date(2026, 3, 3)


def _target_engine():
    """Three accounts; EMLINHNOIY has no February target, so a subset with it has none either."""
    e = engine()
    for account in ("CHIISTORE", "EMLINHNOIY", "THAOBRA"):
        create_account(e, account)
    import_rows(e, filename="t-chii.xlsx", file_bytes=b"t-chii", account="CHIISTORE", rows=[
        raw_row(order="C1", sku="S1", account="CHIISTORE", order_date="27/02/2026 08:00:00"),
        raw_row(order="C2", sku="S1", account="CHIISTORE", gmv="50.000", commission="5.000", order_date="01/03/2026 09:00:00"),
        raw_row(order="C2", sku="S2", account="CHIISTORE", status="Không đủ điều kiện", order_date="01/03/2026 09:30:00"),
        raw_row(order="C3", sku="S1", account="CHIISTORE", status="Đang chờ", settlement_date="", order_date="02/03/2026 10:00:00"),
    ])
    import_rows(e, filename="t-emlinh.xlsx", file_bytes=b"t-emlinh", account="EMLINHNOIY", rows=[
        raw_row(order="E1", sku="S1", account="EMLINHNOIY", order_date="28/02/2026 11:00:00"),
        raw_row(order="E2", sku="S1", account="EMLINHNOIY", gmv="200.000", commission="20.000", order_date="02/03/2026 11:00:00"),
    ])
    import_rows(e, filename="t-thao.xlsx", file_bytes=b"t-thao", account="THAOBRA", rows=[
        raw_row(order="T1", sku="S1", account="THAOBRA", order_date="01/03/2026 12:00:00"),
    ])
    with e.begin() as conn:
        conn.execute(update(import_batches).values(created_at=IMPORTED_AT))
        conn.execute(monthly_targets.insert(), [
            {"account": "ALL", "month": date(2026, 2, 1), "daily_target_commission": 20000},
            {"account": "ALL", "month": date(2026, 3, 1), "daily_target_commission": 30000},
            {"account": "CHIISTORE", "month": date(2026, 2, 1), "daily_target_commission": 8000},
            {"account": "CHIISTORE", "month": date(2026, 3, 1), "daily_target_commission": 10000},
            {"account": "EMLINHNOIY", "month": date(2026, 3, 1), "daily_target_commission": 15000},
            {"account": "THAOBRA", "month": date(2026, 3, 1), "daily_target_commission": 5000},
        ])
    return e


def _daily_report_frames(e) -> dict:
    def frame(**filters):
        return json.loads(daily_report(e, start=TARGET_START, end=TARGET_END, **filters).to_json(orient="records"))

    return {
        "full_scope": frame(),
        "subset": frame(accounts=["CHIISTORE", "EMLINHNOIY"]),
        "single_account": frame(accounts=["THAOBRA"]),
        "status_filter": frame(statuses=["settled"]),
    }


# Captured from main (8ea07c5) with _daily_report_frames, before daily_report's target lookup moved
# into _daily_target_resolver: every per-day target and achievement must stay as it was.
DAILY_TARGET_GOLDEN = json.loads((Path(__file__).parent / "fixtures" / "daily_target_golden.json").read_text(encoding="utf-8"))


def test_golden_daily_report_targets_are_unchanged():
    assert _daily_report_frames(_target_engine()) == DAILY_TARGET_GOLDEN


# --- Per-day import coverage of the day trend -------------------------------------------------

NUMERIC = ("orders", "order_lines", "gross_gmv", "actual_gmv", "actual_commission", "final_received")
NOT_IMPORTED = dict.fromkeys(NUMERIC)
ZERO = dict.fromkeys(NUMERIC, 0)
# No target in scope: no daily target and no verdict.
NO_TARGET = {"daily_target": None, "target_met": None, "target_shortfall": None}


def mar(day: int) -> date:
    return date(2026, 3, day)


def _batch(e, name: str, account: str, *days: str) -> int:
    """One import file for `account` holding one order on each "dd/mm/yyyy" day."""
    rows = [raw_row(order=f"{name}-{index}", sku="S1", account=account, order_date=f"{day} 08:00:00") for index, day in enumerate(days)]
    return import_rows(e, filename=f"{name}.xlsx", file_bytes=name.encode(), account=account, rows=rows)["batch_id"]


def _by_period(result: dict) -> dict[str, dict]:
    return {row["period"]: row for row in result["trend"]}


def _states(result: dict) -> dict[str, tuple[str, list[str] | None]]:
    return {row["period"]: (row["coverage"], row.get("missing_accounts")) for row in result["trend"]}


def test_days_inside_an_imported_file_are_zero_and_days_outside_it_are_null():
    e = engine()
    _batch(e, "early-march", "CHIISTORE", "02/03/2026", "05/03/2026")

    trend = _by_period(analytics(e, accounts=["CHIISTORE"], start=mar(1), end=mar(6), today=TODAY))

    assert list(trend) == [f"2026-03-0{day}" for day in range(1, 7)]
    for day in ("2026-03-01", "2026-03-06"):
        assert trend[day] == {"period": day, "coverage": "not_imported", "missing_accounts": ["CHIISTORE"], **NOT_IMPORTED, **NO_TARGET}
    # The file spans the 2nd to the 5th, so the quiet days in between are real zeros, not gaps.
    for day in ("2026-03-03", "2026-03-04"):
        assert trend[day] == {"period": day, "coverage": "covered", "missing_accounts": [], **ZERO, **NO_TARGET}
    assert trend["2026-03-02"]["coverage"] == "covered"
    assert trend["2026-03-02"]["orders"] == 1 and trend["2026-03-02"]["actual_commission"] == 20000


def test_day_state_counts_only_accounts_that_were_ever_imported():
    e = engine()
    _batch(e, "chii", "CHIISTORE", "01/03/2026", "03/03/2026")
    _batch(e, "emlinh", "EMLINHNOIY", "02/03/2026")

    result = analytics(e, accounts=["CHIISTORE", "EMLINHNOIY", "THAOBRA"], start=mar(1), end=mar(4), today=TODAY)

    assert _states(result) == {
        "2026-03-01": ("partial", ["EMLINHNOIY"]),
        "2026-03-02": ("covered", []),
        "2026-03-03": ("partial", ["EMLINHNOIY"]),
        "2026-03-04": ("not_imported", ["CHIISTORE", "EMLINHNOIY"]),
    }
    # A partial day keeps the numbers of the accounts that were imported.
    assert _by_period(result)["2026-03-01"]["orders"] == 1
    # THAOBRA never imported anything: it is named once instead of making every day partial.
    assert result["coverage"] == {
        "estimated": True,
        "basis": "order_date_span_per_import",
        "never_imported": ["THAOBRA"],
        "accounts": [
            {"account": "CHIISTORE", "spans": [{"start": "2026-03-01", "end": "2026-03-03"}]},
            {"account": "EMLINHNOIY", "spans": [{"start": "2026-03-02", "end": "2026-03-02"}]},
        ],
    }

    only_never = analytics(e, accounts=["THAOBRA"], start=mar(1), end=mar(2), today=TODAY)
    assert _states(only_never) == {"2026-03-01": ("not_imported", []), "2026-03-02": ("not_imported", [])}
    assert only_never["coverage"]["never_imported"] == ["THAOBRA"]


def test_today_and_later_are_open_and_keep_their_real_rows():
    e = engine()
    # The file includes the 10th (today) and the 12th, but a day is not covered until it is over.
    _batch(e, "to-the-12th", "CHIISTORE", "08/03/2026", "10/03/2026", "12/03/2026")

    result = analytics(e, accounts=["CHIISTORE"], start=mar(8), end=mar(14), today=mar(10))
    trend = _by_period(result)

    assert _states(result) == {
        "2026-03-08": ("covered", []),
        "2026-03-09": ("covered", []),
        "2026-03-10": ("open", []),
        "2026-03-12": ("open", []),
    }
    assert trend["2026-03-09"] == {"period": "2026-03-09", "coverage": "covered", "missing_accounts": [], **ZERO, **NO_TARGET}
    for day in ("2026-03-10", "2026-03-12"):
        assert trend[day]["orders"] == 1 and trend[day]["actual_commission"] == 20000
    assert result["coverage"]["accounts"] == [{"account": "CHIISTORE", "spans": [{"start": "2026-03-08", "end": "2026-03-09"}]}]


def test_one_outlier_order_date_widens_only_its_own_accounts_coverage():
    e = engine()
    # Documented shortcut of import_coverage: the export's requested range is not stored.
    _batch(e, "outlier", "CHIISTORE", "05/01/2025", "10/03/2026")
    _batch(e, "emlinh", "EMLINHNOIY", "10/03/2026")

    states = _states(analytics(e, accounts=["CHIISTORE", "EMLINHNOIY"], start=mar(1), end=mar(10), today=TODAY))

    assert states == {
        **{f"2026-03-{day:02d}": ("partial", ["EMLINHNOIY"]) for day in range(1, 10)},
        "2026-03-10": ("covered", []),
    }


def test_a_day_with_orders_is_never_shown_as_not_imported():
    e = engine()
    _batch(e, "chii", "CHIISTORE", "02/03/2026")
    # Rows whose raw import rows are gone (data from before raw rows were kept) have no span.
    with e.begin() as conn:
        conn.execute(raw_import_rows.delete())

    trend = _by_period(analytics(e, accounts=["CHIISTORE"], start=mar(1), end=mar(3), today=TODAY))

    assert trend["2026-03-01"]["coverage"] == trend["2026-03-03"]["coverage"] == "not_imported"
    assert trend["2026-03-02"]["coverage"] == "covered"
    assert trend["2026-03-02"]["actual_commission"] == 20000
    # A status filter narrows the values, not what was imported: the day stays covered, with no pending orders.
    pending = _by_period(analytics(e, accounts=["CHIISTORE"], start=mar(1), end=mar(3), statuses=["pending"], today=TODAY))
    assert pending["2026-03-02"] == {"period": "2026-03-02", "coverage": "covered", "missing_accounts": [], **ZERO, **NO_TARGET}


def test_coverage_stays_inside_the_scope_and_forgets_an_undone_file():
    e = engine()
    chii = _batch(e, "chii", "CHIISTORE", "01/03/2026", "03/03/2026")
    _batch(e, "emlinh", "EMLINHNOIY", "02/03/2026")

    result = analytics(e, accounts=["CHIISTORE"], start=mar(1), end=mar(4), today=TODAY)
    assert "EMLINHNOIY" not in json.dumps(result, default=str)

    undo_import(e, chii, undo_confirmation_phrase(chii))

    result = analytics(e, accounts=["CHIISTORE"], start=mar(1), end=mar(4), today=TODAY)
    assert {state for state, _ in _states(result).values()} == {"not_imported"}
    assert result["coverage"]["never_imported"] == ["CHIISTORE"]


def test_week_month_and_open_ranges_keep_the_sparse_trend():
    e = engine()
    _batch(e, "chii", "CHIISTORE", "02/03/2026", "05/03/2026")

    for group_by in ("week", "month"):
        result = analytics(e, accounts=["CHIISTORE"], start=mar(1), end=mar(31), group_by=group_by, today=TODAY)
        assert result["coverage"] is None
        assert all("coverage" not in row for row in result["trend"])
    unbounded = analytics(e, accounts=["CHIISTORE"], start=mar(1), today=TODAY)
    assert unbounded["coverage"] is None
    assert [row["period"] for row in unbounded["trend"]] == ["2026-03-02", "2026-03-05"]


def test_ranges_longer_than_a_year_and_an_empty_scope_keep_the_sparse_trend():
    e = engine()
    _batch(e, "chii", "CHIISTORE", "02/03/2026", "05/03/2026")

    # One dense row per day costs time and payload for every day asked; past a year the chart
    # keeps only the days with orders, as before coverage existed.
    longer = analytics(e, accounts=["CHIISTORE"], start=date(2025, 3, 1), end=mar(31), today=TODAY)
    assert longer["coverage"] is None
    assert [row["period"] for row in longer["trend"]] == ["2026-03-02", "2026-03-05"]
    one_year = analytics(e, accounts=["CHIISTORE"], start=date(2025, 3, 31), end=mar(31), today=TODAY)
    assert one_year["coverage"] is not None and len(one_year["trend"]) == 366
    # With no account in scope there is nothing that could be "not imported".
    empty = analytics(e, accounts=[], start=mar(1), end=mar(31), today=TODAY)
    assert empty["coverage"] is None and empty["trend"] == []


def test_api_returns_null_for_not_imported_days_and_hides_other_accounts(tmp_path):
    client, e, auth = oidc_api(tmp_path)
    _batch(e, "chii", "CHIISTORE", "02/03/2026")
    _batch(e, "emlinh", "EMLINHNOIY", "01/03/2026", "03/03/2026")
    viewer, _ = login(client, auth, "viewer@example.test", "viewer")
    auth.update_user(viewer.user_id or 0, accounts=["CHIISTORE"])
    march = {"start": "2026-03-01", "end": "2026-03-03"}

    for params in (march, {**march, "account": "ALL"}, {**march, "account": "CHIISTORE"}):
        response = client.get("/api/v1/analytics", params=params)
        first = response.json()["trend"][0]
        assert first == {"period": "2026-03-01", "coverage": "not_imported", "missing_accounts": ["CHIISTORE"], **NOT_IMPORTED, **NO_TARGET}
        assert "EMLINHNOIY" not in response.text and "THAOBRA" not in response.text


# --- Daily target on the dense day trend ------------------------------------------------------


def _day_targets(result: dict) -> dict[str, int | None]:
    return {row["period"]: row["daily_target"] for row in result["trend"]}


def _report_targets(e, **filters) -> dict[str, int | None]:
    """daily_report's scope (ALL) target per day, the source the day trend must agree with."""
    report = daily_report(e, start=TARGET_START, end=TARGET_END, **filters)
    return {row.day: None if row.daily_target is pd.NA else int(row.daily_target) for row in report.itertuples() if row.account == "ALL"}


def test_day_rows_carry_the_scope_target_and_step_at_the_month_boundary():
    e = _target_engine()
    february = [f"2026-02-{day}" for day in (26, 27, 28)]
    march = [f"2026-03-0{day}" for day in (1, 2, 3)]
    cases = {
        # Full scope: the ALL target of each month.
        "full_scope": ({}, {**dict.fromkeys(february, 20000), **dict.fromkeys(march, 30000)}),
        # A subset sums its accounts' targets; EMLINHNOIY has none for February, so neither has the subset.
        "subset": ({"accounts": ["CHIISTORE", "EMLINHNOIY"]}, {**dict.fromkeys(february, None), **dict.fromkeys(march, 25000)}),
        "single_account": ({"accounts": ["THAOBRA"]}, {**dict.fromkeys(february, None), **dict.fromkeys(march, 5000)}),
        # A status filter narrows the commission, so no target is comparable with it.
        "status_filter": ({"statuses": ["settled"]}, dict.fromkeys(february + march, None)),
    }

    for name, (filters, expected) in cases.items():
        targets = _day_targets(analytics(e, start=TARGET_START, end=TARGET_END, today=TODAY, **filters))
        assert targets == expected, name
        # Same rule as daily_report: every day it reports has the trend's target.
        assert {day: targets[day] for day in _report_targets(e, **filters)} == _report_targets(e, **filters), name


def _verdicts(result: dict) -> list[tuple[str, str, int | None, bool | None, int | None]]:
    return [(row["period"], row["coverage"], row["daily_target"], row["target_met"], row["target_shortfall"]) for row in result["trend"]]


def test_target_met_is_judged_only_on_finished_fully_imported_days_with_a_target():
    e = engine()
    # One order is 20,000 of commission. CHIISTORE's file spans the 2nd to the 4th, so the 3rd is a real 0.
    _batch(e, "chii", "CHIISTORE", "02/03/2026", "04/03/2026")
    _batch(e, "emlinh", "EMLINHNOIY", "02/03/2026")
    _batch(e, "thao", "THAOBRA", "02/03/2026", "03/03/2026")
    _batch(e, "anna", "ANNA", "02/03/2026")
    with e.begin() as conn:
        conn.execute(monthly_targets.insert(), [
            {"account": "CHIISTORE", "month": date(2026, 3, 1), "daily_target_commission": 20000},
            {"account": "EMLINHNOIY", "month": date(2026, 3, 1), "daily_target_commission": 5000},
            {"account": "THAOBRA", "month": date(2026, 3, 1), "daily_target_commission": 0},
        ])

    # Actual equal to the target is met; a covered 0 is missed, short by the whole target; not
    # imported and today (open) are not judged.
    assert _verdicts(analytics(e, accounts=["CHIISTORE"], start=mar(1), end=mar(5), today=mar(4))) == [
        ("2026-03-01", "not_imported", 20000, None, None),
        ("2026-03-02", "covered", 20000, True, None),
        ("2026-03-03", "covered", 20000, False, 20000),
        ("2026-03-04", "open", 20000, None, None),
    ]
    # A partial day is below the target only because an account is missing, so it is not judged either.
    assert _verdicts(analytics(e, accounts=["CHIISTORE", "EMLINHNOIY"], start=mar(1), end=mar(3), today=TODAY)) == [
        ("2026-03-01", "not_imported", 25000, None, None),
        ("2026-03-02", "covered", 25000, True, None),
        ("2026-03-03", "partial", 25000, None, None),
    ]
    # A target of 0 or no target at all gives no verdict.
    assert _verdicts(analytics(e, accounts=["THAOBRA"], start=mar(2), end=mar(3), today=TODAY)) == [
        ("2026-03-02", "covered", 0, None, None),
        ("2026-03-03", "covered", 0, None, None),
    ]
    assert _verdicts(analytics(e, accounts=["ANNA"], start=mar(2), end=mar(2), today=TODAY)) == [("2026-03-02", "covered", None, None, None)]

    # NEWACC never imported a file: the day state leaves it out (coverage.never_imported names it),
    # but its target is part of the scope's, so a day below that is short for lack of data, not of sales.
    with e.begin() as conn:
        conn.execute(monthly_targets.insert(), [{"account": "NEWACC", "month": date(2026, 3, 1), "daily_target_commission": 5000}])
    result = analytics(e, accounts=["CHIISTORE", "NEWACC"], start=mar(2), end=mar(3), today=TODAY)
    assert result["coverage"]["never_imported"] == ["NEWACC"]
    assert _verdicts(result) == [
        ("2026-03-02", "covered", 25000, None, None),
        ("2026-03-03", "covered", 25000, None, None),
    ]
