"""The old local database is detected read-only: data that no cloud migration froze asks for v3.1.0 first."""

from __future__ import annotations

import hashlib
import shutil
import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from affiliate_report.api import create_app
from affiliate_report.legacy_data import FROZEN_MARKER, legacy_database_path, legacy_unmigrated

FIXTURES = Path(__file__).parent / "fixtures" / "legacy"

# The tables of a v2.5 database that decide the answer, as v2.5.0 created them (docs/schema.sql and the
# migrations at that tag; sample_tasks arrived in v2.7.0 and is absent here on purpose).
V2_5_SCHEMA = """
CREATE TABLE schema_migrations (
    version INTEGER NOT NULL, name VARCHAR(128) NOT NULL, checksum VARCHAR(64) NOT NULL,
    applied_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, PRIMARY KEY (version)
);
CREATE TABLE accounts (
    code VARCHAR(64) NOT NULL, sync_id VARCHAR(36), display_name VARCHAR(128) NOT NULL, active BOOLEAN NOT NULL,
    display_order INTEGER NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, PRIMARY KEY (code), UNIQUE (sync_id)
);
CREATE TABLE import_batches (
    id INTEGER PRIMARY KEY, file_sha TEXT NOT NULL, filename TEXT NOT NULL, account TEXT NOT NULL,
    uploaded_by_label TEXT, auth_method TEXT, auth_subject TEXT, inserted INTEGER NOT NULL DEFAULT 0,
    updated INTEGER NOT NULL DEFAULT 0, unchanged INTEGER NOT NULL DEFAULT 0, rejected INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE (account, file_sha)
);
CREATE TABLE monthly_targets (
    id INTEGER PRIMARY KEY, account TEXT NOT NULL, month DATE NOT NULL,
    daily_target_commission INTEGER NOT NULL, UNIQUE (account, month)
);
"""


def _digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _database(path: Path, *statements: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    try:
        conn.executescript(V2_5_SCHEMA)
        for statement in statements:
            conn.execute(statement)
        conn.commit()
    finally:
        conn.close()
    return path


def assert_unmigrated(path: Path, expected: bool) -> None:
    assert legacy_unmigrated(path) is expected


def _untouched(path: Path, check) -> None:
    """Runs `check` and asserts the folder holds the same files with the same bytes afterwards."""
    before = {item.name: _digest(item) for item in path.parent.iterdir()}
    check()
    assert {item.name: _digest(item) for item in path.parent.iterdir()} == before


@pytest.mark.parametrize("fixture", sorted(FIXTURES.glob("*.db")), ids=lambda item: item.stem)
def test_real_databases_of_released_versions_count_as_not_moved(tmp_path, fixture):
    database = tmp_path / "affiliate_report.db"
    shutil.copyfile(fixture, database)

    _untouched(database, lambda: assert_unmigrated(database, True))


@pytest.mark.parametrize(
    "row",
    [
        "INSERT INTO import_batches (file_sha, filename, account) VALUES ('a', 'affiliate_orders_1.xlsx', 'SHOP')",
        "INSERT INTO accounts (code, display_name, active, display_order) VALUES ('SHOP', 'Shop', 1, 0)",
        "INSERT INTO monthly_targets (account, month, daily_target_commission) VALUES ('ALL', '2025-01-01', 100)",
    ],
    ids=["import", "account", "target"],
)
def test_a_v2_5_database_with_data_counts_as_not_moved_and_stays_byte_identical(tmp_path, row):
    database = _database(tmp_path / "affiliate_report.db", row)

    _untouched(database, lambda: assert_unmigrated(database, True))


def test_samples_count_as_data(tmp_path):
    database = tmp_path / "affiliate_report.db"
    shutil.copyfile(FIXTURES / "v2.9.1.db", database)
    conn = sqlite3.connect(database)
    conn.executescript("DELETE FROM raw_import_rows; DELETE FROM order_line_versions; DELETE FROM import_batches; "
                       "DELETE FROM monthly_targets; DELETE FROM accounts;")
    conn.commit()
    conn.close()

    assert legacy_unmigrated(database) is True


def test_a_database_frozen_by_a_finished_migration_is_done(tmp_path):
    database = _database(tmp_path / "affiliate_report.db", "INSERT INTO accounts (code, display_name, active, display_order) VALUES ('SHOP', 'Shop', 1, 0)")
    (tmp_path / FROZEN_MARKER).write_text('{"frozenAt": "2026-12-10T00:00:00+00:00", "appVersion": "3.1.0"}', encoding="utf-8")

    _untouched(database, lambda: assert_unmigrated(database, False))


def test_no_database_and_empty_databases_have_nothing_to_move(tmp_path):
    assert legacy_unmigrated(tmp_path / "affiliate_report.db") is False
    assert not (tmp_path / "affiliate_report.db").exists()

    empty_file = tmp_path / "empty" / "affiliate_report.db"
    empty_file.parent.mkdir()
    empty_file.touch()
    assert legacy_unmigrated(empty_file) is False

    schema_only = _database(tmp_path / "schema-only" / "affiliate_report.db")
    _untouched(schema_only, lambda: assert_unmigrated(schema_only, False))


def test_an_unreadable_file_does_not_crash_and_asks_for_v3_1(tmp_path):
    corrupt = tmp_path / "affiliate_report.db"
    corrupt.write_bytes(b"this is not a SQLite database" * 100)

    _untouched(corrupt, lambda: assert_unmigrated(corrupt, True))


def test_a_locked_database_does_not_crash_and_asks_for_v3_1(tmp_path):
    database = _database(tmp_path / "affiliate_report.db")
    writer = sqlite3.connect(database, isolation_level=None)
    try:
        writer.execute("BEGIN EXCLUSIVE")
        assert legacy_unmigrated(database) is True
    finally:
        writer.execute("ROLLBACK")
        writer.close()


def test_meta_reports_the_flag_and_startup_never_touches_the_file(tmp_path, monkeypatch):
    database = tmp_path / "data" / "affiliate_report.db"
    database.parent.mkdir()
    shutil.copyfile(FIXTURES / "v2.5.0.db", database)
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{database.as_posix()}")
    before = _digest(database)

    client = TestClient(create_app(), base_url="http://127.0.0.1", client=("127.0.0.1", 50000))
    meta = client.get("/api/v1/meta").json()

    assert meta["capabilities"]["legacy_unmigrated"] is True
    assert _digest(database) == before
    assert sorted(item.name for item in database.parent.iterdir()) == ["affiliate_report.db"]


@pytest.mark.parametrize("content", [None, b"\x00garbage"], ids=["missing", "corrupt"])
def test_startup_survives_a_missing_or_corrupt_database(tmp_path, monkeypatch, content):
    database = tmp_path / "affiliate_report.db"
    if content is not None:
        database.write_bytes(content)
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{database.as_posix()}")

    client = TestClient(create_app(), base_url="http://127.0.0.1", client=("127.0.0.1", 50000))

    assert client.get("/health").status_code == 200
    assert client.get("/api/v1/meta").json()["capabilities"]["legacy_unmigrated"] is (content is not None)
    assert database.exists() is (content is not None)


def test_the_database_path_comes_from_database_url(tmp_path, monkeypatch):
    target = tmp_path / "data" / "affiliate_report.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{target.as_posix()}")

    assert legacy_database_path() == target.resolve()
    with pytest.raises(ValueError):
        legacy_database_path("postgresql://example/db")
