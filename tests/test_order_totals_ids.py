from __future__ import annotations

from datetime import date

from affiliate_report.db import import_rows
from affiliate_report.reports import _summary, analytics, order_ids, order_totals, orders
from tests.test_api import api
from tests.test_api_auth import login, oidc_api
from tests.test_import_changes import backend_engine  # noqa: F401  (fixture)
from tests.test_imports import raw_row
from tests.test_order_id_filters import ACCOUNTS, GOLDEN, MARCH, MARCH_PARAMS, _seed, _seeded_api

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


def _orders_body(client, **params) -> dict:
    response = client.get("/api/v1/orders", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def _scope_params(accounts, start, end, statuses) -> dict:
    return {"account": accounts, "start": start.isoformat(), "end": end.isoformat(), "status": statuses or []}


def test_orders_totals_equal_the_kpi_summary_on_every_page(tmp_path):
    client, e = _seeded_api(tmp_path)
    for accounts, (start, end), statuses, expected in KPI_GOLDEN:
        # One row per page: the totals still cover the whole filter, not the visible page.
        for offset in (0, 3):
            body = _orders_body(client, **_scope_params(accounts, start, end, statuses), limit=1, offset=offset)
            assert body["totals"] == expected == _kpi(e, accounts, start, end, statuses), (accounts, start, statuses, offset)


def _reference(e, **filters) -> dict[str, int]:
    """The KPI summary rule applied to exactly the rows the orders list returns for these filters."""
    summary = _summary(orders(e, ACCOUNTS, *MARCH, **filters))
    return {key: summary[key] for key in TOTAL_KEYS[:3]} | {
        "ineligible_lines": round((summary["ineligible_rate"] or 0) * summary["order_lines"]),
    }


def test_orders_totals_follow_search_and_id_filters(tmp_path):
    client, e = _seeded_api(tmp_path)
    p1 = {"actual_commission": 40000, "actual_gmv": 200000, "units_sold": 6, "ineligible_lines": 1}
    cases = [
        ({"product_id": "P1"}, {"product_ids": ["P1"]}, p1),
        ({"search": "Áo thun", "product_id": "P1"}, {"search": "Áo thun", "product_ids": ["P1"]}, p1),
        ({"shop_id": ["SHOP1", "SHOP9"]}, {"shop_ids": ["SHOP1", "SHOP9"]}, None),
        ({"search": "Shop A"}, {"search": "Shop A"}, None),
        ({"product_id": "P1", "status": "ineligible"}, {"product_ids": ["P1"], "statuses": ["ineligible"]}, None),
        ({"product_id": "P1", "account": "CHIISTORE"}, None, {"actual_commission": 20000, "actual_gmv": 100000, "units_sold": 4, "ineligible_lines": 1}),
    ]
    for params, filters, expected in cases:
        totals = _orders_body(client, **MARCH_PARAMS, **params, limit=1)["totals"]
        if filters is not None:
            assert totals == _reference(e, **filters), params
        if expected is not None:
            assert totals == expected, params


def test_orders_totals_stay_inside_a_viewers_accounts(tmp_path):
    client, e, auth = oidc_api(tmp_path)
    _seed(e)
    user, _ = login(client, auth, "viewer@example.test", "viewer")
    chii = KPI_GOLDEN[1][3]
    for role in ("viewer", "operator"):
        auth.update_user(user.user_id or 0, role=role, accounts=["CHIISTORE"])
        assert _orders_body(client, **MARCH_PARAMS)["totals"] == chii
        assert _orders_body(client, **MARCH_PARAMS, account="ALL")["totals"] == chii
        assert client.get("/api/v1/orders", params={**MARCH_PARAMS, "account": "EMLINHNOIY"}).status_code == 403


def _ids(client, **params) -> dict:
    response = client.get("/api/v1/orders/ids", params={**MARCH_PARAMS, **params})
    assert response.status_code == 200, response.text
    return response.json()


def test_order_ids_follow_the_orders_filter(tmp_path):
    client, _ = _seeded_api(tmp_path)
    # Newest order first, like the orders list.
    assert _ids(client) == {"ids": ["O6", "O4", "O3", "O2", "O5", "O1"], "total": 6, "limit": 500}
    assert _ids(client, account="CHIISTORE")["ids"] == ["O4", "O3", "O2", "O1"]
    assert _ids(client, status="ineligible")["ids"] == ["O2"]
    assert _ids(client, product_id="P1")["ids"] == ["O2", "O5", "O1"]
    assert _ids(client, shop_id=["SHOP1", "SHOP9"])["ids"] == ["O6", "O2", "O5", "O1"]
    assert _ids(client, search="Áo thun", product_id="P1")["ids"] == ["O2", "O5", "O1"]
    assert _ids(client, product_id="p1") == {"ids": [], "total": 0, "limit": 500}
    assert _ids(client, start="2026-12-01", end="2026-12-31") == {"ids": [], "total": 0, "limit": 500}
    for key in ("product_id", "shop_id"):
        assert client.get("/api/v1/orders/ids", params={key: "x" * 129}).status_code == 422


def test_order_ids_are_distinct(tmp_path):
    client, e = _seeded_api(tmp_path)
    # A second line of O1 and an EMLINHNOIY order that reuses the id O1: pasted ids name each order once.
    import_rows(e, filename="more.xlsx", file_bytes=b"more", account="CHIISTORE", rows=[
        raw_row(order="O1", sku="S9", order_date="08/03/2026 08:00:00"),
    ])
    import_rows(e, filename="more-em.xlsx", file_bytes=b"more-em", account="EMLINHNOIY", rows=[
        raw_row(order="O1", sku="S7", account="EMLINHNOIY", order_date="01/03/2026 08:00:00"),
    ])
    assert _orders_body(client, **MARCH_PARAMS)["total"] == 8
    assert _ids(client) == {"ids": ["O1", "O6", "O4", "O3", "O2", "O5"], "total": 6, "limit": 500}


def test_order_ids_stop_at_500_newest(tmp_path):
    client, e = api(tmp_path)
    rows = [
        raw_row(order=f"C{n:04d}", sku=f"S{n:04d}", order_date=f"10/03/2026 {n // 3600:02d}:{n // 60 % 60:02d}:{n % 60:02d}")
        for n in range(502)
    ]
    import_rows(e, filename="many.xlsx", file_bytes=b"many", account="CHIISTORE", rows=rows)
    body = _ids(client)
    assert (body["total"], body["limit"], len(body["ids"])) == (502, 500, 500)
    assert body["ids"] == [f"C{n:04d}" for n in range(501, 1, -1)]
    assert _ids(client, search="C000")["ids"] == [f"C{n:04d}" for n in range(9, -1, -1)]


def test_order_ids_stay_inside_a_viewers_accounts(tmp_path):
    client, e, auth = oidc_api(tmp_path)
    _seed(e)
    user, _ = login(client, auth, "viewer@example.test", "viewer")
    for role in ("viewer", "operator"):
        auth.update_user(user.user_id or 0, role=role, accounts=["CHIISTORE"])
        assert _ids(client)["ids"] == ["O4", "O3", "O2", "O1"]
        assert _ids(client, account="ALL", product_id="P1")["ids"] == ["O2", "O1"]
        assert _ids(client, product_id="P9") == {"ids": [], "total": 0, "limit": 500}
        for account in ("EMLINHNOIY", ["CHIISTORE", "EMLINHNOIY"]):
            assert client.get("/api/v1/orders/ids", params={**MARCH_PARAMS, "account": account}).status_code == 403


def test_totals_and_ids_are_the_same_on_sqlite_and_postgresql(backend_engine):
    e = backend_engine
    _seed(e)
    for accounts, (start, end), statuses, expected in KPI_GOLDEN:
        assert order_totals(e, accounts, start, end, statuses) == expected == _kpi(e, accounts, start, end, statuses)
    assert order_ids(e, ACCOUNTS, *MARCH) == (["O6", "O4", "O3", "O2", "O5", "O1"], 6)
    assert order_ids(e, ACCOUNTS, *MARCH, product_ids=["P1"], limit=2) == (["O2", "O5"], 3)
