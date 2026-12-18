"""Checked copies of the local SQLite database, taken before a destructive change (undo of an import, hard delete of
an account). The folder keeps the newest few; the cloud migration keeps its own copy elsewhere (legacy_migration.py)."""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from sqlalchemy.engine import Engine


def backup_sqlite_before_change(engine: Engine, label: str) -> str | None:
    """A checked copy taken before a destructive change. None when the database is not a file-backed SQLite (an
    in-memory test database has nothing to copy)."""
    try:
        db_path = sqlite_file_path(engine)
    except ValueError:
        return None
    backup_path = _backup_path(db_path, label)
    _backup_sqlite(db_path, backup_path)
    _check_backup(backup_path)
    return str(backup_path)


def sqlite_file_path(engine: Engine) -> Path:
    if engine.dialect.name != "sqlite":
        raise ValueError("Local data tools need a local SQLite database.")
    query = dict(engine.url.query)
    if query.get("cache") == "shared" or query.get("mode") == "memory":
        raise ValueError("Local data tools are disabled for shared SQLite mode.")
    database = engine.url.database
    if not database or database == ":memory:":
        raise ValueError("Local data tools need a file-backed local SQLite database.")
    path = Path(database).expanduser().resolve()
    if not path.exists():
        raise ValueError("SQLite database file does not exist.")
    return path


def _backup_dir(db_path: Path) -> Path:
    return db_path.parent / "backups"


BACKUP_RETENTION = 3


def _prune_backups(db_path: Path, keep: int) -> list[str]:
    """Mỗi thao tác nguy hiểm tạo một bản sao lưu đầy đủ. Không dọn thì thư mục phình mãi —
    một database 25 MB nhân với vài chục lần xoá tài khoản là hàng trăm MB nằm chết."""
    backup_dir = _backup_dir(db_path)
    if not backup_dir.exists():
        return []
    candidates = sorted(
        (path for path in backup_dir.iterdir() if _is_candidate_backup(db_path, path)),
        key=lambda path: path.stat().st_mtime,
        reverse=True,
    )
    removed: list[str] = []
    for path in candidates[max(keep, 0):]:
        try:
            path.unlink()
            removed.append(path.name)
        except OSError:
            pass
    return removed


def _backup_path(db_path: Path, label: str) -> Path:
    backup_dir = _backup_dir(db_path)
    backup_dir.mkdir(parents=True, exist_ok=True)
    # Dọn trước khi tạo: giữ lại chỗ cho đúng bản sắp ghi để tổng luôn bằng BACKUP_RETENTION.
    _prune_backups(db_path, BACKUP_RETENTION - 1)
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
    suffix = db_path.suffix or ".db"
    for _ in range(100):
        path = backup_dir / f"{db_path.stem}-{label}-{stamp}-{uuid4().hex[:8]}{suffix}"
        if not path.exists():
            return path
    raise RuntimeError("Could not allocate a unique backup path.")


def _backup_sqlite(db_path: Path, backup_path: Path) -> None:
    source = sqlite3.connect(str(db_path))
    try:
        target = sqlite3.connect(str(backup_path))
        try:
            source.backup(target)
        finally:
            target.close()
    finally:
        source.close()


def _check_backup(backup_path: Path) -> None:
    try:
        conn = sqlite3.connect(str(backup_path))
        try:
            result = conn.execute("PRAGMA quick_check").fetchone()
        finally:
            conn.close()
    except sqlite3.DatabaseError as exc:
        raise RuntimeError("SQLite backup quick_check failed; operation aborted.") from exc
    if result != ("ok",):
        raise RuntimeError("SQLite backup quick_check failed; operation aborted.")


def _is_candidate_backup(db_path: Path, path: Path) -> bool:
    return (
        path.exists()
        and path.is_file()
        and not path.is_symlink()
        and path.parent.resolve() == _backup_dir(db_path).resolve()
        and path.name.startswith(f"{db_path.stem}-")
        and path.suffix == (db_path.suffix or ".db")
    )
