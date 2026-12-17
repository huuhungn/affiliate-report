"""Builds tests/fixtures/legacy/<tag>.db: a real legacy SQLite database as each released version writes it.

For every tag it checks the tag out into a temporary git worktree, installs that tag's own requirements into a throwaway
venv, runs the tag's own API code (FastAPI TestClient over a temporary database) to import the fixture workbooks, and from
v2.7.0 on also creates samples and targets. The database is then copied to tests/fixtures/legacy/. Nothing in the working
tree is touched except that folder.

    uv run python -m scripts.dev.build_legacy_fixtures [--tag v2.5.0 ...]

A tag that cannot be built is recorded in tests/fixtures/legacy/README.md instead of failing the whole run.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "tests" / "fixtures" / "legacy"
TAGS = ["v2.0.29", "v2.3.0", "v2.5.0", "v2.7.0", "v2.9.1"]
SAMPLES_FROM = (2, 7, 0)

# Runs inside the tag's venv, from the tag's checkout. Prints one JSON line.
DRIVER = r'''
import json, sys, datetime as dt
from pathlib import Path
src, db, with_samples = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3] == "1"
sys.path.insert(0, str(src))
from fastapi.testclient import TestClient
from affiliate_report.api import create_app
from affiliate_report.accounts import create_account
from affiliate_report.db import get_engine

engine = get_engine("sqlite:///" + db.as_posix())
app = create_app(engine)
accounts = ["CHIISTORE", "EMLINHNOIY", "THAOBRA"]
for code in accounts:
    create_account(engine, code, display_name=code)
client = TestClient(app, base_url="http://127.0.0.1", client=("127.0.0.1", 50000))
files = sorted((src / "tests" / "fixtures").glob("*.xlsx"))
imported = []
for i, path in enumerate(files):
    account = accounts[i % len(accounts)]
    r = client.post("/api/v1/imports", data={"account": account}, files={"file": (path.name, path.read_bytes(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")})
    imported.append([path.name, account, r.status_code])
if files:  # the same workbook into a second account: overlapping history, two batches with the same file sha
    path = files[0]
    r = client.post("/api/v1/imports", data={"account": accounts[1]}, files={"file": (path.name, path.read_bytes(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")})
    imported.append([path.name, accounts[1], r.status_code])
targets = []
for account, value in (("CHIISTORE", 1_500_000),) + ((("ALL", 3_000_000),) if with_samples else ()):
    r = client.put(f"/api/v1/targets/{account}/2026-04", json={"daily_target_commission": value})
    targets.append([account, r.status_code])
result = {"imported": imported, "targets": targets, "samples": []}
if with_samples:
    deadline = "2026-12-30T10:00:00+07:00"
    made = client.post("/api/v1/samples", json={"account": "CHIISTORE", "product_names": ["Mau A dang quay", "Mau B da dang", "Mau C cho quay"], "deadline_at": deadline})
    items = made.json().get("items", []) if made.status_code == 201 else []
    result["samples"].append(["create", made.status_code])
    if len(items) == 3:
        first = client.patch(f"/api/v1/samples/{items[0]['id']}", json={"status": "filmed"})  # "filmed" exists in v2.7.0 only
        result["samples"].append(["filmed", first.status_code])
        posted = client.patch(f"/api/v1/samples/{items[1]['id']}", json={"status": "posted", "video_url": "https://example.test/video/1", "note": "Ghi chu thu nghiem", "posted_at": "2026-12-01T09:30:00+07:00"})
        result["samples"].append(["posted", posted.status_code])
engine.dispose()
print("DRIVER_RESULT " + json.dumps(result))
'''


def run(cmd: list[str], **kwargs) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, text=True, capture_output=True, encoding="utf-8", errors="replace", **kwargs)


def version_tuple(tag: str) -> tuple[int, ...]:
    return tuple(int(part) for part in tag.lstrip("v").split("."))


def build(tag: str, scratch: Path) -> dict[str, object]:
    src, venv = scratch / "src", scratch / "venv"
    added = run(["git", "worktree", "add", "--detach", str(src), tag], cwd=ROOT)
    if added.returncode:
        raise RuntimeError(f"git worktree add failed: {added.stderr.strip()[:300]}")
    try:
        requirements = next((src / name for name in ("requirements-api.lock.txt", "requirements-api.txt") if (src / name).exists()), None)
        if requirements is None:
            raise RuntimeError("no requirements-api file at this tag")
        made = run(["uv", "venv", str(venv), "--python", "3.12"])
        python = venv / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
        if made.returncode:
            raise RuntimeError(f"uv venv failed: {made.stderr.strip()[:300]}")
        # httpx is what TestClient needs; the lock files do not carry it.
        installed = run(["uv", "pip", "install", "--python", str(python), "-r", str(requirements), "httpx"])
        if installed.returncode:
            raise RuntimeError(f"pip install failed: {installed.stderr.strip()[-400:]}")
        db = scratch / "legacy.db"
        driver = scratch / "driver.py"
        driver.write_text(DRIVER, encoding="utf-8")
        ran = run([str(python), str(driver), str(src), str(db), "1" if version_tuple(tag) >= SAMPLES_FROM else "0"], cwd=src)
        line = next((text for text in ran.stdout.splitlines() if text.startswith("DRIVER_RESULT ")), None)
        if ran.returncode or line is None:
            raise RuntimeError(f"driver failed: {(ran.stderr or ran.stdout).strip()[-500:]}")
        result = json.loads(line.removeprefix("DRIVER_RESULT "))
        OUT.mkdir(parents=True, exist_ok=True)
        target = OUT / f"{tag}.db"
        target.unlink(missing_ok=True)
        with sqlite3.connect(db) as source, sqlite3.connect(target) as dest:
            source.backup(dest)
        with sqlite3.connect(target) as conn:
            conn.execute("VACUUM")
            versions = [row[0] for row in conn.execute("select version from schema_migrations order by version")]
            counts = {name: conn.execute(f"select count(*) from {name}").fetchone()[0] for name in ("import_batches", "order_line_versions", "sample_tasks") if _has_table(conn, name)}
        return {"schema": versions[-1] if versions else "none", "migrations": len(versions), "counts": counts, "bytes": target.stat().st_size, **result}
    finally:
        run(["git", "worktree", "remove", "--force", str(src)], cwd=ROOT)


def _has_table(conn: sqlite3.Connection, name: str) -> bool:
    return conn.execute("select 1 from sqlite_master where type = 'table' and name = ?", (name,)).fetchone() is not None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--tag", action="append", help="build only this tag (repeatable)")
    tags = parser.parse_args().tag or TAGS
    report: dict[str, dict[str, object] | str] = {}
    for tag in tags:
        scratch = Path(tempfile.mkdtemp(prefix=f"legacy-{tag}-"))
        try:
            report[tag] = build(tag, scratch)
            print(f"{tag}: ok {report[tag]}")
        except Exception as error:  # noqa: BLE001 - a tag that cannot build is recorded, not fatal
            report[tag] = f"not built: {error}"
            print(f"{tag}: {report[tag]}")
        finally:
            shutil.rmtree(scratch, ignore_errors=True)
    OUT.mkdir(parents=True, exist_ok=True)
    lines = [
        "# Legacy SQLite fixtures",
        "",
        "Real databases written by released versions, built by `scripts/dev/build_legacy_fixtures.py` (the tag's own code and",
        "requirements, the tag's own `tests/fixtures/*.xlsx`; from v2.7.0 also samples and targets). Used by the legacy",
        "export and the migration tests. Rebuild with `uv run python -m scripts.dev.build_legacy_fixtures`.",
        "",
        "| Tag | Latest schema migration | Result |",
        "| --- | --- | --- |",
    ]
    for tag in tags:
        entry = report[tag]
        if isinstance(entry, str):
            lines.append(f"| {tag} | - | {entry} |")
        else:
            lines.append(f"| {tag} | `{entry['schema']}` ({entry['migrations']} applied) | {entry['counts']}, {entry['bytes']} bytes |")
    (OUT / "README.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
