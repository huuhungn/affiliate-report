"""Import times are UTC end to end: stored as naive UTC by Python, served with an explicit offset.

The browser reads an offset-less ISO string as local time, so a fresh import showed hours in the past
(UTC+7). The database default (func.now()) is UTC on SQLite but follows the session time zone on
PostgreSQL, hence the explicit Python timestamp.
"""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

from sqlalchemy import Engine, event, select

import affiliate_report.db as db_module
from affiliate_report.accounts import create_account
from affiliate_report.db import import_batches, import_rows
from affiliate_report.reports import utc_isoformat
from affiliate_report.sync_service import CONFIRMATION_PHRASE, SyncService
from tests.test_api import api, raw_export_row, xlsx_bytes
from tests.test_imports import engine, raw_row
from tests.test_sync_service import PASSPHRASE, engine_at, imported_engine

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
FROZEN_UTC = datetime(2020, 1, 2, 3, 4, 5, 678901, tzinfo=timezone.utc)


class _FrozenDatetime(datetime):
    @classmethod
    def now(cls, tz=None):
        return FROZEN_UTC.astimezone(tz) if tz is not None else FROZEN_UTC.replace(tzinfo=None)


@contextmanager
def _batch_created_at_writes():
    """created_at values handed to SQLAlchemy for import_batches inserts, on any engine.

    SQLite drops tzinfo on write, so only the value before the dialect sees it shows whether
    PostgreSQL would shift an aware value to the session time zone. Listens on Engine because
    the sync import writes through a staging engine of its own.
    """
    seen = []

    def capture(_conn, statement, *_args):
        if getattr(statement, "is_insert", False) and statement.table is import_batches:
            seen.append(statement.compile().params.get("created_at"))

    event.listen(Engine, "before_execute", capture)
    try:
        yield seen
    finally:
        event.remove(Engine, "before_execute", capture)


def test_utc_isoformat_marks_naive_values_as_utc_and_keeps_aware_offsets():
    assert utc_isoformat(datetime(2026, 12, 2, 1, 30)) == "2026-12-02T01:30:00+00:00"
    aware = datetime(2026, 12, 2, 8, 30, tzinfo=timezone(timedelta(hours=7)))
    assert utc_isoformat(aware) == "2026-12-02T08:30:00+07:00"
    assert utc_isoformat(None) is None


def test_import_stores_created_at_as_naive_utc_taken_in_python(monkeypatch):
    monkeypatch.setattr(db_module, "datetime", _FrozenDatetime, raising=False)
    e = engine()
    create_account(e, "CHIISTORE")

    with _batch_created_at_writes() as writes:
        result = import_rows(e, filename="a.xlsx", file_bytes=b"a", account="CHIISTORE", rows=[raw_row()])

    # Whole seconds, like SQLite CURRENT_TIMESTAMP before, so <time dateTime> stays valid HTML.
    assert writes == [datetime(2020, 1, 2, 3, 4, 5)]
    assert writes[0].tzinfo is None
    assert result["created_at"] == datetime(2020, 1, 2, 3, 4, 5)

    with e.connect() as conn:
        stored = conn.execute(select(import_batches.c.created_at).where(import_batches.c.id == result["batch_id"])).scalar_one()
    assert stored == datetime(2020, 1, 2, 3, 4, 5)


def test_upload_history_undo_preview_and_undo_all_report_the_same_utc_time(tmp_path):
    client, _ = api(tmp_path)
    upload = {"data": {"account": "CHIISTORE"}, "files": {"file": ("affiliate_orders.xlsx", xlsx_bytes([raw_export_row()]), XLSX)}}

    first = client.post("/api/v1/imports", **upload).json()
    created_at = first["created_at"]
    assert created_at.endswith("+00:00")
    assert abs(datetime.fromisoformat(created_at) - datetime.now(timezone.utc)) < timedelta(minutes=5)

    duplicate = client.post("/api/v1/imports", **upload).json()
    assert duplicate["duplicate"] is True
    assert duplicate["created_at"] == created_at

    assert client.get("/api/v1/imports").json()["items"][0]["created_at"] == created_at
    preview = client.get(f"/api/v1/imports/{first['batch_id']}/undo-preview").json()
    assert preview["created_at"] == created_at

    removed = client.request("DELETE", f"/api/v1/imports/{first['batch_id']}", json={"confirmation": preview["confirmation"], "identity": preview["identity"]})
    assert removed.status_code == 200
    assert removed.json()["created_at"] == created_at


def test_sync_import_stores_batch_created_at_as_naive_utc(tmp_path):
    source = imported_engine(tmp_path / "source.db")
    with source.connect() as conn:
        source_time = conn.execute(select(import_batches.c.created_at)).scalar_one()
    package, _ = SyncService(source).export_package(PASSPHRASE)
    service = SyncService(engine_at(tmp_path / "target.db"))

    with _batch_created_at_writes() as writes:
        service.import_preview(service.preview(package, PASSPHRASE)["preview_id"], CONFIRMATION_PHRASE)

    assert len(writes) == 1
    assert writes[0].tzinfo is None
    assert writes[0] == source_time


def test_phone_import_reports_the_same_utc_time_as_the_upload_api(tmp_path):
    client, _ = api(tmp_path)
    assert client.get("/api/v1/pairing").status_code == 200

    result = client.app.state.pairing._nhan_tep("CHIISTORE", "affiliate_orders.xlsx", xlsx_bytes([raw_export_row()]))

    assert result["created_at"].endswith("+00:00")
    assert client.get("/api/v1/imports").json()["items"][0]["created_at"] == result["created_at"]
