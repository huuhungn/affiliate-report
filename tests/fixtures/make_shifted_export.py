"""Write a copy of the e2e sample export with its order dates moved to the given days.

Usage: python tests/fixtures/make_shifted_export.py OUTPUT.xlsx DD/MM/YYYY [DD/MM/YYYY ...]

Row n gets the n-th day, cycling, so one day moves every order to it.

The e2e coverage spec needs an account whose only file lies outside the viewed range; the
file is generated at test time so the committed fixture stays the single sample.
"""

from __future__ import annotations

import sys
from pathlib import Path

import openpyxl

SAMPLE = Path(__file__).with_name("affiliate_orders_e2e-sample.xlsx")
ORDER_DATE = "Ngày đặt hàng"


def main(output: str, *days: str) -> None:
    workbook = openpyxl.load_workbook(SAMPLE)
    sheet = workbook.active
    column = [cell.value for cell in sheet[1]].index(ORDER_DATE) + 1
    for index, (cell,) in enumerate(sheet.iter_rows(min_row=2, min_col=column, max_col=column)):
        # Keep the time of day; only the date moves.
        cell.value = f"{days[index % len(days)]} {str(cell.value).split(' ', 1)[1]}"
    workbook.save(output)


if __name__ == "__main__":
    main(*sys.argv[1:])
