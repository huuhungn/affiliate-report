"""The SQLite database of the old local mode, looked at read-only.

Since v3.2 the app keeps no business data on the device: everything lives in Firebase. A device whose old database
still holds data that no finished cloud migration froze must install v3.1.0 first, which can still read and move it.
This module only decides whether that is the case. It never writes, moves or deletes the file.
"""

from __future__ import annotations

import logging
import os
import sqlite3
from contextlib import closing
from pathlib import Path

# The launchers point DATABASE_URL at the old database (desktop_launcher.py; Android reads it in LegacyData.java); the default is the
# development layout.
DEFAULT_DATABASE_URL = "sqlite:///data/affiliate_report.db"
# Written next to the database by v3.0 and v3.1 once a verified cloud migration froze it read-only.
FROZEN_MARKER = "legacy-frozen.json"
# The tables v3.0 and v3.1 offered to move to the cloud when any of them had a row.
DATA_TABLES = ("accounts", "import_batches", "sample_tasks", "monthly_targets")

log = logging.getLogger(__name__)


def legacy_database_path(database_url: str | None = None) -> Path:
    """Where the old database is (or would be). Its folder is also where the updater keeps its files."""
    url = database_url or os.getenv("DATABASE_URL") or DEFAULT_DATABASE_URL
    if not url.startswith("sqlite:///"):
        raise ValueError("DATABASE_URL must use sqlite:///.")
    return Path(url.removeprefix("sqlite:///").split("?", 1)[0]).expanduser().resolve()


def legacy_unmigrated(path: Path) -> bool:
    """Whether the old database holds data that was never moved to the cloud. Never raises."""
    try:
        if not path.is_file() or (path.parent / FROZEN_MARKER).exists() or path.stat().st_size == 0:
            return False
        # mode=ro opens without write access: no schema upgrade, no journal rollback, no change to the file.
        with closing(sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True, timeout=1)) as conn:
            tables = {name for (name,) in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
            return any(
                conn.execute(f'SELECT EXISTS (SELECT 1 FROM "{table}")').fetchone()[0]
                for table in DATA_TABLES
                if table in tables
            )
    except (OSError, sqlite3.Error) as exc:
        # A file that is there but cannot be read (corrupt, locked) may still hold data: v3.1 is the safe answer.
        log.warning("Could not read the old database %s, so it counts as not moved to the cloud: %s", path, exc)
        return True
