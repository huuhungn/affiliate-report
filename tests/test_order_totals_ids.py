from __future__ import annotations

from datetime import date

from affiliate_report.reports import analytics
from tests.test_order_id_filters import ACCOUNTS, GOLDEN, MARCH, _seeded_api

DECEMBER = (date(2026, 12, 1), date(2026, 12, 31))
TOTAL_KEYS = ("actual_commission", "actual_gmv", "units_sold", "ineligible_lines")


def _kpi(e, accounts, start, end, statuses=None) -> dict[str, int]:
    """The orders totals as the existing KPI summary reports them for the same scope."""
    summary = analytics(e, accounts, start, end, statuses, today=date(2026, 12, 2))["summary"]
    return {
        "actual_commission": summary["actual_commission"],
        "actual_gmv": summary["actual_gmv"],
        "units_sold": summary["units_sold"],
        "ineligible_lines": round((summary["ineligible_rate"] or 0) * summary["order_lines"]),
    }


# (accounts, (start, end), statuses) -> what the KPI summary reports on main c321f6d.
KPI_GOLDEN = [
    (ACCOUNTS, MARCH, None, {"actual_commission": 100000, "actual_gmv": 500000, "units_sold": 12, "ineligible_lines": 1}),
    (["CHIISTORE"], MARCH, None, {"actual_commission": 60000, "actual_gmv": 300000, "units_sold": 8, "ineligible_lines": 1}),
    (["EMLINHNOIY"], MARCH, None, {"actual_commission": 40000, "actual_gmv": 200000, "units_sold": 4, "ineligible_lines": 0}),
    (ACCOUNTS, MARCH, ["ineligible"], {"actual_commission": 0, "actual_gmv": 0, "units_sold": 2, "ineligible_lines": 1}),
    (ACCOUNTS, MARCH, ["settled"], {"actual_commission": 100000, "actual_gmv": 500000, "units_sold": 10, "ineligible_lines": 0}),
    (ACCOUNTS, DECEMBER, None, {"actual_commission": 0, "actual_gmv": 0, "units_sold": 0, "ineligible_lines": 0}),
]


def test_kpi_summary_for_the_totals_scopes_matches_main(tmp_path):
    _, e = _seeded_api(tmp_path)
    for accounts, (start, end), statuses, expected in KPI_GOLDEN:
        assert _kpi(e, accounts, start, end, statuses) == expected, (accounts, start, statuses)


def test_orders_page_fields_match_main(tmp_path):
    client, _ = _seeded_api(tmp_path)
    body = client.get("/api/v1/orders", params={"start": "2026-03-01", "end": "2026-03-31", "limit": 2, "offset": 2}).json()
    assert [item["order_id"] for item in body["items"]] == ["O3", "O2"]
    assert (body["count"], body["total"], body["limit"], body["offset"], body["data_range"]) == (2, GOLDEN["count"], 2, 2, None)
    empty = client.get("/api/v1/orders", params={"start": "2026-12-01", "end": "2026-12-31"}).json()
    assert (empty["items"], empty["count"], empty["total"]) == ([], 0, 0)
    assert empty["data_range"] == {"first_order_date": "2026-03-02", "last_order_date": "2026-03-07"}
