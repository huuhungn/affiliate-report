from __future__ import annotations

import json
from datetime import date
from pathlib import Path

from affiliate_report.reports import analytics
from tests.test_trend_coverage import END, START, TODAY, _golden_engine


def mar(day: int) -> date:
    return date(2026, 3, day)


# Every view whose numbers the per-account range coverage must leave alone: a closed range, a status
# filter, an account subset, a range that includes today, a range too long for the dense day trend
# (with a status filter, so the unfiltered rows are read separately) and an open range.
GOLDEN_VIEWS = {
    "closed": {"start": START, "end": END, "today": TODAY},
    "settled_only": {"start": START, "end": END, "statuses": ["settled"], "today": TODAY},
    "subset": {"accounts": ["CHIISTORE"], "start": START, "end": END, "today": TODAY},
    "includes_today": {"start": mar(1), "end": mar(6), "today": mar(4)},
    "long_pending": {"start": date(2025, 1, 1), "end": mar(31), "statuses": ["pending"], "today": TODAY},
    "open": {"today": TODAY},
}


def _golden_outputs(e) -> dict:
    """Every analytics output the golden test freezes, in plain JSON types."""
    return {name: json.loads(json.dumps(analytics(e, **view), default=str)) for name, view in GOLDEN_VIEWS.items()}


# Captured from main (90b1e28) with _golden_outputs: the range coverage must not move any other value.
GOLDEN = json.loads((Path(__file__).parent / "fixtures" / "coverage_freshness_golden.json").read_text(encoding="utf-8"))


def test_golden_outputs_other_than_the_range_coverage_are_unchanged():
    out = _golden_outputs(_golden_engine())

    assert out.keys() == GOLDEN.keys()
    for name, result in out.items():
        result["data_quality"].pop("range_coverage", None)
        assert result == GOLDEN[name], name
