from __future__ import annotations

import hashlib
import os

import pytest
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.exc import OperationalError

import affiliate_report.imports as imports_module
from affiliate_report.accounts import create_account
from affiliate_report.db import get_engine, import_batches, import_rows, init_db, order_line_versions, raw_import_rows
from affiliate_report.imports import import_changes, undo_import
from affiliate_report.reports import analytics
from tests.test_api import api, normalized
from tests.test_api_auth import login, oidc_api

MONEY_KEYS = ("actual_commission", "actual_gmv", "gross_gmv", "initial_commission", "final_received")
STATUS_TEXT = {"pending": "Đang chờ", "ineligible": "Không đủ điều kiện", "settled": "Đã quyết toán"}


def line(order, status="settled", gmv="100.000", final="7.000", account="CHIISTORE"):
    return normalized(account, **{
        "ID đơn hàng": order,
        "Trạng thái quyết toán đơn hàng": STATUS_TEXT[status],
        "GMV": gmv,
        "Tổng số tiền nhận được cuối cùng": final,
    })


def batch(engine, name, rows, account="CHIISTORE", **extra):
    return import_rows(engine, filename=f"affiliate_orders_{name}.xlsx", file_bytes=name.encode(), account=account, rows=rows, **extra)["batch_id"]


def changes(client, batch_id):
    response = client.get(f"/api/v1/imports/{batch_id}/changes")
    assert response.status_code == 200, response.text
    return response.json()


def test_changes_split_new_lines_updated_money_and_status_transitions(tmp_path):
    client, engine = api(tmp_path)
    batch(engine, "1", [line("O1", "pending"), line("O2")])
    second = batch(engine, "2", [line("O1", "ineligible"), line("O2"), line("O3", gmv="50.000")])

    body = changes(client, second)

    assert body["batch_id"] == second
    assert body["account"] == "CHIISTORE"
    assert body["filename"] == "affiliate_orders_2.xlsx"
    assert body["created_at"].endswith("+00:00")
    assert body["inserted"] == {
        "lines": 1,
        "actual_commission": 20000,
        "actual_gmv": 50000,
        "gross_gmv": 50000,
        "initial_commission": 20000,
        "final_received": 7000,
    }
    assert body["updated"] == {
        "lines": 1,
        "delta": {"actual_commission": -20000, "actual_gmv": -100000, "gross_gmv": 0, "initial_commission": 0, "final_received": 0},
    }
    assert body["status_transitions"] == [{"from": "pending", "to": "ineligible", "lines": 1}]
    assert body["unchanged_lines"] == 1
    assert body["still_current_lines"] == 2
    assert body["superseded_lines"] == 0
    assert body["lines_with_undone_predecessor"] == 0


def test_changes_of_the_latest_import_add_up_to_the_kpi_difference(tmp_path):
    client, engine = api(tmp_path)
    batch(engine, "1", [line("O1", "pending"), line("O2", final="/"), line("O3", "ineligible"), line("O4")])
    before = analytics(engine)["summary"]
    latest = batch(engine, "2", [
        line("O1", "ineligible"),
        line("O2", final="9.000"),
        line("O3", "settled", gmv="80.000"),
        line("O4"),
        line("O5", "pending", gmv="40.000"),
    ])
    after = analytics(engine)["summary"]

    body = changes(client, latest)

    assert body["inserted"]["lines"] == 1
    assert body["updated"]["lines"] == 3
    for key in MONEY_KEYS:
        assert after[key] - before[key] == body["inserted"][key] + body["updated"]["delta"][key], key
    assert sorted((item["from"], item["to"], item["lines"]) for item in body["status_transitions"]) == [
        ("ineligible", "settled", 1),
        ("pending", "ineligible", 1),
    ]


def test_undone_middle_import_compares_against_the_version_still_on_record(tmp_path):
    client, engine = api(tmp_path)
    batch(engine, "1", [line("O1", "pending")])
    middle = batch(engine, "2", [line("O1", "ineligible")])
    last = batch(engine, "3", [line("O1", "settled")])
    undo_import(engine, middle, f"HOAN TAC {middle}")

    body = changes(client, last)

    assert body["inserted"]["lines"] == 0
    assert body["updated"]["lines"] == 1
    assert body["status_transitions"] == [{"from": "pending", "to": "settled", "lines": 1}]
    assert body["updated"]["delta"] == dict.fromkeys(MONEY_KEYS, 0)
    assert body["lines_with_undone_predecessor"] == 1


def test_two_undone_versions_in_a_row_skip_back_to_the_oldest_on_record(tmp_path):
    client, engine = api(tmp_path)
    batch(engine, "1", [line("O1", "pending")])
    second = batch(engine, "2", [line("O1", "ineligible")])
    third = batch(engine, "3", [line("O1", "settled", gmv="90.000")])
    last = batch(engine, "4", [line("O1", "settled", gmv="80.000")])
    undo_import(engine, second, f"HOAN TAC {second}")
    undo_import(engine, third, f"HOAN TAC {third}")

    body = changes(client, last)

    assert body["updated"]["lines"] == 1
    assert body["status_transitions"] == [{"from": "pending", "to": "settled", "lines": 1}]
    assert body["updated"]["delta"]["gross_gmv"] == -20000
    assert body["lines_with_undone_predecessor"] == 1


def test_undone_older_import_turns_the_line_into_an_insert(tmp_path):
    client, engine = api(tmp_path)
    first = batch(engine, "1", [line("O1", "pending")])
    second = batch(engine, "2", [line("O1", "settled")])
    undo_import(engine, first, f"HOAN TAC {first}")

    body = changes(client, second)

    assert body["inserted"]["lines"] == 1
    assert body["inserted"]["actual_commission"] == 20000
    assert body["updated"]["lines"] == 0
    assert body["status_transitions"] == []
    assert body["lines_with_undone_predecessor"] == 1
    assert body["still_current_lines"] == 1


def test_changes_report_superseded_lines_and_an_import_without_changes(tmp_path):
    client, engine = api(tmp_path)
    first = batch(engine, "1", [line("O1", "pending"), line("O2")])
    batch(engine, "2", [line("O1", "settled"), line("O2")])
    same = batch(engine, "3", [line("O1", "settled"), line("O2")])

    older = changes(client, first)
    unchanged = changes(client, same)

    assert older["inserted"]["lines"] == 2
    assert older["still_current_lines"] == 1
    assert older["superseded_lines"] == 1
    assert unchanged["inserted"] == {"lines": 0, **dict.fromkeys(MONEY_KEYS, 0)}
    assert unchanged["updated"] == {"lines": 0, "delta": dict.fromkeys(MONEY_KEYS, 0)}
    assert unchanged["unchanged_lines"] == 2
    assert unchanged["still_current_lines"] == 0


def test_batch_id_index_serves_the_changes_without_changing_them(tmp_path):
    client, engine = api(tmp_path)
    first = batch(engine, "1", [line("O1", "pending"), line("O2"), line("O3", "pending", gmv="80.000")])
    middle = batch(engine, "2", [line("O1", "ineligible"), line("O2", final="9.000"), line("O4")])
    last = batch(engine, "3", [line("O1", "settled"), line("O3", "settled"), line("O5", "pending", gmv="40.000")])
    undo_import(engine, middle, f"HOAN TAC {middle}")
    with engine.connect() as conn:
        plan = " ".join(row[3] for row in conn.execute(
            text("EXPLAIN QUERY PLAN SELECT business_key FROM order_line_versions WHERE batch_id = :id"), {"id": last}
        ))
    assert "ix_order_line_versions_batch_id" in plan

    def bodies():
        responses = [
            client.get(f"/api/v1/imports/{batch_id}/{route}")
            for batch_id in (first, last)
            for route in ("changes", "undo-preview")
        ]
        assert [response.status_code for response in responses] == [200] * 4
        return [response.content for response in responses]

    indexed = bodies()
    with engine.begin() as conn:
        conn.execute(text("DROP INDEX ix_order_line_versions_batch_id"))

    assert bodies() == indexed


def _state(engine):
    with engine.connect() as conn:
        counts = tuple(
            conn.execute(select(func.count()).select_from(table)).scalar_one()
            for table in (import_batches, order_line_versions, raw_import_rows)
        )
        rows = conn.execute(select(order_line_versions).order_by(order_line_versions.c.id)).all()
    return counts, hashlib.sha256(repr(rows).encode()).hexdigest()


def test_reading_changes_writes_nothing(tmp_path):
    client, engine = api(tmp_path)
    batch(engine, "1", [line("O1", "pending")])
    second = batch(engine, "2", [line("O1", "settled"), line("O2")])
    before = _state(engine)

    changes(client, second)

    assert _state(engine) == before


def test_changes_are_account_scoped_for_every_role_and_hide_auth_details(tmp_path):
    client, engine, auth = oidc_api(tmp_path)
    mine = batch(engine, "a", [line("O1")], auth_subject="subject-secret", auth_method="oidc")
    other = batch(engine, "b", [line("O1", account="EMLINHNOIY")], account="EMLINHNOIY")
    undone = batch(engine, "c", [line("O9")])
    undo_import(engine, undone, f"HOAN TAC {undone}")

    assert client.get(f"/api/v1/imports/{mine}/changes").status_code == 401

    viewer, _ = login(client, auth, "viewer@example.test", "viewer")
    auth.update_user(viewer.user_id or 0, accounts=["CHIISTORE"])
    allowed = client.get(f"/api/v1/imports/{mine}/changes")

    assert viewer.role == "viewer"
    assert allowed.status_code == 200
    assert allowed.json()["inserted"]["lines"] == 1
    assert "auth_subject" not in allowed.json()
    assert "subject-secret" not in allowed.text
    denied = client.get(f"/api/v1/imports/{other}/changes")
    assert denied.status_code == 403
    # The refusal carries none of the other account's batch data.
    assert denied.json() == {"detail": "Account access denied"}
    # A missing or undone batch answers 404 before the account check (owner decision Q4).
    assert client.get(f"/api/v1/imports/{undone}/changes").status_code == 404
    assert client.get("/api/v1/imports/999999/changes").status_code == 404


@pytest.fixture(params=["sqlite", "postgresql"])
def backend_engine(request, tmp_path):
    if request.param == "sqlite":
        yield api(tmp_path)[1]
        return
    url = os.getenv("POSTGRES_TEST_URL")
    if not url:
        pytest.skip("POSTGRES_TEST_URL not set")
    e = get_engine(url)
    with e.begin() as conn:
        conn.execute(text("drop schema public cascade; create schema public"))
    init_db(e)
    for code in ("CHIISTORE", "EMLINHNOIY"):
        create_account(e, code, display_name=code)
    try:
        yield e
    finally:
        # Leave the shared database empty for later PostgreSQL tests (e.g. the migration target check).
        with e.begin() as conn:
            conn.execute(text("drop schema public cascade; create schema public"))
        e.dispose()


def test_changes_read_one_snapshot_when_an_undone_id_is_reused_mid_read(backend_engine, monkeypatch):
    # Undo plus a new import for another account between the batch read and the version reads
    # (SQLite even reuses the id); the answer must still describe only the batch it started with.
    engine = backend_engine
    target = batch(engine, "a", [line("O1")])
    # A short lock wait on SQLite; PostgreSQL readers never block this writer.
    writer = create_engine(engine.url, connect_args={"timeout": 0.2}) if engine.dialect.name == "sqlite" else engine
    read_sql = imports_module.pd.read_sql
    swaps = []

    def read_sql_after_swap(*args, **kwargs):
        if not swaps:
            try:
                undo_import(writer, target, f"HOAN TAC {target}")
                swaps.append(batch(writer, "b", [line("O7", gmv="555.000", account="EMLINHNOIY")], account="EMLINHNOIY"))
            except OperationalError:
                swaps.append(None)  # the reader's snapshot held the writer off
        return read_sql(*args, **kwargs)

    monkeypatch.setattr(imports_module.pd, "read_sql", read_sql_after_swap)
    body = import_changes(engine, target)

    assert body["account"] == "CHIISTORE"
    assert body["inserted"] == {"lines": 1, "actual_commission": 20000, "actual_gmv": 100000, "gross_gmv": 100000, "initial_commission": 20000, "final_received": 7000}


def test_changes_recheck_the_account_of_the_computed_batch(tmp_path, monkeypatch):
    # Undo then a new import can reuse the id between the account check and the read (SQLite).
    client, engine, auth = oidc_api(tmp_path)
    mine = batch(engine, "a", [line("O1")])
    viewer, _ = login(client, auth, "viewer@example.test", "viewer")
    auth.update_user(viewer.user_id or 0, accounts=["CHIISTORE"])
    monkeypatch.setattr(
        "affiliate_report.api.import_changes",
        lambda _engine, batch_id: {"batch_id": batch_id, "account": "EMLINHNOIY", "inserted": {"lines": 7, "actual_commission": 123456}},
    )

    denied = client.get(f"/api/v1/imports/{mine}/changes")
    assert denied.status_code == 403
    assert denied.json() == {"detail": "Account access denied"}


def test_a_reused_batch_id_answers_for_the_import_that_holds_it_now(tmp_path):
    # SQLite gives an undone newest batch's id to the next import. For a user of the old account the
    # id now belongs to another account: every batch route refuses with no data (404 before 403, Q4).
    client, engine, auth = oidc_api(tmp_path)
    old = batch(engine, "a", [line("O1")])
    undo_import(engine, old, f"HOAN TAC {old}")
    reused = batch(engine, "b", [line("O7", gmv="555.000", account="EMLINHNOIY")], account="EMLINHNOIY")
    assert reused == old
    operator, tokens = login(client, auth, "viewer@example.test", "operator")
    auth.update_user(operator.user_id or 0, role="operator", accounts=["CHIISTORE"])

    refused = [
        client.get(f"/api/v1/imports/{old}/changes"),
        client.get(f"/api/v1/imports/{old}/undo-preview"),
        client.request("DELETE", f"/api/v1/imports/{old}", json={"confirmation": f"HOAN TAC {old}"}, headers={"X-CSRF-Token": tokens.csrf_token}),
    ]

    assert [response.status_code for response in refused] == [403, 403, 403]
    assert [response.json() for response in refused] == [{"detail": "Account access denied"}] * 3
    auth.update_user(operator.user_id or 0, accounts=["CHIISTORE", "EMLINHNOIY"])
    body = changes(client, old)
    assert (body["account"], body["filename"], body["inserted"]["lines"]) == ("EMLINHNOIY", "affiliate_orders_b.xlsx", 1)


def test_undo_leaves_alone_an_import_that_took_the_checked_id(tmp_path, monkeypatch):
    # Undo plus a new import for another account can reuse the id between the route's account check
    # and the undo itself (SQLite); the undo must then refuse instead of removing that import.
    client, engine, auth = oidc_api(tmp_path)
    mine = batch(engine, "a", [line("O1")])
    operator, tokens = login(client, auth, "viewer@example.test", "operator")
    auth.update_user(operator.user_id or 0, role="operator", accounts=["CHIISTORE"])
    swapped = []

    def check_then_swap(engine_, batch_id):
        preview = imports_module.undo_preview(engine_, batch_id)
        if not swapped:
            undo_import(engine_, batch_id, f"HOAN TAC {batch_id}")
            swapped.append(batch(engine_, "b", [line("O7", account="EMLINHNOIY")], account="EMLINHNOIY"))
        return preview

    monkeypatch.setattr("affiliate_report.api.undo_preview", check_then_swap)
    response = client.request("DELETE", f"/api/v1/imports/{mine}", json={"confirmation": f"HOAN TAC {mine}"}, headers={"X-CSRF-Token": tokens.csrf_token})

    assert swapped == [mine]
    assert response.status_code == 404
    assert "EMLINHNOIY" not in response.text
    assert "affiliate_orders_b" not in response.text
    with engine.connect() as conn:
        assert conn.execute(select(import_batches.c.account).where(import_batches.c.id == mine)).scalar_one() == "EMLINHNOIY"


def test_undo_preview_refuses_when_the_id_moves_to_another_import_mid_read(tmp_path, monkeypatch):
    # The preview reads the batch row and its counts in separate statements; an undo plus a new import
    # for another account in between (SQLite reuses the id) must not show that import's counts.
    client, engine, auth = oidc_api(tmp_path)
    mine = batch(engine, "a", [line("O1")])
    operator, _ = login(client, auth, "viewer@example.test", "operator")
    auth.update_user(operator.user_id or 0, role="operator", accounts=["CHIISTORE"])
    batch_keys = imports_module._batch_keys
    swapped = []

    def keys_then_swap(conn, batch_id):
        keys = batch_keys(conn, batch_id)
        if not swapped:
            swapped.append(None)  # the undo below reads the keys too
            undo_import(engine, batch_id, f"HOAN TAC {batch_id}")
            swapped[0] = batch(engine, "b", [line("O7", account="EMLINHNOIY"), line("O8", account="EMLINHNOIY")], account="EMLINHNOIY")
        return keys

    monkeypatch.setattr(imports_module, "_batch_keys", keys_then_swap)
    response = client.get(f"/api/v1/imports/{mine}/undo-preview")

    assert swapped == [mine]
    assert response.status_code == 404
    assert response.json() == {"detail": "Không tìm thấy lần nhập."}
