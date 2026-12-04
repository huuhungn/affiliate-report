"""Write an export of COUNT one-line orders cloned from the first row of the e2e sample.

Usage: python tests/fixtures/make_many_orders_export.py OUTPUT.xlsx COUNT
Order n (from 1) is BULK-O{n:04d} with SKU BULK-S{n:04d}, placed n seconds after 08:00 on the
sample's day so a higher n is newer; every fifth order is ineligible. The orders e2e spec needs more orders than the 500-id copy cap, so the file is
generated at test time and the committed fixture stays the single sample.
"""
from __future__ import annotations

import sys
from pathlib import Path

import openpyxl

SAMPLE = Path(__file__).with_name("affiliate_orders_e2e-sample.xlsx")


def main(output: str, count: str) -> None:
    workbook = openpyxl.load_workbook(SAMPLE)
    sheet = workbook.active
    headers = [cell.value for cell in sheet[1]]
    template = [cell.value for cell in sheet[2]]
    sheet.delete_rows(2, sheet.max_row - 1)
    for n in range(1, int(count) + 1):
        row = dict(zip(headers, template))
        row["ID đơn hàng"] = f"BULK-O{n:04d}"
        row["ID SKU"] = f"BULK-S{n:04d}"
        row["Ngày đặt hàng"] = f"{str(row['Ngày đặt hàng']).split(' ', 1)[0]} 08:{n // 60:02d}:{n % 60:02d}"
        if n % 5 == 0:
            row["Trạng thái quyết toán đơn hàng"] = "Không đủ điều kiện"
        sheet.append([row[header] for header in headers])
    workbook.save(output)


if __name__ == "__main__":
    main(*sys.argv[1:3])
