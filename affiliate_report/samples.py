"""Free-sample video deadlines: one row per sample product a creator must post a video for.

Deadlines are stored in UTC; the countdown and the red/amber colors are computed by the browser against the
device clock (web/src/lib/samples.ts), so they move in real time without asking the API again.
"""
from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

from sqlalchemy import delete, select, update
from sqlalchemy.engine import Engine

from .db import SAMPLE_STATUSES, record_sync_tombstone, sample_tasks

MAX_NAMES_PER_REQUEST = 100
MAX_NAME_LENGTH = 200
MAX_TEXT_LENGTH = 500
# Phone and desktop clocks drift a little; a posting time this far ahead still counts as "now".
POSTED_AT_SLACK = timedelta(minutes=5)


def _utc_naive(value: datetime) -> datetime:
    if value.tzinfo is None:
        # A deadline without an offset would be read in the server's zone, which the phone may not share.
        raise ValueError("Hạn chót phải kèm múi giờ.")
    try:
        return value.astimezone(UTC).replace(tzinfo=None)
    except OverflowError as exc:  # e.g. year 1 with a positive offset
        raise ValueError("Ngày giờ không hợp lệ.") from exc


def _iso(value: datetime | None) -> str | None:
    return None if value is None else value.replace(microsecond=0).isoformat() + "Z"


def _clean_text(value: str | None, label: str, *, limit: int = MAX_TEXT_LENGTH) -> str | None:
    if value is None:
        return None
    value = value.strip()
    if len(value) > limit:
        raise ValueError(f"{label} dài tối đa {limit} ký tự.")
    return value or None


def _clean_url(value: str | None) -> str | None:
    value = _clean_text(value, "Link video")
    # Rendered as a link: only web URLs, never javascript: or data:.
    if value is not None and not value.lower().startswith(("https://", "http://")):
        raise ValueError("Link video phải bắt đầu bằng https://.")
    return value


def _clean_name(value: str) -> str:
    name = " ".join(value.split())
    if not name:
        raise ValueError("Tên sản phẩm là bắt buộc.")
    if len(name) > MAX_NAME_LENGTH:
        raise ValueError(f"Tên sản phẩm dài tối đa {MAX_NAME_LENGTH} ký tự.")
    return name


def _item(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "account": row["account"],
        "product_name": row["product_name"],
        "deadline_at": _iso(row["deadline_at"]),
        # "filmed" was dropped in v2.8: a sample is either posted or not yet.
        "status": "posted" if row["status"] == "posted" else "todo",
        "extended": bool(row["extended"]),
        "video_url": row["video_url"],
        "note": row["note"],
        "posted_at": _iso(row["posted_at"]),
    }


def list_samples(engine: Engine, accounts: list[str]) -> list[dict[str, Any]]:
    stmt = (
        select(sample_tasks)
        .where(sample_tasks.c.account.in_(accounts))
        .order_by(sample_tasks.c.deadline_at, sample_tasks.c.id)
    )
    with engine.connect() as conn:
        return [_item(row) for row in conn.execute(stmt).mappings()]


def create_samples(
    engine: Engine,
    *,
    account: str,
    names: list[str],
    deadline_at: datetime,
    note: str | None = None,
) -> list[dict[str, Any]]:
    """Add one row per non-blank name, all with the same account and deadline (pasting a list of samples)."""
    cleaned = [_clean_name(name) for name in names if name.strip()]
    if not cleaned:
        raise ValueError("Nhập ít nhất một tên sản phẩm.")
    if len(cleaned) > MAX_NAMES_PER_REQUEST:
        raise ValueError(f"Mỗi lần thêm tối đa {MAX_NAMES_PER_REQUEST} sản phẩm.")
    deadline = _utc_naive(deadline_at)
    note = _clean_text(note, "Ghi chú")
    now = datetime.now(UTC)
    with engine.begin() as conn:
        ids = []
        for name in cleaned:
            result = conn.execute(sample_tasks.insert().values(
                sync_id=str(uuid4()),
                account=account,
                product_name=name,
                deadline_at=deadline,
                status="todo",
                extended=False,
                note=note,
                created_at=now,
                updated_at=now,
            ))
            ids.append(result.inserted_primary_key[0])
        rows = conn.execute(select(sample_tasks).where(sample_tasks.c.id.in_(ids)).order_by(sample_tasks.c.id)).mappings()
        return [_item(row) for row in rows]


def update_sample(engine: Engine, sample_id: int, *, allowed_accounts: list[str], changes: dict[str, Any]) -> dict[str, Any] | None:
    """Apply a partial change; returns None when the row is missing or outside the caller's accounts."""
    values: dict[str, Any] = {}
    if "account" in changes:
        if changes["account"] not in allowed_accounts:
            raise PermissionError("Account access denied")
        values["account"] = changes["account"]
    if "product_name" in changes:
        values["product_name"] = _clean_name(changes["product_name"])
    if "deadline_at" in changes:
        values["deadline_at"] = _utc_naive(changes["deadline_at"])
    if "extended" in changes:
        values["extended"] = bool(changes["extended"])
    if "video_url" in changes:
        values["video_url"] = _clean_url(changes["video_url"])
    if "note" in changes:
        values["note"] = _clean_text(changes["note"], "Ghi chú")
    with engine.begin() as conn:
        row = conn.execute(select(sample_tasks).where(
            sample_tasks.c.id == sample_id, sample_tasks.c.account.in_(allowed_accounts),
        )).mappings().first()
        if row is None:
            return None
        status = changes.get("status", row["status"])
        if status not in SAMPLE_STATUSES:
            raise ValueError("Trạng thái không hợp lệ.")
        if "status" in changes:
            values["status"] = status
            if status != "posted":
                values["posted_at"] = None
        posted_at = changes.get("posted_at")
        if posted_at is not None:
            if status != "posted":
                raise ValueError("Chỉ ghi giờ đăng cho video đã đăng.")
            posted_at = _utc_naive(posted_at).replace(microsecond=0)
            if posted_at > datetime.now(UTC).replace(tzinfo=None) + POSTED_AT_SLACK:
                raise ValueError("Giờ đăng không được ở tương lai.")
            values["posted_at"] = posted_at
        elif status == "posted" and row["status"] != "posted":
            # When the video went up is what "on time" and the 3-day keep window are measured from.
            values["posted_at"] = datetime.now(UTC).replace(tzinfo=None, microsecond=0)
        if values:
            values["updated_at"] = datetime.now(UTC)
            conn.execute(update(sample_tasks).where(sample_tasks.c.id == sample_id).values(**values))
        updated = conn.execute(select(sample_tasks).where(sample_tasks.c.id == sample_id)).mappings().one()
        return _item(updated)


def delete_sample(engine: Engine, sample_id: int, *, allowed_accounts: list[str]) -> bool:
    with engine.begin() as conn:
        sync_id = conn.execute(select(sample_tasks.c.sync_id).where(
            sample_tasks.c.id == sample_id, sample_tasks.c.account.in_(allowed_accounts),
        )).scalar_one_or_none()
        if sync_id is None:
            return False
        conn.execute(delete(sample_tasks).where(sample_tasks.c.id == sample_id))
        # So a .affsync package from another device does not bring the sample back. Sub-second time: an edit
        # and a deletion are ordered by these clocks, and SQLite's now() keeps whole seconds only.
        record_sync_tombstone(conn, "sample", sync_id, deleted_at=datetime.now(UTC))
        return True
