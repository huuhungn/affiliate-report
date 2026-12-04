from __future__ import annotations

import json
from datetime import date, datetime
from pathlib import Path

from sqlalchemy import update

from affiliate_report.accounts import create_account
from affiliate_report.db import import_batches, import_rows, raw_import_rows
from affiliate_report.reports import analytics
from tests.test_api_auth import login, oidc_api
from tests.test_imports import engine, raw_row
from tests.test_trend_coverage import END, START, TODAY, _golden_engine


def mar(day: int) -> date:
    return date(2026, 3, day)


# Every view whose numbers the per-account range coverage must leave alone: a closed range, a status
# filter, an account subset, a range that includes today, a range too long for the dense day trend
# (with a status filter, so the unfiltered rows are read separately) and an open range.
GOLDEN_VIEWS = {
    "closed": {"start": START, "end": END, "today": TODAY},
    "settled_only": {"start": START, "end": END, "statuses": ["settled"], "today": TODAY},
    "subset": {"accounts": ["CHIISTORE"], "start": START, "end": END, "today": TODAY},
    "includes_today": {"start": mar(1), "end": mar(6), "today": mar(4)},
    "long_pending": {"start": date(2025, 1, 1), "end": mar(31), "statuses": ["pending"], "today": TODAY},
    "open": {"today": TODAY},
}


def _golden_outputs(e) -> dict:
    """Every analytics output the golden test freezes, in plain JSON types."""
    return {name: json.loads(json.dumps(analytics(e, **view), default=str)) for name, view in GOLDEN_VIEWS.items()}


# Captured from main (90b1e28) with _golden_outputs: the range coverage must not move any other value.
GOLDEN = json.loads((Path(__file__).parent / "fixtures" / "coverage_freshness_golden.json").read_text(encoding="utf-8"))


def test_golden_outputs_other_than_the_range_coverage_are_unchanged():
    out = _golden_outputs(_golden_engine())

    assert out.keys() == GOLDEN.keys()
    for name, result in out.items():
        result["data_quality"].pop("range_coverage", None)
        # The day trend's target fields are frozen by test_trend_coverage instead.
        for row in result["trend"]:
            row.pop("daily_target", None)
            row.pop("target_met", None)
            row.pop("target_shortfall", None)
        assert result == GOLDEN[name], name


# --- Per-account coverage of the viewed range (data_quality.range_coverage) --------------------

SETTLED, PENDING, INELIGIBLE = "Đã quyết toán", "Đang chờ", "Không đủ điều kiện"
# Any label TikTok adds later maps to "unknown" (parser.normalize_status), which is not final either.
UNKNOWN = "Trạng thái mới"


def _import(e, name: str, account: str, *orders: tuple[str, str], created_at: datetime | None = None) -> int:
    """One import file for `account` holding one order per (day "dd/mm/yyyy", status label)."""
    rows = [
        raw_row(order=f"{name}-{index}", sku="S1", account=account, status=status, order_date=f"{day} 08:00:00")
        for index, (day, status) in enumerate(orders)
    ]
    batch_id = import_rows(e, filename=f"{name}.xlsx", file_bytes=name.encode(), account=account, rows=rows)["batch_id"]
    if created_at:
        with e.begin() as conn:
            conn.execute(update(import_batches).where(import_batches.c.id == batch_id).values(created_at=created_at))
    return batch_id


def _days(*days: int, status: str = SETTLED) -> list[tuple[str, str]]:
    return [(f"{day:02d}/03/2026", status) for day in days]


def _gap(start: date, end: date) -> dict[str, str]:
    return {"start": start.isoformat(), "end": end.isoformat()}


def _range_coverage(e, **view) -> dict[str, dict] | None:
    rows = analytics(e, **{"today": TODAY, **view})["data_quality"]["range_coverage"]
    return None if rows is None else {row["account"]: row for row in rows}


def test_a_closed_range_that_is_fully_imported_and_settled_is_final():
    e = engine()
    _import(e, "chii", "CHIISTORE", *_days(1, 6), *_days(3, status=INELIGIBLE))

    assert _range_coverage(e, accounts=["CHIISTORE"], start=mar(1), end=mar(6)) == {
        "CHIISTORE": {"account": "CHIISTORE", "not_imported": [], "final": True},
    }


def test_pending_or_unknown_lines_keep_a_covered_closed_range_open():
    e = engine()
    _import(e, "chii", "CHIISTORE", *_days(1, 6), *_days(3, status=PENDING))
    _import(e, "emlinh", "EMLINHNOIY", *_days(1, 6), *_days(4, status=UNKNOWN))

    coverage = _range_coverage(e, accounts=["CHIISTORE", "EMLINHNOIY"], start=mar(1), end=mar(6))

    assert coverage == {
        "CHIISTORE": {"account": "CHIISTORE", "not_imported": [], "final": False},
        "EMLINHNOIY": {"account": "EMLINHNOIY", "not_imported": [], "final": False},
    }
    # A day without those lines is settled, so a range around it alone is final again.
    assert _range_coverage(e, accounts=["CHIISTORE"], start=mar(5), end=mar(6))["CHIISTORE"]["final"] is True


def test_a_gap_is_flagged_from_order_dates_not_from_the_import_time():
    e = engine()
    # An old import that covers the range raises nothing.
    _import(e, "chii", "CHIISTORE", *_days(1, 6), created_at=datetime(2026, 3, 7, 1, 0))
    # A recent import of an old file does not hide the days it does not hold.
    _import(e, "emlinh-a", "EMLINHNOIY", *_days(1, 2), created_at=datetime(2026, 12, 1, 9, 0))
    _import(e, "emlinh-b", "EMLINHNOIY", *_days(5), created_at=datetime(2026, 12, 1, 9, 5))

    coverage = _range_coverage(e, accounts=["CHIISTORE", "EMLINHNOIY"], start=mar(1), end=mar(6))

    assert coverage["CHIISTORE"] == {"account": "CHIISTORE", "not_imported": [], "final": True}
    assert coverage["EMLINHNOIY"] == {"account": "EMLINHNOIY", "not_imported": [_gap(mar(3), mar(4)), _gap(mar(6), mar(6))], "final": False}
    # Past a year the day trend stays sparse, but the range is still checked.
    long_range = _range_coverage(e, accounts=["CHIISTORE"], start=date(2025, 1, 1), end=mar(6))
    assert long_range["CHIISTORE"]["not_imported"] == [_gap(date(2025, 1, 1), date(2026, 2, 28))]


def test_a_range_that_includes_today_is_never_final_and_today_is_no_gap():
    e = engine()
    _import(e, "chii", "CHIISTORE", *_days(1, 3))

    assert _range_coverage(e, accounts=["CHIISTORE"], start=mar(1), end=mar(6), today=mar(4)) == {
        "CHIISTORE": {"account": "CHIISTORE", "not_imported": [], "final": False},
    }
    # A day is over at midnight: the same range seen the next day has a gap on the 4th.
    assert _range_coverage(e, accounts=["CHIISTORE"], start=mar(1), end=mar(6), today=mar(5))["CHIISTORE"]["not_imported"] == [_gap(mar(4), mar(4))]
    # A range that ended yesterday is closed.
    assert _range_coverage(e, accounts=["CHIISTORE"], start=mar(1), end=mar(3), today=mar(4))["CHIISTORE"]["final"] is True


def test_an_order_dated_after_yesterday_does_not_stretch_a_gap():
    e = engine()
    _import(e, "early", "CHIISTORE", *_days(1, 2))
    _import(e, "ahead", "CHIISTORE", *_days(6))

    # Seen on the 4th, the 6th is not over: only the 3rd is a closed day without an import.
    assert _range_coverage(e, accounts=["CHIISTORE"], start=mar(1), end=mar(6), today=mar(4))["CHIISTORE"]["not_imported"] == [_gap(mar(3), mar(3))]


def test_a_never_imported_account_is_left_to_the_freshness_list():
    e = engine()
    for code in ("CHIISTORE", "THAOBRA"):
        create_account(e, code)
    _import(e, "chii", "CHIISTORE", *_days(1, 6))

    quality = analytics(e, start=mar(1), end=mar(6), today=TODAY)["data_quality"]

    assert [row["account"] for row in quality["range_coverage"]] == ["CHIISTORE"]
    assert [row["account"] for row in quality["account_freshness"] if row["last_import_at"] is None] == ["THAOBRA"]
    assert analytics(e, accounts=["THAOBRA"], start=mar(1), end=mar(6), today=TODAY)["data_quality"]["range_coverage"] == []


def test_without_a_dated_range_there_is_no_range_coverage():
    e = engine()
    _import(e, "chii", "CHIISTORE", *_days(1, 6))

    assert _range_coverage(e, accounts=["CHIISTORE"]) is None
    assert _range_coverage(e, accounts=["CHIISTORE"], start=mar(1)) is None
    assert _range_coverage(e, accounts=["CHIISTORE"], end=mar(6)) is None


def test_a_status_filter_hides_neither_unsettled_lines_nor_gaps():
    e = engine()
    _import(e, "chii", "CHIISTORE", *_days(1, 6), *_days(3, status=PENDING))
    _import(e, "emlinh", "EMLINHNOIY", *_days(1, 2, status=PENDING))

    coverage = _range_coverage(e, accounts=["CHIISTORE", "EMLINHNOIY"], start=mar(1), end=mar(6), statuses=["settled"])

    assert coverage == {
        "CHIISTORE": {"account": "CHIISTORE", "not_imported": [], "final": False},
        "EMLINHNOIY": {"account": "EMLINHNOIY", "not_imported": [_gap(mar(3), mar(6))], "final": False},
    }


def test_range_gaps_match_the_not_imported_days_of_the_trend():
    e = engine()
    _import(e, "chii", "CHIISTORE", *_days(1, 6))
    # Without raw rows only the account's own order days still count as imported, as in the day trend.
    with e.begin() as conn:
        conn.execute(raw_import_rows.delete())

    result = analytics(e, accounts=["CHIISTORE"], start=mar(1), end=mar(6), today=TODAY)

    assert result["data_quality"]["range_coverage"] == [{"account": "CHIISTORE", "not_imported": [_gap(mar(2), mar(5))], "final": False}]
    assert [row["period"] for row in result["trend"] if row["coverage"] == "not_imported"] == [f"2026-03-0{day}" for day in range(2, 6)]


def test_range_coverage_only_lists_accounts_the_caller_may_see(tmp_path):
    client, e, auth = oidc_api(tmp_path)
    _import(e, "chii", "CHIISTORE", *_days(1, 6))
    _import(e, "emlinh", "EMLINHNOIY", *_days(1, 2))
    params = {"start": "2026-03-01", "end": "2026-03-06"}

    login(client, auth, "owner@example.test", "owner")
    owner_view = client.get("/api/v1/analytics", params=params).json()["data_quality"]["range_coverage"]
    assert [row["account"] for row in owner_view] == ["CHIISTORE", "EMLINHNOIY"]

    viewer, _ = login(client, auth, "viewer@example.test", "viewer")
    auth.update_user(viewer.user_id or 0, accounts=["CHIISTORE", "THAOBRA"])
    whole_scope = client.get("/api/v1/analytics", params=params).json()["data_quality"]["range_coverage"]
    selected = client.get("/api/v1/analytics", params={**params, "account": "THAOBRA"}).json()["data_quality"]["range_coverage"]

    assert whole_scope == [{"account": "CHIISTORE", "not_imported": [], "final": True}]
    assert selected == []
    assert client.get("/api/v1/analytics", params={**params, "account": "EMLINHNOIY"}).status_code == 403
