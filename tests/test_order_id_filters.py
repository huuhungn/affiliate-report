from __future__ import annotations

from datetime import date, datetime
from io import BytesIO

import pandas as pd
from sqlalchemy import update

from affiliate_report.db import import_batches, import_rows
from affiliate_report.reports import analytics, count_orders, daily_report, data_range, orders, overview
from tests.test_api import api
from tests.test_imports import raw_row

ACCOUNTS = ["CHIISTORE", "EMLINHNOIY"]
MARCH = (date(2026, 3, 1), date(2026, 3, 31))


def _seed(e) -> None:
    import_rows(e, filename="chii.xlsx", file_bytes=b"chii", account="CHIISTORE", rows=[
        raw_row(order="O1", sku="S1", product="Áo thun", product_id="P1", shop="Shop A", shop_id="SHOP1", order_date="02/03/2026 08:00:00"),
        raw_row(
            order="O2", sku="S2", product="Áo thun", product_id="P1", shop="Shop A", shop_id="SHOP1",
            gmv="50.000", commission="5.000", status="Không đủ điều kiện", order_date="04/03/2026 08:00:00",
        ),
        # Its names contain P1's and SHOP1's names, so a substring search for those finds it too.
        raw_row(order="O3", sku="S3", product="Áo thun dài tay", product_id="P2", shop="Shop A Plus", shop_id="SHOP2", order_date="05/03/2026 08:00:00"),
        # No product or shop id: analytics groups it under "unknown".
        raw_row(order="O4", sku="S4", product="Hàng không mã", product_id="", shop="Shop không mã", shop_id="", order_date="06/03/2026 08:00:00"),
    ])
    import_rows(e, filename="em.xlsx", file_bytes=b"em", account="EMLINHNOIY", rows=[
        raw_row(order="O5", sku="S5", product="Áo thun", product_id="P1", shop="Shop A", shop_id="SHOP1", account="EMLINHNOIY", order_date="03/03/2026 08:00:00"),
        raw_row(order="O6", sku="S6", product="Quần jean", product_id="P9", shop="Shop B", shop_id="SHOP9", account="EMLINHNOIY", order_date="07/03/2026 08:00:00"),
    ])
    with e.begin() as conn:
        conn.execute(update(import_batches).values(created_at=datetime(2026, 12, 1, 1, 0)))


def _order_rows(df) -> list[tuple]:
    def text(value):
        return None if pd.isna(value) else value

    return [
        (row.account, row.order_id, text(row.product_id), text(row.shop_id), row.status, int(row.gmv), int(row.actual_commission))
        for row in df.itertuples(index=False)
    ]


def _snapshot(e) -> dict:
    start, end = MARCH
    result = analytics(e, ACCOUNTS, start, end, today=date(2026, 12, 2))
    return {
        "orders": _order_rows(orders(e, ACCOUNTS, start, end)),
        "count": count_orders(e, ACCOUNTS, start, end),
        "data_range": data_range(e, ACCOUNTS),
        "search": [row[1] for row in _order_rows(orders(e, ACCOUNTS, start, end, search="Áo thun"))],
        "search_count": count_orders(e, ACCOUNTS, start, end, search="Shop A"),
        "overview": overview(e, ACCOUNTS, start, end).to_dict("records"),
        "daily": [
            (str(row.day), row.account, int(row.orders), int(row.actual_gmv), int(row.actual_commission))
            for row in daily_report(e, ACCOUNTS, start, end).itertuples(index=False)
        ],
        "summary": result["summary"],
        "products": [(row["id"], row["label"], row["orders"], row["actual_commission"]) for row in result["products"]],
        "shops": [(row["id"], row["label"], row["orders"], row["actual_commission"]) for row in result["shops"]],
    }


def _seeded_api(tmp_path):
    client, e = api(tmp_path)
    _seed(e)
    return client, e


# Captured from main f4537b2 for the rows above, before the id filters existed: calls without
# product_id/shop_id must keep returning exactly this.
GOLDEN = {
    "orders": [
        ("EMLINHNOIY", "O6", "P9", "SHOP9", "settled", 100000, 20000),
        ("CHIISTORE", "O4", None, None, "settled", 100000, 20000),
        ("CHIISTORE", "O3", "P2", "SHOP2", "settled", 100000, 20000),
        ("CHIISTORE", "O2", "P1", "SHOP1", "ineligible", 50000, 0),
        ("EMLINHNOIY", "O5", "P1", "SHOP1", "settled", 100000, 20000),
        ("CHIISTORE", "O1", "P1", "SHOP1", "settled", 100000, 20000),
    ],
    "count": 6,
    "data_range": {"first_order_date": "2026-03-02", "last_order_date": "2026-03-07"},
    "search": ["O3", "O2", "O5", "O1"],
    "search_count": 4,
    "overview": [
        {
            "account": "CHIISTORE", "orders": 4, "order_lines": 4, "gmv": 350000, "units_sold": 8, "units_refunded": 4,
            "initial_commission": 75000, "cancelled_gmv": 50000, "cancelled_commission": 15000, "actual_gmv": 300000,
            "actual_commission": 60000, "final_received": 28000,
        },
        {
            "account": "EMLINHNOIY", "orders": 2, "order_lines": 2, "gmv": 200000, "units_sold": 4, "units_refunded": 2,
            "initial_commission": 40000, "cancelled_gmv": 0, "cancelled_commission": 0, "actual_gmv": 200000,
            "actual_commission": 40000, "final_received": 14000,
        },
        {
            "account": "ALL", "orders": 6, "order_lines": 6, "gmv": 550000, "units_sold": 12, "units_refunded": 6,
            "initial_commission": 115000, "cancelled_gmv": 50000, "cancelled_commission": 15000, "actual_gmv": 500000,
            "actual_commission": 100000, "final_received": 42000,
        },
    ],
    "daily": [
        ("2026-03-07", "ALL", 1, 100000, 20000),
        ("2026-03-07", "EMLINHNOIY", 1, 100000, 20000),
        ("2026-03-06", "ALL", 1, 100000, 20000),
        ("2026-03-06", "CHIISTORE", 1, 100000, 20000),
        ("2026-03-05", "ALL", 1, 100000, 20000),
        ("2026-03-05", "CHIISTORE", 1, 100000, 20000),
        ("2026-03-04", "ALL", 1, 0, 0),
        ("2026-03-04", "CHIISTORE", 1, 0, 0),
        ("2026-03-03", "ALL", 1, 100000, 20000),
        ("2026-03-03", "EMLINHNOIY", 1, 100000, 20000),
        ("2026-03-02", "ALL", 1, 100000, 20000),
        ("2026-03-02", "CHIISTORE", 1, 100000, 20000),
    ],
    "summary": {
        "orders": 6,
        "order_lines": 6,
        "gross_gmv": 550000,
        "actual_gmv": 500000,
        "initial_commission": 115000,
        "actual_commission": 100000,
        "final_received": 42000,
        "units_sold": 12,
        "units_refunded": 6,
        "effective_commission_rate": 0.2,
        "refund_rate": 0.5,
        "ineligible_rate": 1 / 6,
        "final_received_variance": -58000,
        "latest_order_date": "2026-03-07T08:00:00",
    },
    "products": [
        ("P1", "Áo thun", 3, 40000),
        ("P2", "Áo thun dài tay", 1, 20000),
        ("P9", "Quần jean", 1, 20000),
        ("unknown", "Hàng không mã", 1, 20000),
    ],
    "shops": [
        ("SHOP1", "Shop A", 3, 40000),
        ("SHOP2", "Shop A Plus", 1, 20000),
        ("SHOP9", "Shop B", 1, 20000),
        ("unknown", "Shop không mã", 1, 20000),
    ],
}


def test_reports_without_id_filters_match_main(tmp_path):
    _, e = _seeded_api(tmp_path)
    assert _snapshot(e) == GOLDEN


def test_orders_endpoints_without_id_filters_match_main(tmp_path):
    client, _ = _seeded_api(tmp_path)
    march = {"start": "2026-03-01", "end": "2026-03-31"}
    listed = client.get("/api/v1/orders", params=march).json()
    assert [item["order_id"] for item in listed["items"]] == [row[1] for row in GOLDEN["orders"]]
    assert listed["total"] == GOLDEN["count"] and listed["data_range"] is None
    searched = client.get("/api/v1/orders", params={**march, "search": "Shop A"}).json()
    assert searched["total"] == GOLDEN["search_count"]
    exported = pd.read_excel(BytesIO(client.get("/api/v1/orders/export.xlsx", params=march).content), dtype=str)
    assert exported["order_id"].tolist() == [row[1] for row in GOLDEN["orders"]]
