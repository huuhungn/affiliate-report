"""The legacy-to-cloud migration endpoints (/api/v1/legacy/*) on databases written by released versions
(tests/fixtures/legacy, built by scripts/dev/build_legacy_fixtures.py)."""

from __future__ import annotations

import hashlib
import json
import shutil
import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from affiliate_report.api import create_app
from affiliate_report.db import get_engine, import_batches, init_db, order_line_versions, sample_tasks
from affiliate_report.imports import undo_import
from affiliate_report.legacy_migration import export_lines, is_frozen
from affiliate_report.reports import overview
from tests.test_api import api
from tests.test_api_auth import login, oidc_api
from tests.test_import_changes import batch, line

FIXTURES = sorted((Path(__file__).parent / "fixtures" / "legacy").glob("*.db"))
LEGACY = ("/api/v1/legacy/backup", "/api/v1/legacy/oracle?account=CHIISTORE", "/api/v1/legacy/export")


def open_fixture(tmp_path: Path, database: Path, host: str = "127.0.0.1"):
    copy = tmp_path / database.name
    shutil.copyfile(database, copy)
    engine = get_engine("sqlite:///" + copy.as_posix())
    init_db(engine)  # what the app does at start-up, so an old schema is current before it is exported
    return TestClient(create_app(engine), base_url=f"http://{host}", client=("127.0.0.1", 50000)), engine, copy


def lines_of(response) -> list[dict]:
    return [json.loads(text) for text in response.text.splitlines() if text.strip()]


def test_the_fixture_set_covers_the_released_versions():
    assert {path.stem for path in FIXTURES} >= {"v2.0.29", "v2.3.0", "v2.5.0", "v2.7.0", "v2.9.1"}


@pytest.mark.parametrize("database", FIXTURES, ids=lambda path: path.stem)
def test_export_has_every_batch_row_and_sample(tmp_path, database):
    client, engine, _ = open_fixture(tmp_path, database)
    response = client.get("/api/v1/legacy/export")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/x-ndjson")
    lines = lines_of(response)
    header, summary = lines[0], lines[-1]
    assert header["t"] == "header" and summary["t"] == "summary"
    with engine.connect() as conn:
        stored_batches = conn.execute(select(import_batches.c.id)).scalars().all()
        stored_rows = conn.execute(select(func.count()).select_from(order_line_versions)).scalar_one()
        stored_samples = conn.execute(select(sample_tasks.c.sync_id, sample_tasks.c.status)).all()
    batches = [item for item in lines if item["t"] == "batch"]
    assert len(batches) == len(stored_batches) == header["counts"]["batches"]
    assert sum(len(item["rows"]) for item in batches) == stored_rows == header["counts"]["rawRows"]
    assert all(item["state"] == "committed" and item["rows"] for item in batches)
    samples = {item["id"]: item for item in lines if item["t"] == "sample"}
    assert set(samples) == {row.sync_id for row in stored_samples}
    assert {item["status"] for item in samples.values()} <= {"todo", "posted"}  # "filmed" of v2.7.0 reads as todo
    assert header["counts"]["samples"]["total"] == len(stored_samples)
    assert summary["drift"]["versionsDiffer"] == 0 and summary["undoDelta"]["unexplained"] == 0
    assert {item["code"] for item in lines if item["t"] == "account"} == {"CHIISTORE", "EMLINHNOIY", "THAOBRA"}


def test_filmed_samples_export_as_todo_and_keep_their_notes(tmp_path):
    client, engine, _ = open_fixture(tmp_path, next(path for path in FIXTURES if path.stem == "v2.7.0"))
    with sqlite3.connect(tmp_path / "v2.7.0.db") as conn:
        assert conn.execute("select count(*) from sample_tasks where status = 'filmed'").fetchone()[0] == 1
    samples = [item for item in lines_of(client.get("/api/v1/legacy/export")) if item["t"] == "sample"]
    posted = next(item for item in samples if item["status"] == "posted")
    assert posted["videoUrl"] == "https://example.test/video/1" and posted["note"] == "Ghi chu thu nghiem" and posted["postedAt"]
    assert sorted(item["status"] for item in samples) == ["posted", "todo", "todo"]
    assert all(item["clientUpdatedAt"] for item in samples)


@pytest.mark.parametrize("database", FIXTURES, ids=lambda path: path.stem)
def test_oracle_replay_equals_the_reports_of_the_same_database(tmp_path, database):
    client, engine, _ = open_fixture(tmp_path, database)
    lines = lines_of(client.get("/api/v1/legacy/export"))
    for account in {item["account"] for item in lines if item["t"] == "batch"}:
        body = "\n".join(json.dumps(item) for item in lines if item["t"] == "batch" and item["account"] == account)
        response = client.post(f"/api/v1/legacy/oracle?account={account}", content=body)
        assert response.status_code == 200, response.text
        replay = response.json()
        expected = overview(engine, [account]).to_dict(orient="records")
        assert len(replay["overview"]) == len(expected)
        for got, want in zip(replay["overview"], expected):
            for key, value in want.items():
                assert got[key] == pytest.approx(value), (account, key)
        with engine.connect() as conn:
            current = conn.execute(
                select(func.count()).select_from(order_line_versions).where(order_line_versions.c.account == account, order_line_versions.c.is_current.is_(True))
            ).scalar_one()
        assert replay["currentRows"] == current
        assert replay["batches"] == sum(1 for item in lines if item["t"] == "batch" and item["account"] == account)


@pytest.mark.parametrize("path", LEGACY)
def test_foreign_host_is_refused(tmp_path, path):
    client, _, _ = open_fixture(tmp_path, FIXTURES[-1], host="evil.example.test")
    method = client.get if path.endswith("export") else client.post
    response = method(path)
    assert response.status_code in (400, 403), response.text


@pytest.mark.parametrize("path", LEGACY[:2] + ("/api/v1/legacy/freeze",))
def test_missing_csrf_token_is_refused_for_every_writing_endpoint(tmp_path, path):
    client, _, auth = oidc_api(tmp_path)
    login(client, auth, "owner@example.test", "owner")  # session cookie only, no X-CSRF-Token header
    response = client.post(path, json={"fingerprint": "0" * 64})
    assert response.status_code == 403, response.text


def test_oidc_deployments_cannot_export_even_with_csrf(tmp_path):
    client, _, auth = oidc_api(tmp_path)
    _, tokens = login(client, auth, "owner@example.test", "owner")
    response = client.get("/api/v1/legacy/export", headers={"X-CSRF-Token": tokens.csrf_token})
    assert response.status_code == 409


def test_backup_is_a_separate_complete_copy_and_the_original_is_untouched(tmp_path):
    client, engine, original = open_fixture(tmp_path, next(path for path in FIXTURES if path.stem == "v2.9.1"))
    before = hashlib.sha256(original.read_bytes()).hexdigest()
    payload = client.post("/api/v1/legacy/backup").json()
    copy = Path(payload["path"])
    assert copy.exists() and copy != original and copy.parent.name == "pre-migration" and payload["bytes"] == copy.stat().st_size
    assert hashlib.sha256(original.read_bytes()).hexdigest() == before
    with sqlite3.connect(copy) as conn:
        assert conn.execute("pragma integrity_check").fetchone()[0] == "ok"
        assert conn.execute("select count(*) from import_batches").fetchone()[0] == 4
        assert conn.execute("select count(*) from sample_tasks").fetchone()[0] == 3
    again = client.post("/api/v1/legacy/backup").json()
    assert Path(again["path"]).exists() and copy.exists(), "a second backup never replaces the first"


def test_capability_follows_whether_legacy_data_exists(tmp_path):
    engine = get_engine("sqlite:///" + (tmp_path / "empty.db").as_posix())
    init_db(engine)
    client = TestClient(create_app(engine), base_url="http://127.0.0.1", client=("127.0.0.1", 50000))
    assert client.get("/api/v1/meta").json()["capabilities"]["legacy_export"] is False
    assert client.get("/api/v1/legacy/export").status_code == 404
    (tmp_path / "full").mkdir()
    full, _, _ = open_fixture(tmp_path / "full", FIXTURES[-1])
    capabilities = full.get("/api/v1/meta").json()["capabilities"]
    assert capabilities["legacy_export"] is True and capabilities["legacy_frozen"] is False


def test_freeze_refuses_a_changed_database_then_blocks_every_write(tmp_path):
    client, engine, _ = open_fixture(tmp_path, FIXTURES[-1])
    header = lines_of(client.get("/api/v1/legacy/export"))[0]
    batch(engine, "later", [line("O9")])  # something changed after the export was read
    stale = client.post("/api/v1/legacy/freeze", json={"fingerprint": header["fingerprint"]})
    assert stale.status_code == 409 and not is_frozen(engine)
    fresh = lines_of(client.get("/api/v1/legacy/export"))[0]["fingerprint"]
    assert client.post("/api/v1/legacy/freeze", json={"fingerprint": fresh}).status_code == 200
    assert is_frozen(engine)
    assert client.get("/api/v1/meta").json()["capabilities"]["legacy_frozen"] is True
    assert client.get("/api/v1/overview").status_code == 200  # reading stays possible
    refused = client.post("/api/v1/admin/reset-data", json={"confirmation": "XOA DU LIEU"})
    assert refused.status_code == 423
    assert client.post("/api/v1/legacy/backup").status_code == 200  # the way back stays open


def test_an_undone_older_import_is_listed_as_the_known_undo_difference(tmp_path):
    client, engine = api(tmp_path)
    first = batch(engine, "1", [line("O1", "pending")])
    batch(engine, "2", [line("O1", "pending")])  # same row again: no new version, so the undo below leaves O1 without one
    undo_import(engine, first, f"HOAN TAC {first}")
    summary = lines_of(client.get("/api/v1/legacy/export"))[-1]
    assert summary["undoDelta"]["total"] == 1 and summary["undoDelta"]["d1"] == 1 and summary["undoDelta"]["unexplained"] == 0
    assert summary["undoDelta"]["items"][0]["legacy"] is None
    assert [item["t"] for item in lines_of(client.get("/api/v1/legacy/export"))].count("batch") == 1


def test_export_lines_batches_keep_the_legacy_import_order(tmp_path):
    client, engine, _ = open_fixture(tmp_path, FIXTURES[-1])
    batches = [item for item in export_lines(engine) if item["t"] == "batch"]
    assert [item["order"] for item in batches] == sorted(item["order"] for item in batches)
    assert len({item["order"] for item in batches}) == len(batches), "batches imported in one second still get distinct orders"
    assert all(item["order"] // 1000 == item["importedAt"] // 1000 for item in batches)
