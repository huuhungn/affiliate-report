from __future__ import annotations

import sqlite3
from pathlib import Path

from affiliate_report.reset_data import backup_sqlite_before_change
from tests.test_api import api
from tests.test_api_auth import login, oidc_api

DEADLINE = "2026-12-20T23:59:00+07:00"


def _add(client, names, account="CHIISTORE", deadline=DEADLINE, **extra):
    return client.post("/api/v1/samples", json={"account": account, "product_names": names, "deadline_at": deadline, **extra})


def test_pasted_names_become_one_sample_each_with_a_utc_deadline(tmp_path):
    client, _ = api(tmp_path)
    created = _add(client, ["Son kem lì", "  ", "Serum   vitamin C"], note=" quay ngoài trời ")
    assert created.status_code == 201
    items = created.json()["items"]
    assert [item["product_name"] for item in items] == ["Son kem lì", "Serum vitamin C"]
    assert {item["deadline_at"] for item in items} == {"2026-12-20T16:59:00Z"}
    assert {item["status"] for item in items} == {"todo"}
    assert items[0]["note"] == "quay ngoài trời"

    _add(client, ["Kem chống nắng"], account="thaobra", deadline="2026-12-18T09:30:00Z")
    listed = client.get("/api/v1/samples").json()
    assert [item["product_name"] for item in listed["items"]] == ["Kem chống nắng", "Son kem lì", "Serum vitamin C"]
    assert listed["items"][0]["account"] == "THAOBRA"
    assert client.get("/api/v1/samples", params={"account": "THAOBRA"}).json()["count"] == 1


def test_create_rejects_blank_names_naive_deadlines_too_many_and_unknown_accounts(tmp_path):
    client, _ = api(tmp_path)
    assert _add(client, ["  "]).status_code == 422
    assert _add(client, ["A"], deadline="2026-12-20T23:59:00").status_code == 422
    assert _add(client, ["A" * 201]).status_code == 422
    assert _add(client, [f"P{i}" for i in range(101)]).status_code == 422
    assert _add(client, ["A"], account="NOPE").status_code == 403
    assert _add(client, ["A"], account="ALL").status_code == 403
    assert client.get("/api/v1/samples").json()["count"] == 0


def test_status_posting_stamps_and_clears_posted_at_and_patch_edits_fields(tmp_path):
    client, _ = api(tmp_path)
    sample = _add(client, ["Son"]).json()["items"][0]
    path = f"/api/v1/samples/{sample['id']}"

    assert client.patch(path, json={"status": "filmed"}).status_code == 422
    posted = client.patch(path, json={"status": "posted", "video_url": "https://vt.tiktok.com/abc/"}).json()
    assert posted["posted_at"].endswith("Z")
    assert posted["video_url"] == "https://vt.tiktok.com/abc/"
    again = client.patch(path, json={"status": "posted"}).json()
    assert again["posted_at"] == posted["posted_at"]
    assert client.patch(path, json={"status": "todo"}).json()["posted_at"] is None

    extended = client.patch(path, json={"deadline_at": "2026-12-27T23:59:00+07:00", "extended": True}).json()
    assert extended["deadline_at"] == "2026-12-27T16:59:00Z" and extended["extended"] is True
    renamed = client.patch(path, json={"product_name": "Son tint", "account": "thaobra", "note": "x", "video_url": ""}).json()
    assert (renamed["product_name"], renamed["account"], renamed["note"], renamed["video_url"]) == ("Son tint", "THAOBRA", "x", None)
    assert client.patch(path, json={"note": ""}).json()["note"] is None


def test_patch_and_delete_refuse_bad_values_and_missing_rows(tmp_path):
    client, _ = api(tmp_path)
    sample = _add(client, ["Son"]).json()["items"][0]
    path = f"/api/v1/samples/{sample['id']}"
    assert client.patch(path, json={"video_url": "javascript:alert(1)"}).status_code == 422
    assert client.patch(path, json={"status": "done"}).status_code == 422
    assert client.patch(path, json={"product_name": "   "}).status_code == 422
    assert client.patch(path, json={"account": "NOPE"}).status_code == 403
    assert client.patch("/api/v1/samples/999", json={"status": "posted"}).status_code == 404
    assert client.delete(path).json() == {"deleted": True}
    assert client.delete(path).status_code == 404


def test_samples_are_account_scoped_and_viewers_cannot_change_them(tmp_path):
    client, engine, auth = oidc_api(tmp_path)
    owner, owner_tokens = login(client, auth, "owner@example.test", "owner")
    headers = {"X-CSRF-Token": owner_tokens.csrf_token}
    mine = client.post("/api/v1/samples", json={"account": "CHIISTORE", "product_names": ["A"], "deadline_at": DEADLINE}, headers=headers).json()["items"][0]
    other = client.post("/api/v1/samples", json={"account": "EMLINHNOIY", "product_names": ["B"], "deadline_at": DEADLINE}, headers=headers).json()["items"][0]

    viewer, tokens = login(client, auth, "viewer@example.test", "viewer")
    auth.update_user(viewer.user_id or 0, accounts=["CHIISTORE"])
    headers = {"X-CSRF-Token": tokens.csrf_token}
    assert [item["id"] for item in client.get("/api/v1/samples").json()["items"]] == [mine["id"]]
    assert client.get("/api/v1/samples", params={"account": "EMLINHNOIY"}).status_code == 403
    assert client.patch(f"/api/v1/samples/{mine['id']}", json={"status": "posted"}, headers=headers).status_code == 403

    auth.update_user(viewer.user_id or 0, role="operator", accounts=["CHIISTORE"])
    assert client.patch(f"/api/v1/samples/{mine['id']}", json={"status": "posted"}).status_code == 403  # no CSRF token
    assert client.patch(f"/api/v1/samples/{mine['id']}", json={"status": "posted"}, headers=headers).status_code == 200
    assert client.patch(f"/api/v1/samples/{other['id']}", json={"status": "posted"}, headers=headers).status_code == 404
    assert client.patch(f"/api/v1/samples/{mine['id']}", json={"account": "EMLINHNOIY"}, headers=headers).status_code == 403
    assert client.delete(f"/api/v1/samples/{other['id']}", headers=headers).status_code == 404
    created = client.post("/api/v1/samples", json={"account": "EMLINHNOIY", "product_names": ["C"], "deadline_at": DEADLINE}, headers=headers)
    assert created.status_code == 403


def test_hard_deleting_an_account_counts_and_removes_its_samples(tmp_path):
    client, _ = api(tmp_path)
    client.post("/api/v1/accounts", json={"code": "NEW_ACC", "display_name": "New"})
    _add(client, ["A", "B"], account="NEW_ACC")
    _add(client, ["C"])
    assert client.get("/api/v1/accounts/NEW_ACC/delete-preview").json()["dependency_counts"]["sample_tasks"] == 2
    assert client.request("DELETE", "/api/v1/accounts/NEW_ACC", json={"confirmation": "XOA NEW_ACC"}).status_code == 200
    assert [item["product_name"] for item in client.get("/api/v1/samples").json()["items"]] == ["C"]


def test_restoring_a_backup_from_before_samples_keeps_the_current_samples(tmp_path):
    client, engine = api(tmp_path)
    _add(client, ["Giữ lại"])
    backup = Path(backup_sqlite_before_change(engine, "test") or "")
    with sqlite3.connect(backup) as conn:
        conn.execute("DROP TABLE sample_tasks")  # what a backup made by v2.6.6 or older looks like
    name = backup.name

    preview = client.get(f"/api/v1/admin/backups/{name}/preview")
    assert preview.status_code == 200
    assert "sample_tasks" not in preview.json()["counts"]["business"]
    restored = client.post("/api/v1/admin/backups/restore", json={"backup_id": name, "confirmation": "KHOI PHUC DU LIEU"})
    assert restored.status_code == 200, restored.text
    assert [item["product_name"] for item in client.get("/api/v1/samples").json()["items"]] == ["Giữ lại"]


def test_restoring_a_backup_with_samples_brings_back_its_samples(tmp_path):
    client, engine = api(tmp_path)
    _add(client, ["Trong backup"])
    backup = Path(backup_sqlite_before_change(engine, "test") or "")
    _add(client, ["Thêm sau"])
    preview = client.get(f"/api/v1/admin/backups/{backup.name}/preview").json()
    assert preview["counts"]["business"]["sample_tasks"] == 1
    restored = client.post("/api/v1/admin/backups/restore", json={"backup_id": backup.name, "confirmation": "KHOI PHUC DU LIEU"})
    assert restored.status_code == 200, restored.text
    assert [item["product_name"] for item in client.get("/api/v1/samples").json()["items"]] == ["Trong backup"]


def test_restoring_a_backup_older_than_the_sync_tables_keeps_samples_of_accounts_it_still_has(tmp_path):
    client, engine = api(tmp_path)
    backup = Path(backup_sqlite_before_change(engine, "test") or "")
    with sqlite3.connect(backup) as conn:  # a v2.0-era file: restore migrates a temp copy first
        conn.execute("DROP TABLE sample_tasks")
        conn.execute("DROP TABLE sync_history")
        conn.execute("DELETE FROM schema_migrations WHERE version >= 9")
    _add(client, ["Giữ lại"])
    client.post("/api/v1/accounts", json={"code": "LATER_ACC", "display_name": "Later"})
    _add(client, ["Tài khoản mới"], account="LATER_ACC")

    preview = client.get(f"/api/v1/admin/backups/{backup.name}/preview")
    assert preview.status_code == 200, preview.text
    assert "sample_tasks" not in preview.json()["counts"]["business"]
    restored = client.post("/api/v1/admin/backups/restore", json={"backup_id": backup.name, "confirmation": "KHOI PHUC DU LIEU"})
    assert restored.status_code == 200, restored.text
    assert [item["product_name"] for item in client.get("/api/v1/samples").json()["items"]] == ["Giữ lại"]


def test_a_deleted_sample_id_is_never_given_to_a_new_sample(tmp_path):
    client, _ = api(tmp_path)
    old_id = _add(client, ["Cũ"]).json()["items"][0]["id"]
    assert client.delete(f"/api/v1/samples/{old_id}").status_code == 200
    new_id = _add(client, ["Mới"]).json()["items"][0]["id"]
    assert new_id != old_id
    assert client.patch(f"/api/v1/samples/{old_id}", json={"status": "posted"}).status_code == 404


def test_posting_records_the_given_time_and_rejects_future_or_unposted_times(tmp_path):
    client, _ = api(tmp_path)
    sample = _add(client, ["Son"]).json()["items"][0]
    path = f"/api/v1/samples/{sample['id']}"

    assert client.patch(path, json={"posted_at": "2026-12-09T20:15:00+07:00"}).status_code == 422
    posted = client.patch(path, json={"status": "posted", "posted_at": "2026-12-09T20:15:00+07:00"}).json()
    assert posted["status"] == "posted" and posted["posted_at"] == "2026-12-09T13:15:00Z"
    corrected = client.patch(path, json={"posted_at": "2026-12-11T08:00:00Z"}).json()
    assert corrected["posted_at"] == "2026-12-11T08:00:00Z"
    assert client.patch(path, json={"posted_at": "2026-12-11T08:00:00"}).status_code == 422
    assert client.patch(path, json={"posted_at": "2999-01-01T00:00:00Z"}).status_code == 422


def test_a_sample_marked_filmed_before_v2_8_reads_as_not_posted(tmp_path):
    client, engine = api(tmp_path)
    sample = _add(client, ["Son"]).json()["items"][0]
    with engine.begin() as conn:
        conn.exec_driver_sql("UPDATE sample_tasks SET status = 'filmed'")
    assert client.get("/api/v1/samples").json()["items"][0]["status"] == "todo"
    posted = client.patch(f"/api/v1/samples/{sample['id']}", json={"status": "posted"}).json()
    assert posted["status"] == "posted" and posted["posted_at"].endswith("Z")


def test_an_out_of_range_time_is_refused_not_a_server_error(tmp_path):
    client, _ = api(tmp_path)
    sample = _add(client, ["Son"]).json()["items"][0]
    response = client.patch(f"/api/v1/samples/{sample['id']}", json={"status": "posted", "posted_at": "0001-01-01T00:00:00+07:00"})
    assert response.status_code == 422
    assert _add(client, ["A"], deadline="0001-01-01T00:00:00+07:00").status_code == 422
