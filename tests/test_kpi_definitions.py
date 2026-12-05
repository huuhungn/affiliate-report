"""The "how calculated" KPI definitions, pinned to the values the engine computes; /api/v1/meta serves their text.

Each definition is checked against the KPI the report engine returns for a fixture with one row per
status, and against the cases where the engine leaves a KPI at zero or empty, so the text and the
formula have to change together.
"""

from __future__ import annotations

from datetime import date
from typing import NamedTuple

import pytest

from affiliate_report.db import import_rows, monthly_targets
from affiliate_report.kpi_definitions import KPI_DEFINITIONS
from affiliate_report.parser import COMMISSION_EST_FIELDS, EXPECTED_HEADERS, normalize_row
from affiliate_report.reports import analytics
from tests.test_api import api, raw_export_row
from tests.test_api_auth import login, oidc_api

INELIGIBLE = "Không đủ điều kiện"
CANCELLED = "Đã hủy"
# raw_export_row fills the four other estimated commission columns with 1.000, 2.000, 3.000 and 4.000.
OTHER_ESTIMATES = 1_000 + 2_000 + 3_000 + 4_000
DAILY_TARGET = 3_000
START, END, TODAY = date(2026, 12, 1), date(2026, 12, 31), date(2026, 12, 2)


class Row(NamedTuple):
    order: str
    sku: str
    day: int
    status: str
    gmv: int
    standard: int
    final: int | None


# One row per status (settled, pending, ineligible, cancelled, and an unmapped text that becomes
# "unknown"), a second product in order O1, and rows without a final amount.
ROWS = [
    Row("O1", "S1", 1, "Đã quyết toán", 100_000, 10_000, 7_000),
    Row("O1", "S9", 1, "Đã quyết toán", 10_000, 1_000, 7_000),
    Row("O2", "S2", 1, "Đang chờ", 50_000, 5_000, None),
    Row("O3", "S3", 2, INELIGIBLE, 25_000, 2_000, 7_000),
    Row("O4", "S4", 2, "Trạng thái mới", 40_000, 4_000, 7_000),
    Row("O5", "S5", 2, CANCELLED, 30_000, 3_000, None),
]


def thousands(value: int) -> str:
    return f"{value:,}".replace(",", ".")


def export_row(row: Row) -> dict:
    return raw_export_row(**{
        "ID đơn hàng": row.order,
        "ID SKU": row.sku,
        "Trạng thái quyết toán đơn hàng": row.status,
        "GMV": thousands(row.gmv),
        "Hoa hồng tiêu chuẩn ước tính": thousands(row.standard),
        "Tổng số tiền nhận được cuối cùng": "/" if row.final is None else thousands(row.final),
        "Ngày đặt hàng": f"{row.day:02d}/12/2026 08:00:00",
    })


def commission(row: Row) -> int:
    return row.standard + OTHER_ESTIMATES


# Each value is worked out here from ROWS by the rule its definition states, not read from the engine.
COUNTED = [row for row in ROWS if row.status not in {INELIGIBLE, CANCELLED}]
ACTUAL_COMMISSION = sum(commission(row) for row in COUNTED)
ACTUAL_GMV = sum(row.gmv for row in COUNTED)
MONTH_TARGET = DAILY_TARGET * 31
DAYS_PASSED = 2  # December 1 and 2, today included
DAYS_LEFT = 29  # December 3 to 31, after today
REMAINING = max(MONTH_TARGET - ACTUAL_COMMISSION, 0)

PINNED: dict[str, tuple[object, list[str]]] = {
    "actual_commission": (ACTUAL_COMMISSION, ["ước tính", INELIGIBLE, CANCELLED]),
    "actual_gmv": (ACTUAL_GMV, ["GMV", INELIGIBLE, CANCELLED]),
    "orders": (len({row.order for row in ROWS}), ["ID đơn hàng", "khác nhau"]),
    "final_received": (sum(row.final or 0 for row in ROWS), ["Tổng số tiền nhận được cuối cùng", "mọi trạng thái"]),
    "effective_commission_rate": (ACTUAL_COMMISSION / ACTUAL_GMV, ["Hoa hồng thực tế", "chia", "GMV thực tế"]),
    "projected_month_end": (round(ACTUAL_COMMISSION / DAYS_PASSED * 31), ["số ngày đã qua", "hôm nay", "ngày cuối", "số ngày trong phạm vi"]),
    "remaining": (REMAINING, ["Mục tiêu tháng", "trừ", "Còn thiếu là 0"]),
    "required_per_remaining_day": (round(REMAINING / DAYS_LEFT), ["Còn thiếu", "chia", "sau hôm nay"]),
}
COMMISSION_KEYS = {"actual_commission", "effective_commission_rate", "projected_month_end", "remaining", "required_per_remaining_day"}


@pytest.fixture
def fixture(tmp_path):
    _, engine = api(tmp_path)
    import_rows(engine, filename="december.xlsx", file_bytes=b"december", account="CHIISTORE", rows=[normalize_row(export_row(row), "CHIISTORE") for row in ROWS])
    # Every account is in scope, so the month's target is the ALL target.
    with engine.begin() as conn:
        conn.execute(monthly_targets.insert().values(account="ALL", month=START, daily_target_commission=DAILY_TARGET))
    result = analytics(engine, start=START, end=END, today=TODAY)
    # The Python definitions, including source and source_columns, which stay server-side;
    # test_meta_serves_only_the_text_the_web_shows ties what /meta serves to them.
    return result, KPI_DEFINITIONS


def test_fixture_values_match_the_worked_numbers(fixture):
    result, _ = fixture
    assert (ACTUAL_COMMISSION, ACTUAL_GMV, REMAINING) == (60_000, 200_000, 33_000)
    assert result["target"]["monthly_target"] == MONTH_TARGET


def test_every_definition_names_a_field_the_analytics_response_carries(fixture):
    result, definitions = fixture
    assert set(definitions) == set(PINNED)
    for key, item in definitions.items():
        assert item["source"] in {"summary", "target"}, key
        assert key in result[item["source"]], key
        for field in ("label", "definition", "formula"):
            assert isinstance(item[field], str) and item[field].strip(), (key, field)


def test_source_columns_are_export_headers_and_commission_kpis_name_every_estimate(fixture):
    _, definitions = fixture
    assert set(definitions) == set(PINNED)
    for key, item in definitions.items():
        assert item["source_columns"], key
        assert set(item["source_columns"]) <= set(EXPECTED_HEADERS), key
        # Every KPI is scoped by the order date filter.
        assert "Ngày đặt hàng" in item["source_columns"], key
    for key in COMMISSION_KEYS:
        assert set(COMMISSION_EST_FIELDS) <= set(definitions[key]["source_columns"]), key


def test_each_definition_matches_the_value_the_engine_computes(fixture):
    result, definitions = fixture
    assert set(definitions) == set(PINNED)
    for key, (expected, must_mention) in PINNED.items():
        item = definitions[key]
        assert result[item["source"]][key] == pytest.approx(expected), key
        for term in must_mention:
            assert term in item["formula"], (key, term)


def test_meta_serves_only_the_text_the_web_shows(tmp_path):
    client, _ = api(tmp_path)
    served = client.get("/api/v1/meta").json()["kpi_definitions"]
    assert set(served) == set(PINNED)
    for key, item in served.items():
        assert item == {field: KPI_DEFINITIONS[key][field] for field in ("label", "definition", "formula")}, key


def test_meta_serves_the_definitions_to_every_role(tmp_path):
    client, _, auth = oidc_api(tmp_path)
    login(client, auth, "owner@example.test", "owner")
    owner_definitions = client.get("/api/v1/meta").json().get("kpi_definitions")
    assert owner_definitions and set(owner_definitions) == set(PINNED)

    user, _ = login(client, auth, "viewer@example.test", "viewer")
    assert client.get("/auth/me").json()["role"] == "viewer"
    assert client.get("/api/v1/meta").json().get("kpi_definitions") == owner_definitions

    auth.update_user(user.user_id or 0, role="operator", accounts=["CHIISTORE"])
    assert client.get("/auth/me").json()["role"] == "operator"
    assert client.get("/api/v1/meta").json().get("kpi_definitions") == owner_definitions


def test_definitions_state_when_the_engine_leaves_a_kpi_at_zero_or_empty(tmp_path):
    client, engine = api(tmp_path)
    import_rows(engine, filename="december.xlsx", file_bytes=b"december", account="CHIISTORE", rows=[normalize_row(export_row(row), "CHIISTORE") for row in ROWS])
    with engine.begin() as conn:
        conn.execute(monthly_targets.insert().values(account="ALL", month=START, daily_target_commission=1))
    definitions = client.get("/api/v1/meta").json()["kpi_definitions"]

    # A target already exceeded leaves nothing to reach.
    assert analytics(engine, start=START, end=END, today=TODAY)["target"]["remaining"] == 0
    assert "Còn thiếu là 0" in definitions["remaining"]["formula"]

    # A range that ended before today counts its days only up to its last day.
    ended = analytics(engine, start=START, end=date(2026, 12, 1), today=TODAY)["target"]
    day_one = sum(commission(row) for row in COUNTED if row.day == 1)
    assert (ended["elapsed_days"], ended["projected_month_end"]) == (1, day_one)
    assert "ngày cuối" in definitions["projected_month_end"]["formula"]

    # A past month has no forecast and no daily need.
    past = analytics(engine, start=START, end=END, today=date(2027, 1, 5))["target"]
    assert (past["projected_month_end"], past["required_per_remaining_day"]) == (None, None)
    for key in ("projected_month_end", "required_per_remaining_day"):
        assert "tháng hiện tại" in definitions[key]["definition"], key

    # A status filter drops the whole target block.
    assert analytics(engine, start=START, end=END, statuses=["settled"], today=TODAY)["target"] is None
    for key in ("projected_month_end", "remaining", "required_per_remaining_day"):
        assert "không lọc theo trạng thái" in definitions[key]["definition"], key

    # No counted GMV leaves the rate empty instead of dividing by zero.
    ineligible_only = analytics(engine, start=START, end=END, statuses=["ineligible"], today=TODAY)["summary"]
    assert (ineligible_only["actual_gmv"], ineligible_only["effective_commission_rate"]) == (0, None)
    assert "để trống" in definitions["effective_commission_rate"]["formula"]


@pytest.mark.parametrize(("start", "end", "today", "elapsed_days", "remaining_days"), [
    # Today counts as elapsed, so the days left are the ones after it (DAYS_LEFT above).
    (START, END, TODAY, DAYS_PASSED, DAYS_LEFT),
    (TODAY, END, TODAY, 1, DAYS_LEFT),
    (START, date(2026, 12, 1), TODAY, 1, 0),
    (START, END, date(2027, 1, 5), 31, 0),
    # A range that has not started yet has all of its days left, its first day included.
    (date(2026, 12, 3), END, TODAY, 0, 29),
    (date(2026, 12, 10), date(2026, 12, 20), TODAY, 0, 11),
])
def test_remaining_days_are_the_days_of_the_range_after_today(tmp_path, start, end, today, elapsed_days, remaining_days):
    _, engine = api(tmp_path)
    import_rows(engine, filename="december.xlsx", file_bytes=b"december", account="CHIISTORE", rows=[normalize_row(export_row(row), "CHIISTORE") for row in ROWS])
    with engine.begin() as conn:
        conn.execute(monthly_targets.insert().values(account="ALL", month=START, daily_target_commission=DAILY_TARGET))

    target = analytics(engine, start=start, end=end, today=today)["target"]

    assert (target["elapsed_days"], target["remaining_days"]) == (elapsed_days, remaining_days)
    expected = None if remaining_days == 0 else round(target["remaining"] / remaining_days)
    assert target["required_per_remaining_day"] == expected
    if elapsed_days == 0:
        # Nothing is earned yet, so each remaining day needs exactly the daily target.
        assert target["required_per_remaining_day"] == DAILY_TARGET
