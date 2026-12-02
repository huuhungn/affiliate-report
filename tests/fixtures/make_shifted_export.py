"""Write a copy of the e2e sample export with every order date moved to one day.

Usage: python tests/fixtures/make_shifted_export.py OUTPUT.xlsx DD/MM/YYYY

The e2e coverage spec needs an account whose only file lies outside the viewed range; the
file is generated at test time so the committed fixture stays the single sample.
"""

from __future__ import annotations

import sys
from pathlib import Path

import openpyxl

SAMPLE = Path(__file__).with_name("affiliate_orders_e2e-sample.xlsx")
ORDER_DATE = "Ngày đặt hàng"


def main(output: str, day: str) -> None:
    workbook = openpyxl.load_workbook(SAMPLE)
    sheet = workbook.active
    column = [cell.value for cell in sheet[1]].index(ORDER_DATE) + 1
    for (cell,) in sheet.iter_rows(min_row=2, min_col=column, max_col=column):
        # Keep the time of day; only the date moves.
        cell.value = f"{day} {str(cell.value).split(' ', 1)[1]}"
    workbook.save(output)


if __name__ == "__main__":
    main(*sys.argv[1:3])
