"""Legacy export payloads and the report oracle for the cloud migration tests (`pnpm test:cloud`).

    python -m scripts.dev.export_migration_fixtures [--out web/.migration-fixtures]
        For every tests/fixtures/legacy/<tag>.db: migrate a temporary copy to the current schema (what the app does at
        start-up), then write <tag>.ndjson, exactly what GET /api/v1/legacy/export returns for it.

    python -m scripts.dev.export_migration_fixtures --oracle ACCOUNT < batches.ndjson
        Replays the decoded batch lines of stdin with the legacy code and prints the JSON POST /api/v1/legacy/oracle returns.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
from pathlib import Path

from affiliate_report.db import get_engine, init_db
from affiliate_report.legacy_migration import export_lines, replay_oracle

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "tests" / "fixtures" / "legacy"


def export_all(out: Path) -> list[str]:
    out.mkdir(parents=True, exist_ok=True)
    written = []
    for database in sorted(SOURCE.glob("*.db")):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as scratch:
            copy = Path(scratch) / database.name
            shutil.copyfile(database, copy)
            engine = get_engine("sqlite:///" + copy.as_posix())
            try:
                init_db(engine)
                text = "".join(json.dumps(line, ensure_ascii=False, separators=(",", ":")) + "\n" for line in export_lines(engine))
            finally:
                engine.dispose()
        (out / f"{database.stem}.ndjson").write_text(text, encoding="utf-8", newline="\n")
        written.append(database.stem)
    return written


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=ROOT / "web" / ".migration-fixtures")
    parser.add_argument("--oracle", metavar="ACCOUNT")
    args = parser.parse_args()
    if args.oracle:
        lines = [json.loads(line) for line in sys.stdin.buffer.read().decode("utf-8").splitlines() if line.strip()]
        sys.stdout.buffer.write(json.dumps(replay_oracle(args.oracle, lines), ensure_ascii=False).encode("utf-8"))
        return 0
    print("exported:", ", ".join(export_all(args.out)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
