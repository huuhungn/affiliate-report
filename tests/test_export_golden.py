"""The golden exporter the TypeScript engine oracle depends on (scripts/dev/export_golden.py)."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

import pytest

from affiliate_report.parser import file_sha256
from scripts.dev import export_golden


def test_export_golden_writes_parser_results_for_every_fixture(tmp_path: Path) -> None:
    export_golden.main(["--out", str(tmp_path)])

    def golden(name: str) -> dict:
        return json.loads((tmp_path / f"{name}.json").read_text(encoding="utf-8"))

    sample = golden("affiliate_orders_e2e-sample.xlsx")
    assert sample["file_sha256"] == file_sha256((tmp_path / "affiliate_orders_e2e-sample.xlsx").read_bytes())
    assert sample["error"] is None
    assert [row["_row_number"] for row in sample["rows"]] == [2, 3]
    assert len(sample["rows"][0]["normalized_hash"]) == 64

    rows = golden("affiliate_orders_synthetic-rows.xlsx")["rows"]
    accepted = [row for row in rows if "_rejected" not in row]
    assert len(accepted) > 20 and len(accepted) < len(rows)
    first, second = accepted[0], accepted[1]
    assert first["business_key"] == second["business_key"]
    assert first["normalized_hash"] != second["normalized_hash"]  # only "Agency" differs

    assert "50,001" in golden("affiliate_orders_over-limit.xlsx")["error"]["message"]
    assert golden("Bad Name (1).xlsx")["filename_valid"] is False
    assert golden("affiliate_orders_generated-many.xlsx")["rows"][-1]["_row_number"] == 121
    assert any(case["valid"] for case in json.loads((tmp_path / "filenames.json").read_text(encoding="utf-8")))
    constants = json.loads((tmp_path / "constants.json").read_text(encoding="utf-8"))
    assert len(constants["EXPECTED_HEADERS"]) == 47 and constants["MAX_IMPORT_ROWS"] == 50_000

    # The real TikTok cell layout is in the oracle: t="str" cells and a one-cell dimension.
    with zipfile.ZipFile(tmp_path / "affiliate_orders_synthetic-str.xlsx") as archive:
        sheet = archive.read("xl/worksheets/sheet1.xml").decode("utf-8")
    assert 't="str"' in sheet and '<dimension ref="A1">' in sheet
    assert golden("affiliate_orders_synthetic-str.xlsx")["rows"] == rows
    assert golden("affiliate_orders_truncated.xlsx")["error"]["type"] == "BadZipFile"


def test_export_golden_deletes_and_overwrites_only_its_own_files(tmp_path: Path, monkeypatch) -> None:
    def build(work: Path) -> list:
        (work / "ours.json").write_text("[]", encoding="utf-8")
        return []

    monkeypatch.setattr(export_golden, "_build", build)
    (tmp_path / "real-export.xlsx").write_bytes(b"keep")
    export_golden.export(tmp_path)
    export_golden.export(tmp_path)  # a rerun replaces its own file and leaves the user's alone
    assert (tmp_path / "real-export.xlsx").read_bytes() == b"keep"
    assert (tmp_path / "ours.json").exists()

    monkeypatch.setattr(export_golden, "_build", lambda work: (work / "real-export.xlsx").write_bytes(b"new") or [])
    with pytest.raises(SystemExit):
        export_golden.export(tmp_path)
    assert (tmp_path / "real-export.xlsx").read_bytes() == b"keep"
