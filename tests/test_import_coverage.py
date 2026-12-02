from __future__ import annotations

from datetime import date

from sqlalchemy import select

from affiliate_report.accounts import create_account
from affiliate_report.db import import_batches, import_rows
from affiliate_report.imports import undo_confirmation_phrase, undo_import
from affiliate_report.reports import import_coverage
from affiliate_report.sync_service import SyncService
from tests.test_imports import engine, raw_row
from tests.test_sync_service import PASSPHRASE, engine_at, import_package


def _import(e, name: str, days: list[str], account: str = "CHIISTORE", month: str = "02") -> int:
    rows = [
        raw_row(order=f"{account}-{day}", sku="S1", account=account, order_date=f"{day}/{month}/2026 08:00:00")
        for day in days
    ]
    return import_rows(e, filename=f"{name}.xlsx", file_bytes=name.encode(), account=account, rows=rows)["batch_id"]


def feb(day: int) -> date:
    return date(2026, 2, day)


def test_import_coverage_merges_overlapping_and_adjacent_batches_and_clips_to_the_range():
    e = engine()
    _import(e, "a", ["01", "05"])
    _import(e, "b", ["04", "10"])  # overlaps a
    _import(e, "c", ["11", "12"])  # starts the day after b ends
    _import(e, "d", ["20"])
    _import(e, "e", ["01", "28"], account="EMLINHNOIY")
    _import(e, "f", ["02"], account="EMLINHNOIY", month="03")  # outside the range

    coverage = import_coverage(e, ["CHIISTORE", "EMLINHNOIY", "THAOBRA"], feb(3), feb(25))

    assert coverage == {
        "CHIISTORE": [(feb(3), feb(12)), (feb(20), feb(20))],
        # One batch covers every day between its first and last order, quiet days included.
        "EMLINHNOIY": [(feb(3), feb(25))],
        "THAOBRA": [],
    }
    # Only the requested accounts are read.
    assert import_coverage(e, ["THAOBRA"], feb(1), feb(28)) == {"THAOBRA": []}
    assert import_coverage(e, [], feb(1), feb(28)) == {}


def test_import_coverage_counts_unchanged_rows_and_forgets_an_undone_batch():
    e = engine()
    _import(e, "first", ["01", "03"])
    # A wider re-export: 01 and 03 are unchanged, so only the 20th gets a new version from it.
    later = _import(e, "wider", ["01", "03", "20"])

    assert import_coverage(e, ["CHIISTORE"], feb(1), feb(28)) == {"CHIISTORE": [(feb(1), feb(20))]}

    undo_import(e, later, undo_confirmation_phrase(later))

    assert import_coverage(e, ["CHIISTORE"], feb(1), feb(28)) == {"CHIISTORE": [(feb(1), feb(3))]}


def test_import_coverage_survives_a_sync_round_trip(tmp_path):
    source = engine_at(tmp_path / "source.db")
    create_account(source, "CHIISTORE", display_name="CHIISTORE")
    _import(source, "first", ["01", "03"])
    _import(source, "wider", ["01", "03", "20"])
    target = engine_at(tmp_path / "target.db")

    package, _ = SyncService(source).export_package(PASSPHRASE)
    import_package(SyncService(target), package)

    with target.connect() as conn:
        assert len(conn.execute(select(import_batches.c.id)).all()) == 2
    assert import_coverage(target, ["CHIISTORE"], feb(1), feb(28)) == {"CHIISTORE": [(feb(1), feb(20))]}


def test_import_coverage_is_an_estimate_that_one_outlier_order_date_widens():
    e = engine()
    # The export's requested date range is not stored, so a file with one old order among
    # late-February rows is read as covering every day in between.
    rows = [
        raw_row(order="OLD", sku="S1", order_date="05/01/2026 08:00:00"),
        raw_row(order="F27", sku="S1", order_date="27/02/2026 08:00:00"),
        raw_row(order="F28", sku="S1", order_date="28/02/2026 08:00:00"),
    ]
    import_rows(e, filename="late-february.xlsx", file_bytes=b"late-february", account="CHIISTORE", rows=rows)

    assert import_coverage(e, ["CHIISTORE"], feb(1), feb(28)) == {"CHIISTORE": [(feb(1), feb(28))]}


def test_import_coverage_memo_notices_a_reused_batch_id():
    e = engine()
    _import(e, "first", ["01", "03"])
    undone = _import(e, "second", ["10", "12"])
    assert import_coverage(e, ["CHIISTORE"], feb(1), feb(28)) == {"CHIISTORE": [(feb(1), feb(3)), (feb(10), feb(12))]}

    undo_import(e, undone, undo_confirmation_phrase(undone))
    # SQLite hands the freed id to the next batch, so the batch count and max id look unchanged.
    assert _import(e, "third", ["20", "22"]) == undone

    assert import_coverage(e, ["CHIISTORE"], feb(1), feb(28)) == {"CHIISTORE": [(feb(1), feb(3)), (feb(20), feb(22))]}


def test_import_coverage_memo_notices_the_same_file_moved_to_another_account():
    e = engine()
    rows = [raw_row(order="O1", sku="S1", order_date="01/02/2026 08:00:00"), raw_row(order="O2", sku="S1", order_date="28/02/2026 08:00:00")]
    wrong = import_rows(e, filename="feb.xlsx", file_bytes=b"feb", account="CHIISTORE", rows=rows)["batch_id"]
    assert import_coverage(e, ["CHIISTORE", "EMLINHNOIY"], feb(1), feb(28)) == {"CHIISTORE": [(feb(1), feb(28))], "EMLINHNOIY": []}

    undo_import(e, wrong, undo_confirmation_phrase(wrong))
    # Same file, same reused id, now under the right account.
    moved = [raw_row(order=row["ID đơn hàng"], sku="S1", account="EMLINHNOIY", order_date=day) for row, day in zip(rows, ("01/02/2026 08:00:00", "28/02/2026 08:00:00"))]
    assert import_rows(e, filename="feb.xlsx", file_bytes=b"feb", account="EMLINHNOIY", rows=moved)["batch_id"] == wrong

    assert import_coverage(e, ["CHIISTORE", "EMLINHNOIY"], feb(1), feb(28)) == {"CHIISTORE": [], "EMLINHNOIY": [(feb(1), feb(28))]}
