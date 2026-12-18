"""The legacy-to-cloud migration endpoints (/api/v1/legacy/*) on databases written by released versions
(tests/fixtures/legacy, built by scripts/dev/build_legacy_fixtures.py)."""

from __future__ import annotations

import hashlib
import json
import shutil
import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from affiliate_report.api import create_app
from affiliate_report.db import (
    FROZEN_NAME,
    LegacyFrozenError,
    get_engine,
    import_batches,
    init_db,
    order_line_versions,
    sample_tasks,
    sync_history,
)
from affiliate_report.imports import undo_import
from affiliate_report.legacy_migration import _batch_plan, export_lines, fingerprint, freeze, is_frozen
from affiliate_report.samples import delete_sample
from affiliate_report.reports import overview
from tests.test_api import api
from tests.test_import_changes import batch, line

FIXTURES = sorted((Path(__file__).parent / "fixtures" / "legacy").glob("*.db"))
LEGACY = ("/api/v1/legacy/backup", "/api/v1/legacy/oracle?account=CHIISTORE", "/api/v1/legacy/export")


def with_csrf(client: TestClient) -> TestClient:
    """What the web app does: `meta` sets the double-submit cookie, every legacy call echoes it in X-CSRF-Token."""
    assert client.get("/api/v1/meta").status_code == 200
    client.headers["X-CSRF-Token"] = client.cookies["csrf_token"]
    return client


def open_fixture(tmp_path: Path, database: Path, host: str = "127.0.0.1"):
    copy = tmp_path / database.name
    shutil.copyfile(database, copy)
    engine = get_engine("sqlite:///" + copy.as_posix())
    init_db(engine)  # what the app does at start-up, so an old schema is current before it is exported
    client = TestClient(create_app(engine), base_url=f"http://{host}", client=("127.0.0.1", 50000))
    return (with_csrf(client) if host == "127.0.0.1" else client), engine, copy


def legacy_api(tmp_path: Path):
    client, engine = api(tmp_path)
    return with_csrf(client), engine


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


@pytest.mark.parametrize("path", LEGACY + ("/api/v1/legacy/freeze",))
def test_foreign_host_is_refused(tmp_path, path):
    client, _, _ = open_fixture(tmp_path, FIXTURES[-1], host="evil.example.test")
    # A valid double-submit pair, so only the Host check can refuse.
    headers = {"Cookie": "csrf_token=token-1", "X-CSRF-Token": "token-1"}
    method = client.get if path.endswith("export") else client.post
    response = method(path, headers=headers, **({} if path.endswith("export") else {"json": {"fingerprint": "0" * 64}}))
    assert response.status_code in (400, 403), response.text
    assert "CSRF" not in response.text


@pytest.mark.parametrize("path", LEGACY + ("/api/v1/legacy/freeze",))
@pytest.mark.parametrize("token", ["missing", "cookie only", "header only", "wrong"])
def test_a_missing_or_wrong_csrf_token_is_refused(tmp_path, path, token):
    client, _, _ = open_fixture(tmp_path, FIXTURES[-1])
    cookie = client.cookies["csrf_token"]
    del client.headers["X-CSRF-Token"]
    if token in ("missing", "header only"):
        client.cookies.clear()
    if token == "header only":
        client.headers["X-CSRF-Token"] = cookie
    if token == "wrong":
        client.headers["X-CSRF-Token"] = cookie[::-1]
    method = client.get if path.endswith("export") else client.post
    response = method(path, **({} if path.endswith("export") else {"json": {"fingerprint": "0" * 64}}))
    assert response.status_code == 403, response.text
    assert response.json()["detail"] == "CSRF token is invalid"


def test_meta_sets_the_csrf_cookie_once(tmp_path):
    client, _ = api(tmp_path)
    first = client.get("/api/v1/meta")
    cookie = first.cookies.get("csrf_token")
    assert cookie and "samesite=strict" in first.headers["set-cookie"].lower() and "httponly" not in first.headers["set-cookie"].lower()
    assert "set-cookie" not in client.get("/api/v1/meta").headers, "an existing token is kept, so open tabs stay valid"
    assert client.cookies["csrf_token"] == cookie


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
    client = with_csrf(TestClient(create_app(engine), base_url="http://127.0.0.1", client=("127.0.0.1", 50000)))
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
    refused = client.put("/api/v1/targets/CHIISTORE/2026-03", json={"daily_target_commission": 1})
    assert refused.status_code == 423
    assert client.post("/api/v1/legacy/backup").status_code == 200  # the way back stays open


def test_an_undone_older_import_is_listed_as_the_known_undo_difference(tmp_path):
    client, engine = legacy_api(tmp_path)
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


def add_sample(engine, name="Sample", **values):
    with engine.begin() as conn:
        return conn.execute(sample_tasks.insert().values(
            sync_id=values.pop("sync_id", str(uuid4())), account="CHIISTORE",
            product_name=name, deadline_at=datetime(2026, 1, 5), status="todo", **values,
        )).inserted_primary_key[0]


def test_a_write_during_the_export_is_visible_in_the_closing_fingerprint(tmp_path):
    client, engine = legacy_api(tmp_path)
    batch(engine, "1", [line("O1")])
    stream = export_lines(engine)
    header = next(stream)
    add_sample(engine, "landed while the export was read")  # between the first read and the last
    rest = list(stream)
    assert rest[-1]["t"] == "summary" and rest[-1]["fingerprint"] != header["fingerprint"]
    with pytest.raises(ValueError):
        freeze(engine, header["fingerprint"])
    assert not is_frozen(engine)


def test_a_write_between_batch_plan_and_header_cannot_pass_freeze(tmp_path, monkeypatch):
    from affiliate_report import legacy_migration

    _, engine = api(tmp_path)
    batch(engine, "1", [line("O1")])
    original = legacy_migration._batch_plan

    def plan_then_import(conn):
        plan = original(conn)
        batch(engine, "2", [line("O2")])
        return plan

    monkeypatch.setattr(legacy_migration, "_batch_plan", plan_then_import)
    lines = list(export_lines(engine))
    assert lines[0]["fingerprint"] != lines[-1]["fingerprint"]
    with pytest.raises(ValueError):
        freeze(engine, lines[0]["fingerprint"])
    assert not is_frozen(engine)


def test_an_undisturbed_export_opens_and_closes_with_the_same_fingerprint(tmp_path):
    client, engine = legacy_api(tmp_path)
    batch(engine, "1", [line("O1")])
    lines = list(export_lines(engine))
    assert lines[0]["fingerprint"] == lines[-1]["fingerprint"]
    with engine.connect() as conn:
        assert fingerprint(conn) == lines[0]["fingerprint"]


def test_every_write_path_is_refused_once_frozen(tmp_path):
    client, engine = legacy_api(tmp_path)
    batch(engine, "1", [line("O1")])
    with engine.connect() as conn:
        freeze(engine, fingerprint(conn))
    with pytest.raises(LegacyFrozenError):
        batch(engine, "2", [line("O2")])  # what an import runs
    with pytest.raises(LegacyFrozenError):
        add_sample(engine)
    with engine.connect() as conn:
        assert conn.execute(select(func.count()).select_from(import_batches)).scalar_one() == 1
    init_db(engine)  # a schema upgrade after an app update still works


def test_a_write_that_began_before_the_freeze_is_rolled_back_at_commit(tmp_path):
    client, engine = legacy_api(tmp_path)
    with pytest.raises(LegacyFrozenError):
        with engine.begin() as conn:
            conn.execute(sample_tasks.insert().values(sync_id="late", account="CHIISTORE", product_name="late", deadline_at=datetime(2026, 1, 5), status="todo"))
            (tmp_path / FROZEN_NAME).write_text("{}")  # the freeze lands while this transaction waits for its commit
    with engine.connect() as conn:
        assert conn.execute(select(func.count()).select_from(sample_tasks)).scalar_one() == 0


def test_a_late_write_after_the_freeze_is_answered_with_423(tmp_path):
    client, engine = legacy_api(tmp_path)
    batch(engine, "1", [line("O1")])
    fingerprint_now = lines_of(client.get("/api/v1/legacy/export"))[0]["fingerprint"]
    assert client.post("/api/v1/legacy/freeze", json={"fingerprint": fingerprint_now}).status_code == 200
    header = lines_of(client.get("/api/v1/legacy/export"))[0]
    assert header["peers"]["pairingEnabled"] is False

    @client.app.get("/api/v1/zz-late-write")  # a GET that writes passes the method check; the engine still refuses it
    def late_write():
        add_sample(engine)

    assert client.get("/api/v1/zz-late-write").status_code == 423


def test_tombstones_of_samples_and_undone_batches_are_exported(tmp_path):
    client, engine = legacy_api(tmp_path)
    first = batch(engine, "1", [line("O1")])
    batch(engine, "2", [line("O2")])
    kept = add_sample(engine, "kept", sync_id="11111111-1111-4111-8111-111111111111")
    gone = add_sample(engine, "gone", sync_id="22222222-2222-4222-8222-222222222222")
    before = lines_of(client.get("/api/v1/legacy/export"))[0]["fingerprint"]
    assert delete_sample(engine, gone, allowed_accounts=["CHIISTORE"]) and kept
    undo_import(engine, first, f"HOAN TAC {first}")
    lines = lines_of(client.get("/api/v1/legacy/export"))
    tombstones = [item for item in lines if item["t"] == "tombstone"]
    assert lines[0]["counts"]["tombstones"] == len(tombstones) == 2
    assert {(item["kind"], item["id"]) for item in tombstones if item["kind"] == "sample"} == {("sample", "22222222-2222-4222-8222-222222222222")}
    assert sum(1 for item in tombstones if item["kind"] == "import_batch") == 1
    assert all(item["at"] > 0 for item in tombstones)
    assert lines[0]["fingerprint"] != before, "a deletion changes the fingerprint the freeze compares"


def test_a_sample_stamped_in_the_future_gets_a_fixed_stamp_not_now(tmp_path):
    client, engine = legacy_api(tmp_path)
    add_sample(engine, "ahead", created_at=datetime(2026, 2, 1), updated_at=datetime.now(UTC) + timedelta(days=400))
    stamps = {item["clientUpdatedAt"] for _ in range(2) for item in export_lines(engine) if item["t"] == "sample"}
    assert stamps == {int(datetime(2026, 2, 1).replace(tzinfo=UTC).timestamp() * 1000)}


def test_batch_order_follows_the_legacy_current_rows(tmp_path):
    client, engine = legacy_api(tmp_path)
    same_second = datetime(2026, 3, 1, 10, 0, 0)
    with engine.begin() as conn:
        for sync_id in ("b-first-by-id", "a-first-by-sync-id"):
            conn.execute(import_batches.insert().values(file_sha=sync_id, created_at=same_second, source_created_at=same_second, filename="x.xlsx", account="CHIISTORE", sync_id=sync_id))
    with engine.connect() as conn:
        by_id = [item["row"]["sync_id"] for item in _batch_plan(conn)]
    assert by_id == ["b-first-by-id", "a-first-by-sync-id"], "imports that only ever ran locally keep the order they ran in"
    with engine.begin() as conn:
        conn.execute(sync_history.insert().values(package_id=str(uuid4()), package_hash="h", direction="import", source_device_id="phone", summary_json={}, created_at=same_second))
    with engine.connect() as conn:
        plan = _batch_plan(conn)
    assert [item["row"]["sync_id"] for item in plan] == ["a-first-by-sync-id", "b-first-by-id"], "a sync rebuild orders ties by sync_id"
    assert len({item["order"] for item in plan}) == 2


def test_parser_drift_is_not_also_reported_as_an_undo_difference(tmp_path):
    client, engine = legacy_api(tmp_path)
    batch(engine, "1", [line("O1"), line("O2")])
    second = batch(engine, "2", [line("O3")])
    undo_import(engine, second, f"HOAN TAC {second}")  # a tombstone exists, so the undo comparison runs
    with engine.begin() as conn:  # a version stored by an older parser reads differently when normalized today
        conn.execute(order_line_versions.update().where(order_line_versions.c.business_key.like("%O1%")).values(normalized_hash="f" * 64))
    summary = lines_of(client.get("/api/v1/legacy/export"))[-1]
    assert summary["drift"]["versionsDiffer"] == 1
    assert summary["undoDelta"]["total"] == 0 and summary["undoDelta"]["unexplained"] == 0
