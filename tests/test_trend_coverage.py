from __future__ import annotations

import json
from datetime import date, datetime
from pathlib import Path

from sqlalchemy import update

from affiliate_report.accounts import create_account
from affiliate_report.db import import_batches, import_rows, monthly_targets
from affiliate_report.reports import analytics, daily_report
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
