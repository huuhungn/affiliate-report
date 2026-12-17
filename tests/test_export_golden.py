"""The golden exporter the TypeScript engine oracle depends on (scripts/dev/export_golden.py)."""

from __future__ import annotations

import json
from pathlib import Path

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
