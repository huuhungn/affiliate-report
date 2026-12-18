"""One-way migration of the legacy SQLite data into the signed-in user's Firestore.

docs/FIRESTORE-ARCHITECTURE.md ("Migration of existing SQLite data") is the design. This module is the Python side:

- `backup_before_migration`: a verified copy of the database that no later backup ever prunes.
- `export_lines`: the whole migration payload as NDJSON lines. Every accepted raw row of every batch is normalized
  again by today's parser (`renormalize_raw`), so the cloud receives what a rebuild of this database would produce
  today, and the parser-drift count says how far that is from what is stored.
- `replay_oracle`: replays a set of cloud batches into a temporary SQLite database with "remaining files" semantics
  (each batch imported oldest first, the way `db.import_rows` would) so the TypeScript engine can be compared to it.
- `freeze` / `is_frozen`: after a verified migration the file stays on disk but refuses writes (`db.py` enforces it in the
  engine; `freeze` takes the write lock so a write can not slip in between the check and the marker).

Everything here goes away at the legacy cutoff (2027-06-30), together with the endpoints that call it.
"""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import tempfile
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any, Iterator

from sqlalchemy import exists, func, select
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import OperationalError

from .db import (
    FROZEN_NAME,
    accounts,
    device_identity,
    get_engine,
    import_batch_sync_id,
    import_batches,
    init_db,
    monthly_targets,
    order_line_versions,
    raw_import_rows,
    sample_tasks,
    saved_report_views,
    sync_history,
    sync_tombstones,
    user_ui_preferences,
)
from .backups import _check_backup, sqlite_file_path
from .parser import DATE_FIELDS, normalize_row
from .version import APP_VERSION

PAYLOAD_SCHEMA = 1
LOCAL_PRINCIPAL = "local:local-owner"
# Label the phone pairing of v3.0 and older (removed in v3.1) gave a batch a paired phone uploaded.
PAIRED_PHONE_LABEL = "Điện thoại đã ghép cặp"
RECENT_DAYS = 90
MAX_DELTA_ITEMS = 500
MAX_ORACLE_BYTES = 64 * 1024 * 1024
# A sample edited more than this ahead of the local clock gets a fixed stamp (the Firestore rules refuse it).
SAMPLE_CLOCK_SLACK = timedelta(days=1)

ORDER_COLUMNS = (
    "business_key", "h", "order_id", "sku_id", "product_id", "product_name", "shop_id", "shop_name", "content_type",
    "content_id", "order_type", "commission_type", "currency", "status", "order_date", "settlement_date", "gmv",
    "units_sold", "units_refunded", "estimated_commission", "final_received",
)


def _iso(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        text = value.isoformat()
        return text.replace("+00:00", "Z")
    return value


def _parse_datetime(value: Any) -> datetime | None:
    if not value:
        return None
    if isinstance(value, datetime):
        parsed = value
    else:
        try:
            parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        except ValueError as exc:
            raise ValueError("Dữ liệu trên máy chứa timestamp không hợp lệ.") from exc
    try:
        return parsed.replace(tzinfo=UTC) if parsed.tzinfo is None else parsed.astimezone(UTC)
    except OverflowError as exc:
        raise ValueError("Dữ liệu trên máy chứa timestamp không hợp lệ.") from exc


def exported_sample(row: Any) -> dict[str, Any]:
    """A `sample_tasks` row as the cloud migration carries it."""
    return {
        "sync_id": row["sync_id"],
        "account": row["account"],
        "product_name": row["product_name"],
        "deadline_at": _iso(_parse_datetime(row["deadline_at"])),
        # "filmed" was dropped in v2.8: it reads as not posted.
        "status": "posted" if row["status"] == "posted" else "todo",
        "extended": bool(row["extended"]),
        "video_url": row["video_url"],
        "note": row["note"],
        "posted_at": _iso(_parse_datetime(row["posted_at"])) if row["status"] == "posted" else None,
        "created_at": _iso(_parse_datetime(row["created_at"])),
        "updated_at": _iso(_parse_datetime(row["updated_at"])),
    }


def renormalize_raw(raw_json: Any, account: str) -> dict[str, Any]:
    """The row a stored raw row normalizes to today."""
    raw_json = dict(raw_json)
    # Older internal callers and tests sometimes passed an already normalized row instead of `_raw`; SQLAlchemy stored
    # its datetimes as ISO text. Turn them back into datetimes so the parser yields the hash of the original import.
    for field in DATE_FIELDS:
        value = raw_json.get(field)
        if isinstance(value, str) and "-" in value:
            try:
                raw_json[field] = datetime.fromisoformat(value)
            except ValueError:
                pass
    return normalize_row(raw_json, account)


def _ms(value: Any) -> int | None:
    parsed = _parse_datetime(value)
    return None if parsed is None else int(parsed.timestamp() * 1000)


def _text(value: Any) -> Any:
    return str(value) if isinstance(value, datetime) else value


def order_row(normalized: dict[str, Any]) -> dict[str, Any]:
    """The columns the cloud chunks and the reports use (web/src/lib/engine/fold.ts `toOrderRow`)."""
    return {
        "business_key": normalized["business_key"],
        "h": normalized["normalized_hash"],
        "order_id": normalized.get("ID đơn hàng"),
        "sku_id": normalized.get("ID SKU"),
        "product_id": normalized.get("product_id"),
        "product_name": normalized.get("Tên sản phẩm"),
        "shop_id": normalized.get("shop_id"),
        "shop_name": normalized.get("shop_name"),
        "content_type": normalized.get("content_type"),
        "content_id": normalized.get("content_id"),
        "order_type": normalized.get("order_type"),
        "commission_type": normalized.get("commission_type"),
        "currency": normalized.get("currency"),
        "status": normalized.get("status") or "unknown",
        "order_date": _text(normalized.get("Ngày đặt hàng")),
        "settlement_date": _text(normalized.get("Ngày quyết toán hoa hồng")),
        "gmv": normalized.get("gmv") or 0,
        "units_sold": normalized.get("units_sold") or 0,
        "units_refunded": normalized.get("units_refunded") or 0,
        "estimated_commission": normalized.get("estimated_commission") or 0,
        "final_received": normalized.get("final_received"),
    }


# ---- state, backup and freeze ---------------------------------------------------------------------


def _data_dir(engine: Engine) -> Path:
    return sqlite_file_path(engine).parent


def is_frozen(engine: Engine) -> bool:
    try:
        return (_data_dir(engine) / FROZEN_NAME).exists()
    except ValueError:
        return False


def has_legacy_data(engine: Engine) -> bool:
    """Whether this SQLite file holds anything worth migrating (an empty fresh database offers no migration)."""
    try:
        sqlite_file_path(engine)
    except ValueError:
        return False
    with engine.connect() as conn:
        return any(conn.execute(select(exists().select_from(table))).scalar() for table in (import_batches, sample_tasks, monthly_targets, accounts))


def backup_before_migration(engine: Engine) -> dict[str, Any]:
    """A checked copy of the database next to it, in a folder `backups.py` never prunes. The original is only read."""
    db_path = sqlite_file_path(engine)
    folder = db_path.parent / "pre-migration"
    folder.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
    target = folder / f"{db_path.stem}-pre-migration-{stamp}{db_path.suffix or '.db'}"
    source = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    try:
        copy = sqlite3.connect(str(target))
        try:
            source.backup(copy)
        finally:
            copy.close()
    finally:
        source.close()
    _check_backup(target)
    return {"path": str(target), "bytes": target.stat().st_size}


def fingerprint(conn: Connection) -> str:
    """Hash of everything the migration carries except the raw rows (a batch is identified by its sha), read on the
    caller's connection so it belongs to the same moment as the reads around it."""
    digest = hashlib.sha256()
    for table, order in (
        (accounts, accounts.c.code),
        (monthly_targets, monthly_targets.c.id),
        (import_batches, import_batches.c.id),
        (sample_tasks, sample_tasks.c.id),
        (user_ui_preferences, user_ui_preferences.c.principal_key),
        (saved_report_views, saved_report_views.c.id),
        (sync_tombstones, sync_tombstones.c.id),
    ):
        digest.update(table.name.encode())
        for row in conn.execute(select(table).order_by(order)).mappings():
            digest.update(json.dumps(dict(row), default=str, sort_keys=True, ensure_ascii=False).encode())
    return digest.hexdigest()


def freeze(engine: Engine, expected_fingerprint: str) -> dict[str, Any]:
    """Marks the database read-only for good. Refused when it changed since the export the caller verified.

    The check and the marker happen under SQLite's write lock (`BEGIN IMMEDIATE`): a writer is either finished before the
    fingerprint is read, or waits and is refused by the engine once the marker exists."""
    marker = _data_dir(engine) / FROZEN_NAME
    with engine.connect() as conn:
        try:
            conn.exec_driver_sql("BEGIN IMMEDIATE")
        except OperationalError as exc:
            raise ValueError("Dữ liệu trên máy đang được ghi. Hãy thử lại sau vài giây.") from exc
        try:
            if fingerprint(conn) != expected_fingerprint:
                raise ValueError("Dữ liệu trên máy đã thay đổi trong lúc chuyển lên đám mây. Hãy chạy lại bước chuyển dữ liệu.")
            if not marker.exists():
                scratch = marker.with_suffix(".tmp")
                scratch.write_text(json.dumps({"frozenAt": datetime.now(UTC).isoformat(), "appVersion": APP_VERSION, "fingerprint": expected_fingerprint}), encoding="utf-8")
                os.replace(scratch, marker)
        finally:
            conn.rollback()
    return {"frozen": True}


# ---- export ---------------------------------------------------------------------------------------


def _peer_evidence(conn, own_device: str | None) -> dict[str, Any]:
    cutoff = datetime.now(UTC) - timedelta(days=RECENT_DAYS)

    def recent(value: Any) -> bool:
        parsed = _parse_datetime(value)
        return parsed is not None and parsed >= cutoff

    sync_rows = conn.execute(select(sync_history.c.created_at, sync_history.c.source_device_id, sync_history.c.direction)).mappings().all()
    paired = conn.execute(select(import_batches.c.created_at).where(import_batches.c.uploaded_by_label == PAIRED_PHONE_LABEL)).scalars().all()
    foreign = {row["source_device_id"] for row in sync_rows if row["direction"] == "import" and row["source_device_id"] != own_device}
    last = lambda values: max((p for p in map(_parse_datetime, values) if p is not None), default=None)  # noqa: E731
    last_sync = last(row["created_at"] for row in sync_rows)
    last_paired = last(paired)
    return {
        "syncPackages": len(sync_rows),
        "recentSyncPackages": sum(1 for row in sync_rows if recent(row["created_at"])),
        "lastSyncAt": last_sync.isoformat() if last_sync else None,
        "peerDevices": len(foreign),
        "pairedPhoneBatches": len(paired),
        "recentPairedBatches": sum(1 for value in paired if recent(value)),
        "lastPairedAt": last_paired.isoformat() if last_paired else None,
        # Phone pairing was removed in v3.1, so it can no longer be on; the field stays for the payload schema.
        "pairingEnabled": False,
    }


def _batch_plan(conn) -> list[dict[str, Any]]:
    """Every batch with its migration time: whole seconds from the legacy clock, plus the rank among batches of the
    same second so two imports of one second keep the order they had (the fold sorts by `order`).

    The order is the one that produced the legacy "current" rows: `source_created_at` (`created_at` without it) at full
    precision, as the removed `.affsync` import rebuilt it. Within one instant that rebuild broke ties by `sync_id`;
    a database that never received a sync package was only ever imported one batch after another, so there the row id
    (the order the imports ran in) is the tie-break."""
    rows = conn.execute(select(import_batches).order_by(import_batches.c.id)).mappings().all()
    rebuilt = bool(conn.execute(select(exists().where(sync_history.c.direction == "import"))).scalar())

    def moment(row) -> float:
        parsed = _parse_datetime(row["source_created_at"] or row["created_at"])
        return parsed.timestamp() if parsed else 0.0

    stamped = sorted(((moment(row), (row["sync_id"] or "") if rebuilt else "", row["id"], row) for row in rows), key=lambda item: item[:3])
    plan: list[dict[str, Any]] = []
    previous, rank = None, 0
    for instant, _, _, row in stamped:
        seconds = int(instant)
        rank = rank + 1 if seconds == previous else 0
        previous = seconds
        plan.append({"row": row, "importedAt": seconds * 1000, "order": seconds * 1000 + min(rank, 999)})
    return plan


def export_lines(engine: Engine) -> Iterator[dict[str, Any]]:
    """The migration payload, one JSON-able dict per line. Read-only: nothing here writes to the database."""
    with engine.connect() as conn:
        # Guard every exported read, including the batch plan; a concurrent write must invalidate this export.
        start_fingerprint = fingerprint(conn)
        device = conn.execute(select(device_identity).where(device_identity.c.id == 1)).mappings().first()
        own_device = device["device_id"] if device else None
        plan = _batch_plan(conn)
        current = {
            row["business_key"]: (row["normalized_hash"], row["batch_id"])
            for row in conn.execute(select(order_line_versions.c.business_key, order_line_versions.c.normalized_hash, order_line_versions.c.batch_id).where(order_line_versions.c.is_current.is_(True))).mappings()
        }
        stored = {
            (row["batch_id"], row["business_key"]): row["normalized_hash"]
            for row in conn.execute(select(order_line_versions.c.batch_id, order_line_versions.c.business_key, order_line_versions.c.normalized_hash)).mappings()
        }
        undone_any = bool(conn.execute(select(exists().where(sync_tombstones.c.entity_type == "import_batch"))).scalar())
        tombstones = conn.execute(
            select(sync_tombstones).where(sync_tombstones.c.entity_type.in_(("sample", "import_batch", "account"))).order_by(sync_tombstones.c.id)
        ).mappings().all()
        sample_rows = [exported_sample(row) for row in conn.execute(select(sample_tasks).order_by(sample_tasks.c.id)).mappings()]
        statuses = defaultdict(int)
        for sample in sample_rows:
            statuses[sample["status"]] += 1
        raw_count = int(conn.execute(select(func.count()).select_from(raw_import_rows)).scalar_one())
        target_rows = conn.execute(select(monthly_targets).order_by(monthly_targets.c.month, monthly_targets.c.account)).mappings().all()
        account_rows = conn.execute(select(accounts).order_by(accounts.c.display_order, accounts.c.code)).mappings().all()
        pref = conn.execute(select(user_ui_preferences).where(user_ui_preferences.c.principal_key == LOCAL_PRINCIPAL)).mappings().first()
        views = conn.execute(select(saved_report_views).where(saved_report_views.c.principal_key == LOCAL_PRINCIPAL).order_by(saved_report_views.c.id)).mappings().all()

        yield {
            "t": "header",
            "schema": PAYLOAD_SCHEMA,
            "source": "legacy",
            "appVersion": APP_VERSION,
            "createdAt": datetime.now(UTC).isoformat(),
            "device": {"id": own_device, "name": device["device_name"] if device else None},
            "fingerprint": start_fingerprint,
            "counts": {
                "tombstones": len(tombstones), "accounts": len(account_rows), "targets": len(target_rows), "views": len(views), "batches": len(plan),
                "rawRows": raw_count, "samples": {"todo": statuses["todo"], "posted": statuses["posted"], "total": len(sample_rows)},
            },
            "peers": _peer_evidence(conn, own_device),
        }
        for row in account_rows:
            yield {"t": "account", "code": row["code"], "displayName": row["display_name"], "active": bool(row["active"]),
                   "displayOrder": int(row["display_order"]), "createdAt": _ms(row["created_at"])}
        for row in target_rows:
            yield {"t": "target", "account": row["account"], "month": row["month"].isoformat()[:7],
                   "value": int(row["daily_target_commission"]), "at": _ms(row["sync_updated_at"])}
        if pref:
            layout = pref["dashboard_layout_json"]
            yield {"t": "pref", "values": {
                "theme": pref["theme"], "sidebar_collapsed": bool(pref["sidebar_collapsed"]),
                "dashboard_layout": json.loads(layout) if isinstance(layout, str) else layout,
                "updated_at": (_parse_datetime(pref["updated_at"]) or datetime.now(UTC)).strftime("%Y-%m-%dT%H:%M:%SZ"),
            }}
        for row in views:
            filters = row["filters_json"]
            yield {"t": "view", "id": str(row["id"]), "route": row["route"], "name": row["name"],
                   "filters": json.loads(filters) if isinstance(filters, str) else filters,
                   "isDefault": bool(row["is_default"]), "createdAt": _ms(row["created_at"]), "updatedAt": _ms(row["updated_at"])}
        # A stamp written while this clock ran ahead (the rules refuse more than a day ahead) falls back to the sample's
        # creation time, never to "now": a fixed value keeps a rerun from overwriting what was edited on the cloud since.
        ceiling = int((datetime.now(UTC) + SAMPLE_CLOCK_SLACK).timestamp() * 1000)
        for sample in sample_rows:
            created = _ms(sample["created_at"])
            updated = _ms(sample["updated_at"]) or created or 0
            if updated > ceiling:
                updated = created if created is not None and created <= ceiling else 0
            yield {
                "t": "sample", "id": sample["sync_id"], "account": sample["account"], "productName": sample["product_name"],
                "deadlineAt": _ms(sample["deadline_at"]), "status": sample["status"], "extended": sample["extended"],
                "videoUrl": sample["video_url"], "note": sample["note"], "postedAt": _ms(sample["posted_at"]),
                "createdAt": created, "clientUpdatedAt": updated,
            }
        for row in tombstones:
            yield {"t": "tombstone", "kind": row["entity_type"], "id": row["entity_key"], "at": _ms(row["deleted_at"]) or 0}

        drift = {"versionsChecked": 0, "versionsDiffer": 0, "keysDiffer": set(), "keyChanged": 0, "orphanVersions": 0}
        last: dict[str, tuple[str, int]] = {}  # business key -> (hash, index of the batch of its newest occurrence)
        position = {}
        seen_versions: set[tuple[int, str]] = set()
        # The legacy current version of a key, normalized by today's parser: a difference that is only parser drift is
        # already counted in `drift` and must not read as an undo difference as well.
        wanted = {(batch_id, key) for key, (_, batch_id) in current.items()}
        renormalized: dict[tuple[int, str], str] = {}
        for index, item in enumerate(plan):
            batch = item["row"]
            position[batch["id"]] = index
            rows = []
            for raw in conn.execute(select(raw_import_rows).where(raw_import_rows.c.batch_id == batch["id"]).order_by(raw_import_rows.c.row_number)).mappings():
                normalized = renormalize_raw(raw["raw_json"], batch["account"])
                row = order_row(normalized)
                if row["business_key"] != raw["business_key"]:
                    drift["keyChanged"] += 1
                version_hash = stored.get((batch["id"], raw["business_key"]))
                if version_hash is not None and (batch["id"], raw["business_key"]) not in seen_versions:
                    seen_versions.add((batch["id"], raw["business_key"]))
                    drift["versionsChecked"] += 1
                    if version_hash != row["h"]:
                        drift["versionsDiffer"] += 1
                        drift["keysDiffer"].add(row["business_key"])
                if (batch["id"], raw["business_key"]) in wanted:
                    renormalized.setdefault((batch["id"], raw["business_key"]), row["h"])
                last[row["business_key"]] = (row["h"], index)
                rows.append(row)
            yield {
                "t": "batch", "id": _batch_id(batch), "account": batch["account"], "fileSha": batch["file_sha"],
                "filename": batch["filename"], "importedAt": item["importedAt"], "order": item["order"], "state": "committed",
                "uploadedBy": {"deviceId": batch["source_device_id"] or own_device or "legacy", "label": batch["uploaded_by_label"]},
                "stats": {k: int(batch[k] or 0) for k in ("inserted", "updated", "unchanged", "rejected")}, "rows": rows,
            }
        drift["orphanVersions"] = sum(1 for key in stored if key not in seen_versions)

        delta = []
        for key in sorted(set(current) | set(last)):
            legacy_hash, legacy_batch = current.get(key, (None, None))
            fold_hash, fold_index = last.get(key, (None, None))
            legacy_hash = renormalized.get((legacy_batch, key), legacy_hash)
            if legacy_hash == fold_hash:
                continue
            # The D1 pattern: some batch was undone (its tombstone exists) and either the legacy current version sits in an older
            # batch than the newest occurrence of the key, or the undo took the key's only version away although a later
            # file still holds the row. "Newest remaining file wins" keeps the later row.
            d1 = fold_hash is not None and undone_any and (legacy_hash is None or position.get(legacy_batch, -1) < fold_index)
            delta.append({"key": key, "legacy": legacy_hash and legacy_hash[:12], "fold": fold_hash and fold_hash[:12], "d1": d1})
        yield {
            "t": "summary",
            # Taken on the same connection after the last read: it differs from the header's when a write landed meanwhile.
            "fingerprint": fingerprint(conn),
            "drift": {**drift, "keysDiffer": len(drift["keysDiffer"])},
            "undoDelta": {"total": len(delta), "d1": sum(1 for item in delta if item["d1"]), "unexplained": sum(1 for item in delta if not item["d1"]), "items": delta[:MAX_DELTA_ITEMS]},
        }


def _batch_id(batch: Any) -> str:
    # Always recomputed, never the stored sync_id: the web side recomputes it from (account, sha) and refuses a mismatch.
    return str(import_batch_sync_id(batch["account"], batch["file_sha"]))


# ---- oracle ---------------------------------------------------------------------------------------


def replay_oracle(account: str, lines: list[dict[str, Any]]) -> dict[str, Any]:
    """Replays decoded cloud batches (one account) into a temporary SQLite database, oldest first by (order, id), the
    way `db.import_rows` versions rows, and measures it with the legacy report code."""
    from .reports import overview

    batches = sorted((line for line in lines if line["t"] == "batch"), key=lambda b: (b["order"], b["id"]))
    if any(line.get("account", account) != account for line in lines):
        raise ValueError("The oracle replays one account at a time.")
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as scratch:
        engine = get_engine("sqlite:///" + (Path(scratch) / "oracle.db").as_posix())
        try:
            init_db(engine)
            with engine.begin() as conn:
                versions: dict[str, tuple[int, str, int]] = {}
                for batch in batches:
                    created = datetime.fromtimestamp(batch["order"] / 1000, UTC).replace(tzinfo=None, microsecond=0)
                    batch_pk = conn.execute(import_batches.insert().values(
                        file_sha=batch["id"], created_at=created, filename=batch["filename"], account=account, sync_id=batch["id"],
                    )).inserted_primary_key[0]
                    for row in batch["rows"]:
                        existing = versions.get(row["business_key"])
                        if existing and existing[1] == row["h"]:
                            continue
                        if existing:
                            conn.execute(order_line_versions.update().where(order_line_versions.c.id == existing[0]).values(is_current=False))
                        values = {
                            **{name: row[name] for name in ORDER_COLUMNS if name != "h"},
                            "normalized_hash": row["h"], "account": account, "is_current": True, "batch_id": batch_pk,
                            "version": existing[2] + 1 if existing else 1,
                            "order_date": _naive(row["order_date"]), "settlement_date": _naive(row["settlement_date"]),
                        }
                        version_id = conn.execute(order_line_versions.insert().values(**values)).inserted_primary_key[0]
                        versions[row["business_key"]] = (version_id, row["h"], values["version"])
                for sample in (line for line in lines if line["t"] == "sample"):
                    conn.execute(sample_tasks.insert().values(
                        sync_id=sample["id"], account=account, product_name="x", status=sample["status"],
                        deadline_at=datetime(1970, 1, 1),
                    ))
            with engine.connect() as conn:
                current = conn.execute(select(order_line_versions).where(order_line_versions.c.is_current.is_(True))).mappings().all()
                samples = conn.execute(select(func.count()).select_from(sample_tasks)).scalar_one()
                batch_count = conn.execute(select(func.count()).select_from(import_batches)).scalar_one()
            months: dict[str, dict[str, int]] = {}
            for row in current:
                month = row["order_date"].strftime("%Y-%m") if row["order_date"] else "none"
                entry = months.setdefault(month, {"currentRows": 0, "gmv": 0, "commission": 0, "finalReceived": 0})
                entry["currentRows"] += 1
                entry["gmv"] += row["gmv"]
                entry["commission"] += row["estimated_commission"]
                entry["finalReceived"] += row["final_received"] or 0
            frame = overview(engine, [account])
            items = [{key: _plain(value) for key, value in item.items()} for item in frame.to_dict(orient="records")]
            return {
                "account": account, "batches": batch_count, "samples": samples,
                "currentRows": len(current), "months": months, "overview": items,
            }
        finally:
            engine.dispose()


def _naive(value: str | None) -> datetime | None:
    return None if value is None else datetime.fromisoformat(value)


def _plain(value: Any) -> Any:
    return value.item() if hasattr(value, "item") else value
