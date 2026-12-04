"""Timing gate for the per-day import coverage of the day trend (v2.4.0 plan, PR-A).

Run on purpose only: AR_PERF=1 python -m pytest -q -s tests/test_coverage_perf.py
It measures P0.3c's existing _BATCH_SPANS memo and adds no cache of its own.
"""

from __future__ import annotations

import os
import time
from datetime import date, datetime, timedelta
from statistics import median

import pytest

from affiliate_report import reports
from affiliate_report.db import get_engine, import_batches, init_db, order_line_versions, raw_import_rows

pytestmark = pytest.mark.skipif(os.environ.get("AR_PERF") != "1", reason="timing gate: set AR_PERF=1 to run")

ACCOUNTS = ["PERFA", "PERFB", "PERFC"]
BATCHES, DAYS_PER_BATCH, ORDERS_PER_DAY = 50, 30, 100  # 50 x 3,000 = 150,000 raw rows
FIRST_DAY = date(2026, 1, 1)
START, END = date(2026, 3, 1), date(2026, 3, 31)
TODAY = date(2026, 12, 2)
SAMPLES = 5
PAIRS = 15


@pytest.fixture(scope="module")
def engine(tmp_path_factory):
    """3 accounts, 50 overlapping 30-day exports: each starts 10 days after its account's previous one."""
    e = get_engine(f"sqlite:///{(tmp_path_factory.mktemp('perf') / 'perf.db').as_posix()}")
    init_db(e)
    batches, raws, versions = [], [], {}
    for batch_id in range(1, BATCHES + 1):
        account = ACCOUNTS[(batch_id - 1) % len(ACCOUNTS)]
        first = FIRST_DAY + timedelta(days=10 * ((batch_id - 1) // len(ACCOUNTS)))
        batches.append({"id": batch_id, "file_sha": f"{batch_id:064x}", "filename": f"affiliate_orders_{batch_id}.xlsx", "account": account})
        for offset in range(DAYS_PER_BATCH):
            day = first + timedelta(days=offset)
            for order in range(ORDERS_PER_DAY):
                key = f"{account}|{day.isoformat()}|{order}"
                raws.append({"batch_id": batch_id, "row_number": len(raws) + 2, "business_key": key, "raw_json": {}})
                # Re-exported unchanged rows keep the version of the first batch that brought them.
                versions.setdefault(key, {
                    "business_key": key, "account": account, "order_id": key, "sku_id": "S1", "status": "settled",
                    "order_date": datetime.combine(day, datetime.min.time()) + timedelta(hours=8),
                    "gmv": 100000, "units_sold": 1, "units_refunded": 0, "estimated_commission": 10000,
                    "final_received": 7000, "normalized_hash": key, "batch_id": batch_id,
                })
    with e.begin() as conn:
        conn.execute(import_batches.insert(), batches)
        conn.execute(order_line_versions.insert(), list(versions.values()))
        conn.execute(raw_import_rows.insert(), raws)
    assert len(raws) == 150_000
    return e


def _timed(call) -> float:
    began = time.perf_counter()
    call()
    return time.perf_counter() - began


def _day_analytics(e):
    return reports.analytics(e, accounts=ACCOUNTS, start=START, end=END, group_by="day", today=TODAY)


def test_cold_coverage_after_an_import_stays_under_one_second(engine):
    samples = []
    for _ in range(SAMPLES):
        # Cold: the memo is empty again after every import, undo or sync.
        reports._BATCH_SPANS.clear()
        samples.append(_timed(lambda: _day_analytics(engine)))
    print(f"\ncold analytics(day, 31 days) samples s: {[round(sample, 4) for sample in samples]} median {median(samples):.4f}")
    assert len(_day_analytics(engine)["trend"]) == 31
    assert median(samples) <= 1.0


def test_warm_coverage_adds_little_to_every_later_call(engine, monkeypatch):
    _day_analytics(engine)  # prime once, never clear
    coverage = [_timed(lambda: reports.import_coverage(engine, ACCOUNTS, START, END)) for _ in range(SAMPLES)]
    # Interleaved pairs, so load that drifts during the run hits both sides alike.
    real, step, dense, stubbed = reports._day_trend_coverage, [], [], []

    def timed_step(*args):
        began = time.perf_counter()
        result = real(*args)
        step.append(time.perf_counter() - began)
        return result

    for _ in range(PAIRS):
        monkeypatch.setattr(reports, "_day_trend_coverage", timed_step)
        dense.append(_timed(lambda: _day_analytics(engine)))
        monkeypatch.setattr(reports, "_day_trend_coverage", lambda e, current, sparse, *rest: (sparse, None))
        stubbed.append(_timed(lambda: _day_analytics(engine)))
    print(f"\nwarm import_coverage samples s: {[round(sample, 4) for sample in coverage]} median {median(coverage):.4f}")
    print(f"warm analytics dense samples s: {[round(sample, 4) for sample in dense]} median {median(dense):.4f}")
    print(f"warm analytics stubbed samples s: {[round(sample, 4) for sample in stubbed]} median {median(stubbed):.4f}")
    print(f"diagnostic only, dense step alone s: {[round(sample, 4) for sample in step]} median {median(step):.4f}")
    assert median(coverage) <= 0.050
    assert median(dense) - median(stubbed) <= 0.060
