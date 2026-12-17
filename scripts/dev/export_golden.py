"""Write the Python parser's result for a set of fixtures as golden JSON for the TypeScript engine.

Usage: python -m scripts.dev.export_golden [--out web/.engine-golden]

For every fixture workbook the output directory gets the xlsx itself and `<name>.json` with the file hash,
the filename verdict, and either the parsed rows and warnings or the error read_xlsx raised. The web test
`web/src/lib/engine/parser.test.mjs` parses the same bytes with the TypeScript port and deep-equals the two.

`fold-cases.json` holds sequences of those files imported through the real import path (read_xlsx + import_rows)
into a fresh SQLite database: current lines, the version history of every key and the per-batch import changes.
`web/src/lib/engine/fold.test.mjs` folds the same files with the TypeScript engine and deep-equals the result.
Undo cases use the "remaining-files" semantics (D1, "newest remaining file wins"): the reference replays only the
files that are not undone into a fresh database, which is what D1 means by definition. For those cases the
export also runs Python's real undo_import and records its result as `python_undo`; where D1 and Python agree
(no key left unchanged across the undone batch) the export asserts they are equal, and for the one case where
they differ it asserts that they differ, so the documented divergence cannot silently vanish.
`report-cases.json` holds databases built the same way (the fold sequences plus the tests/test_api.py scenarios) with their
accounts, display order and monthly targets, and every request the web client sends to the report endpoints (overview,
daily, monthly-kpi, analytics, order-hours, orders, order ids, imports) with each filter and sort combination, made
through the real FastAPI app with a frozen clock. Each entry keeps the query, the "now" it ran at, the status and the
JSON answer. `web/src/lib/engine/reports.test.mjs` runs the same requests through the TypeScript reports and deep-equals
the answers (money, counts and dates exactly, rates within 1e-9).
Parsed rows and `fold-cases.json` are deterministic; generated .xlsx bytes (and their file hashes) change per run because openpyxl stamps a creation time.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import math
import re
import shutil
import tempfile
import warnings
import zipfile
from datetime import date, datetime, time, timedelta, timezone
from io import BytesIO
from pathlib import Path
from typing import Any
from unittest import mock
from zoneinfo import ZoneInfo

import openpyxl
from fastapi.testclient import TestClient
from sqlalchemy import func, select, update

from affiliate_report import parser
from affiliate_report import reports as reports_module
from affiliate_report.accounts import create_account, list_accounts
from affiliate_report.api import create_app
from affiliate_report.db import get_engine, import_batches, import_rows, init_db, monthly_targets, order_line_versions
from affiliate_report.imports import import_changes, order_line_history, undo_confirmation_phrase, undo_import
from affiliate_report.kpi_definitions import KPI_DEFINITIONS, KPI_HELP

REPO = Path(__file__).resolve().parents[2]
FIXTURES = REPO / "tests" / "fixtures"
DEFAULT_OUT = REPO / "web" / ".engine-golden"
# Padded and lower-case on purpose: read_xlsx must strip and upper-case it.
ACCOUNT = " golden-acc "

# Fixtures whose Python error text comes from pandas or openpyxl and is not mirrored by the TypeScript port.
LIBRARY_MESSAGE_FIXTURES = {"affiliate_orders_corrupt-number.xlsx"}

# Names the filename verdict is checked on, besides the name of every fixture.
FILENAME_CASES = [
    "affiliate_orders.xlsx",
    "affiliate_orders_7674048855708600085.xlsx",
    "AFFILIATE_ORDERS_1.XLSX",
    "  affiliate_orders_1.xlsx\n",
    "0f8fad5b-d9cb-469f-a165-70867728950e_affiliate_orders_1.xlsx",
    "0F8FAD5B-D9CB-469F-A165-70867728950E_affiliate_orders_1.xlsx",
    "0f8fad5b-d9cb-469f-a165-7086772895_affiliate_orders_1.xlsx",
    "affiliate_orders_1.xls",
    "affiliate_orders_1.xlsx.txt",
    "my_affiliate_orders_1.xlsx",
    "affiliate_ordersſ.xlsx",
    "affiliate_orders\u2028x.xlsx",
    "affiliate_orders\nx.xlsx",
    "",
]

BASE = {
    "ID đơn hàng": "O-1", "ID SKU": "S-1", "Tên sản phẩm": "Áo thun", "ID sản phẩm": "P-1", "Giá": "199.000",
    "Số món bán ra": "2", "Số món đã hoàn tiền": "0", "Tên cửa hàng": "Shop", "Mã cửa hàng": "SH1",
    "Agency": "A", "Đơn vị tiền tệ": "VND", "Trạng thái quyết toán đơn hàng": "Đã quyết toán",
    "GMV": "398.000", "Hoa hồng tiêu chuẩn ước tính": "39.800", "Thưởng ước tính": "1.000",
    "Tổng số tiền nhận được cuối cùng": "39.800", "Ngày đặt hàng": "01/12/2026 10:15:30",
    "Ngày quyết toán hoa hồng": "05/12/2026 00:00:00",
}


def _row() -> list[Any]:
    cells = {header: "/" for header in parser.EXPECTED_HEADERS} | BASE
    return [cells[header] for header in parser.EXPECTED_HEADERS]


def _with(header: str, value: Any, order: str = "O-X") -> list[Any]:
    """The base row with one header set and a fresh order id."""
    cells = dict(zip(parser.EXPECTED_HEADERS, _row()))
    cells["ID đơn hàng"] = order
    cells[header] = value
    return [cells[h] for h in parser.EXPECTED_HEADERS]


def _save(rows: list[list[Any]], path: Path, headers: list[str] | None = None) -> None:
    workbook = openpyxl.Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet.append(headers or list(parser.EXPECTED_HEADERS))
    for row in rows:
        sheet.append(row)
    workbook.save(path)


def _synthetic_rows(path: Path) -> None:
    rows: list[list[Any]] = [_with("ID đơn hàng", "O-1")]
    # Same order and SKU as above, only a header the app never reads differs: the hash must differ.
    rows.append(_with("Agency", "B", "O-1"))
    rows.append(_with("ID SKU", None, "O-NOSKU"))  # rejected: no SKU
    # Numeric cells: pandas turns them into strings with no ".0", and repr() for fractions.
    numeric = _with("ID đơn hàng", 5551234567890123)
    numeric[parser.EXPECTED_HEADERS.index("ID SKU")] = 12345678901234567890
    numeric[parser.EXPECTED_HEADERS.index("Giá")] = 12.5
    numeric[parser.EXPECTED_HEADERS.index("GMV")] = 1000000
    numeric[parser.EXPECTED_HEADERS.index("Số món bán ra")] = 3.0
    numeric[parser.EXPECTED_HEADERS.index("Thưởng ước tính")] = -2500.75
    numeric[parser.EXPECTED_HEADERS.index("Tên sản phẩm")] = 1e-07
    numeric[parser.EXPECTED_HEADERS.index("Tên cửa hàng")] = 123456789.12345678
    numeric[parser.EXPECTED_HEADERS.index("Loại nội dung")] = 1e16
    numeric[parser.EXPECTED_HEADERS.index("Ngày quyết toán hoa hồng")] = None
    rows.append(numeric)
    rows.append(_with("Tên sản phẩm", True, "O-BOOL"))
    for index, text in enumerate([
        "2026-13-45", "30/02/2026 10:00:00", "31/04/2026 10:00:00", "29/02/2028 10:00:00", "29/02/2027 10:00:00",
        "01/01/2026 10:00:60", "01/01/2026 24:00:00", "01/01/0000 10:00:00", "01/01/0999 10:00:00",
        "1/2/2026 3:4:5", "01/12/2026", "01/12/2026 10:00:00 extra", "01/12/2026  10:00:00",
        "1\u0662/12/\u0662\u0660\u0662\u0666 1\u0660:3\u0660:4\u0665", "it's 1/2/2026", 'say "hi" \\ \x85', "😀 1/2/2026",
    ]):
        rows.append(_with("Ngày đặt hàng", text, f"O-DATE-{index}"))
    # Real Excel date cells arrive as str(datetime), which is not dd/mm/yyyy: rejected with that text.
    rows.append(_with("Ngày đặt hàng", datetime(2026, 12, 1, 10, 0, 0), "O-XL-DT"))
    rows.append(_with("Ngày đặt hàng", datetime(2026, 12, 1, 10, 0, 0, 500000), "O-XL-MS"))
    rows.append(_with("Ngày quyết toán hoa hồng", date(2026, 12, 1), "O-XL-D"))
    rows.append(_with("Ngày quyết toán hoa hồng", time(10, 5), "O-XL-T"))
    for index, text in enumerate([
        "abc", "1,234 VND", "₫ -5,000", "--5", "\u0663\u0664\u0665", "1.5", "   ", "/", "-0", "9007199254740991", "12-34",
        "+7", 1.5, -0.4, True, "VND", "٣x٤",
    ]):
        rows.append(_with("Giá", text, f"O-INT-{index}"))
    for index, text in enumerate(["ĐÃ QUYẾT TOÁN", "  Awaiting Payment  ", "AwaitingPayment", "Chờ Xử Lý", "weird", "", None, "İneligible", "SETTLED"]):
        rows.append(_with("Trạng thái quyết toán đơn hàng", text, f"O-STATUS-{index}"))
    # Python's strip() removes \x85 and keeps \ufeff; JavaScript's trim() does the opposite.
    rows.append(_with("ID đơn hàng", "\x85O-NEL\x85"))
    rows.append(_with("ID đơn hàng", "\xa0O-NBSP\u3000"))
    rows.append(_with("Tên cửa hàng", "\ufeffShop\u2003", "O-BOM"))
    rows.append(_with("Tên sản phẩm", "😀 Áo\u0301 \u202eRTL\t\"quoted\" \\ 'single'\nline2 <&>", "O-TEXT"))
    rows.append(_with("Tên sản phẩm", "  keep  inner   spaces  ", "O-SPACES"))
    rows.append([None] * len(parser.EXPECTED_HEADERS))  # blank row in the middle: rejected
    rows.append(_with("ID đơn hàng", "O-LAST"))
    rows[-1] = rows[-1] + [None] * 2 + ["extra column"]  # a cell past the header makes an "Unnamed" column
    rows.append([""] * 3)  # trailing rows of empty strings are dropped
    rows.append([None] * 3)
    _save(rows, path)


def _synthetic_headers(path: Path) -> None:
    aliases = list(parser.HEADER_ALIASES)
    headers = [h for h in parser.EXPECTED_HEADERS if h not in {"IVA ước tính", "cedular_tax"}]
    headers[headers.index("PIT ước tính")] = aliases[0]
    headers[headers.index("ISR ước tính")] = aliases[1]
    # Canonical "Thuế - ISR" is present, so this alias must stay an unknown column.
    headers += [aliases[3], "Agency", "", "Ghi chú", "Ghi chú"]
    rows = []
    for index in range(2):
        cells = dict(zip(parser.EXPECTED_HEADERS, _row()))
        cells["ID đơn hàng"] = f"O-H{index}"
        cells[aliases[0]] = "1.000"
        cells[aliases[1]] = "2.000"
        cells[aliases[3]] = "3.000"
        row = [cells.get(h) for h in headers[:-5]]
        rows.append(row + ["999", f"dup agency {index}", "no header", "note", "note 2"])
    _save(rows, path, headers)


def _read_parts(source: Path) -> dict[str, str]:
    with zipfile.ZipFile(source) as archive:
        return {name: archive.read(name).decode("utf-8") for name in archive.namelist()}


def _write_parts(parts: dict[str, str], target: Path) -> None:
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, text in parts.items():
            info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, text)


SHEET = "xl/worksheets/sheet1.xml"
INLINE_CELL = re.compile(r'<c r="([A-Z]+\d+)" t="inlineStr"><is><t(?: [^>]*)?>(.*?)</t></is></c>', re.S)


def _share_strings(source: Path, target: Path) -> None:
    """Rewrite inline strings as shared strings, the layout Excel saves (openpyxl writes inline ones)."""
    parts = _read_parts(source)
    strings: list[str] = []

    def share(match: re.Match[str]) -> str:
        if match[2] not in strings:
            strings.append(match[2])
        return f'<c r="{match[1]}" t="s"><v>{strings.index(match[2])}</v></c>'

    parts[SHEET] = INLINE_CELL.sub(share, parts[SHEET])
    items = "".join(f'<si><t xml:space="preserve">{text}</t></si>' for text in strings)
    parts["xl/sharedStrings.xml"] = (
        f'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="{len(strings)}" '
        f'uniqueCount="{len(strings)}">{items}</sst>'
    )
    parts["[Content_Types].xml"] = parts["[Content_Types].xml"].replace(
        "</Types>",
        '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml" /></Types>',
    )
    parts["xl/_rels/workbook.xml.rels"] = parts["xl/_rels/workbook.xml.rels"].replace(
        "</Relationships>",
        '<Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml" Id="rId9" /></Relationships>',
    )
    _write_parts(parts, target)


def _tiktok_cells(source: Path, target: Path) -> None:
    """Rewrite inline strings the way real TikTok exports store them: t="str" cells with the text in <v>
    (an empty text is an empty cell) and a one-cell <dimension ref="A1">."""
    parts = _read_parts(source)
    parts[SHEET] = INLINE_CELL.sub(
        lambda m: f'<c r="{m[1]}" t="str">' + (f"<v>{m[2]}</v>" if m[2] else "") + "</c>", parts[SHEET],
    )
    parts[SHEET] = re.sub(r"<dimension ref=\"[^\"]*\" ?/>", '<dimension ref="A1"></dimension>', parts[SHEET])
    assert 't="str"' in parts[SHEET] and 'ref="A1"' in parts[SHEET]
    _write_parts(parts, target)


def _corrupt_number(source: Path, target: Path) -> None:
    """Make the first numeric cell hold text no number parser accepts."""
    parts = _read_parts(source)
    parts[SHEET], count = re.subn(r'(<c r="[A-Z]+\d+" t="n"><v>)[^<]*', r"\1Infinity", parts[SHEET], count=1)
    assert count == 1
    _write_parts(parts, target)


def _constants_rows(path: Path) -> None:
    """Every alias column, every status text, every integer column and both date columns carry a real value."""
    renamed = {canonical: alias for alias, canonical in parser.HEADER_ALIASES.items()}
    headers = [renamed.get(h, h) for h in parser.EXPECTED_HEADERS]
    base = dict(zip(parser.EXPECTED_HEADERS, _row()))

    def row(order: str, overrides: dict[str, Any]) -> list[Any]:
        values = base | {"ID đơn hàng": order} | overrides
        return [values[h] for h in parser.EXPECTED_HEADERS]  # canonical order, matching the alias headers

    ordered = sorted(parser.INT_FIELDS, key=parser.EXPECTED_HEADERS.index)
    rows = [row("O-ALLINTS", {h: f"{1000 + 37 * i:,}".replace(",", ".") for i, h in enumerate(ordered)})]
    # One row per alias column; the other tax columns stay "/".
    for i, canonical in enumerate(parser.HEADER_ALIASES.values()):
        rows.append(row(f"O-ALIAS-{i}", {canonical: f"{7 + i},500"}))
    for i, key in enumerate(parser.STATUS_MAP):
        rows.append(row(f"O-STATUS-{i}", {"Trạng thái quyết toán đơn hàng": key}))
        rows.append(row(f"O-STATUS-{i}-UP", {"Trạng thái quyết toán đơn hàng": f"  {key.upper()} "}))
    rows.append(row("O-DATES", {"Ngày đặt hàng": "31/12/2026 23:59:59", "Ngày quyết toán hoa hồng": "01/01/2027 00:00:00"}))
    _save(rows, path, headers)


def _missing_headers(path: Path) -> None:
    gone = {"GMV", "Giá", "ID SKU", "Tên sản phẩm", "Agency", "Thuế - PIT"}
    headers = [h for h in parser.EXPECTED_HEADERS if h not in gone]
    _save([[v for h, v in zip(parser.EXPECTED_HEADERS, _row()) if h not in gone]], path, headers)


def _over_limit(path: Path) -> None:
    """One data row past MAX_IMPORT_ROWS; write-only mode keeps the generation fast."""
    workbook = openpyxl.Workbook(write_only=True)
    sheet = workbook.create_sheet()
    sheet.append(list(parser.EXPECTED_HEADERS))
    width = len(parser.EXPECTED_HEADERS)
    for n in range(parser.MAX_IMPORT_ROWS + 1):
        sheet.append([f"O{n}", f"S{n}"] + [None] * (width - 2))
    workbook.save(path)


def _script(name: str):
    spec = importlib.util.spec_from_file_location(name, FIXTURES / f"{name}.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _plain(value: Any) -> Any:
    if isinstance(value, datetime):
        return str(value)  # the same text json.dumps(default=str) hashes
    if isinstance(value, float) and math.isnan(value):
        return {"$nan": True}
    if isinstance(value, dict):
        return {key: _plain(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_plain(item) for item in value]
    return value


def _golden(path: Path) -> dict[str, Any]:
    data = path.read_bytes()
    record: dict[str, Any] = {
        "fixture": path.name,
        "account": ACCOUNT,
        "filename_valid": parser.is_valid_export_filename(path.name),
        "file_sha256": parser.file_sha256(data),
        "bytes": len(data),
        "error": None,
        "warnings": [],
        "rows": [],
    }
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            record["rows"] = _plain(parser.read_xlsx(BytesIO(data), ACCOUNT))
        except Exception as exc:  # noqa: BLE001 - unreadable files raise library errors the oracle records
            # api.py shows only a ValueError's text to the user, and only parser.py's own text is ours to match.
            record["error"] = {
                "type": type(exc).__name__,
                "message": str(exc),
                "compare_message": isinstance(exc, ValueError) and path.name not in LIBRARY_MESSAGE_FIXTURES,
            }
    record["warnings"] = [str(w.message) for w in caught if str(w.message).startswith(("Thiếu", "Bỏ qua"))]
    return record


# ---- Fold sequences ---------------------------------------------------------------------------------

SEQ = "affiliate_orders_seq-"


def _order_cells(order: str, **changes: Any) -> list[Any]:
    """The base row for one order id with some cells replaced (`changes` is keyed by header)."""
    cells = dict(zip(parser.EXPECTED_HEADERS, _row())) | {"ID đơn hàng": order} | changes
    return [cells[h] for h in parser.EXPECTED_HEADERS]


GMV, COMMISSION, STATUS = "GMV", "Hoa hồng tiêu chuẩn ước tính", "Trạng thái quyết toán đơn hàng"


def _seq_fixtures(work: Path) -> None:
    """Small overlapping exports: a window of orders per file, some rows changed, some changed back."""
    def order(n: int, **changes: Any) -> list[Any]:
        return _order_cells(f"O-{n:02d}", **changes)

    def b(n: int) -> list[Any]:  # the second version of an order: more GMV
        return order(n, **{GMV: "500.000", COMMISSION: "50.000"})

    def c(n: int) -> list[Any]:  # a third, distinct version
        return order(n, **{GMV: "650.000", COMMISSION: "65.000"})

    files = {
        "a": [order(n) for n in range(1, 9)],
        "b": [b(5), b(6), order(7, **{STATUS: "Chờ xử lý"}), order(8), *[order(n) for n in range(9, 13)]],
        # 5 and 6 go back to the first version (A, B, A), 7 is ineligible, 9 changes.
        "c": [*[order(n) for n in range(1, 7)], order(7, **{STATUS: "Đã hủy"}), order(8), order(9, **{GMV: "700.000"}),
              *[order(n) for n in range(10, 13)]],
        # Every row differs from a, b and c, so undoing b leaves no unchanged gap.
        "d": [c(5), c(6), order(7, **{STATUS: "Không đủ điều kiện"}), order(8), *[c(n) for n in range(9, 13)]],
        "e": [order(1, **{GMV: "111.000"}), order(2), order(3, **{STATUS: "Chờ xử lý"}), *[order(n) for n in range(4, 9)]],
        # The D1 fixture: K goes A, B, B; every file also carries an order of its own so the bytes differ.
        # Four keys carried twice with different content: import_rows rejects the whole file.
        "collision": [*[order(n) for n in range(1, 5)], *[b(n) for n in range(1, 5)]],
        "k1": [order(20), order(21)],
        "k2": [b(20), order(22)],
        "k3": [b(20), order(23)],
    }
    for name, rows in files.items():
        _save(rows, work / f"{SEQ}{name}.xlsx")


def _step(step_id: str, name: str, account: str, order: int) -> dict[str, Any]:
    file = name if name.endswith(".xlsx") else f"{SEQ}{name}.xlsx"
    return {"id": step_id, "file": file, "account": account, "order": order}


def _steps(account: str, *names: str, order: int = 1000) -> list[dict[str, Any]]:
    return [_step(f"b{i}", name, account, order * i) for i, name in enumerate(names, start=1)]


# Each case: steps (the fold input), the batches undone (the reference replays the others), and whether Python's
# real undo is expected to agree with the replay (None: no undo in the case).
FOLD_CASES: list[dict[str, Any]] = [
    {"name": "fixtures-overlap", "undone": [], "agree": None, "steps": [
        _step("b1", "affiliate_orders_e2e-sample.xlsx", "ACC1", 1000),
        _step("b2", "affiliate_orders_generated-shifted.xlsx", "ACC1", 2000),
        _step("b3", "affiliate_orders_e2e-sample.xlsx", "ACC1", 3000),  # exact re-import: a duplicate, no batch
        _step("b4", "affiliate_orders_generated-many.xlsx", "ACC1", 4000),
        _step("b5", "affiliate_orders_e2e-hours.xlsx", "ACC1", 5000),
        _step("b6", "affiliate_orders_e2e-ids.xlsx", "ACC1", 6000),
    ]},
    {"name": "synthetic-overlap", "undone": [], "agree": None, "steps": _steps("ACC1", "a", "b", "c")},
    {"name": "exact-reimport", "undone": [], "agree": None, "steps": _steps("ACC1", "a", "a", "b", "b")},
    {"name": "changed-reexport", "undone": [], "agree": None, "steps": _steps("ACC1", "a", "e", "b")},
    {"name": "multi-account", "undone": [], "agree": None, "steps": [
        _step("b1", "a", "ACC1", 1000), _step("b2", "b", "SARAH.REIGN", 2000), _step("b3", "b", "ACC1", 3000),
        _step("b4", "a", "SARAH.REIGN", 4000), _step("b5", "c", "ACC1", 5000), _step("b6", "c", "SARAH.REIGN", 6000),
    ]},
    # Equal orders break ties by batch id, whatever order the steps are listed in.
    {"name": "equal-order", "undone": [], "agree": None, "steps": [
        _step("b3", "c", "ACC1", 5000), _step("b1", "a", "ACC1", 5000), _step("b2", "b", "ACC1", 5000)]},
    # b3 was migrated late: its order lies between b1 and b2.
    {"name": "late-migrated", "undone": [], "agree": None, "steps": [
        _step("b1", "a", "ACC1", 1000), _step("b2", "b", "ACC1", 3000), _step("b3", "c", "ACC1", 2000)]},
    {"name": "d1-undo-gap", "undone": ["b2"], "agree": False, "steps": _steps("ACC1", "k1", "k2", "k3")},
    {"name": "undo-middle-agree", "undone": ["b2"], "agree": True, "steps": _steps("ACC1", "a", "b", "d")},
    {"name": "undo-newest-agree", "undone": ["b3"], "agree": True, "steps": _steps("ACC1", "a", "b", "d")},
]

ROW_FIELDS = (
    "order_id", "sku_id", "product_id", "product_name", "shop_id", "shop_name", "content_type", "content_id",
    "order_type", "commission_type", "currency", "status", "order_date", "settlement_date", "gmv", "units_sold",
    "units_refunded", "estimated_commission", "final_received",
)
HISTORY_FIELDS = (
    "account", "order_id", "sku_id", "status", "gmv", "units_sold", "units_refunded", "estimated_commission",
    "final_received", "order_date", "settlement_date",
)


def _text(value: Any) -> Any:
    return str(value) if isinstance(value, datetime) else value


def _state(engine: Any, ids: dict[int, str]) -> dict[str, Any]:
    """Current lines, the history of every key (newest first, as order_line_history returns it) and every
    remaining batch's import changes, all keyed by step id."""
    with engine.connect() as conn:
        versions = list(conn.execute(select(order_line_versions).order_by(
            order_line_versions.c.business_key, order_line_versions.c.version)).mappings())
        batch_ids = [row[0] for row in conn.exec_driver_sql("SELECT id FROM import_batches ORDER BY id")]
    hashes = {(row["business_key"], row["version"]): row["normalized_hash"] for row in versions}
    current = [
        {"business_key": row["business_key"], "h": row["normalized_hash"], **{f: _text(row[f]) for f in ROW_FIELDS}}
        for row in versions if row["is_current"]
    ]
    history: dict[str, list[dict[str, Any]]] = {}
    for key in sorted({row["business_key"] for row in versions}):
        history[key] = [
            {
                "version": item["version"], "is_current": bool(item["is_current"]), "batch": ids[item["batch_id"]],
                "h": hashes[(key, item["version"])], **{f: _text(item[f]) for f in HISTORY_FIELDS},
            }
            for item in order_line_history(engine, key)
        ]
    changes = {}
    for batch_id in batch_ids:
        change = import_changes(engine, batch_id)
        for name in ("batch_id", "account", "filename", "created_at"):
            del change[name]
        changes[ids[batch_id]] = change
    return {"current": current, "history": history, "changes": changes}


def _stamp(engine: Any, batch_id: int, order_ms: int) -> None:
    """Give a batch and the versions it wrote the import time its step names (naive UTC, whole seconds)."""
    created = datetime.fromtimestamp(order_ms / 1000, timezone.utc).replace(tzinfo=None, microsecond=0)
    with engine.begin() as conn:
        conn.execute(update(import_batches).where(import_batches.c.id == batch_id).values(created_at=created))
        conn.execute(update(order_line_versions).where(order_line_versions.c.batch_id == batch_id).values(created_at=created))


def _import_steps(
    engine: Any, work: Path, steps: list[dict[str, Any]], skipped: set[str] | frozenset[str] = frozenset(), stamp: bool = False,
) -> tuple[dict[int, str], list[str]]:
    """Import the steps oldest first (by order, then id) through the real import path: batch id -> step id, and the
    steps that were exact re-imports. With `stamp` the batches carry the import time their `order` (epoch ms) names."""
    ids: dict[int, str] = {}
    duplicates: list[str] = []
    for step in sorted(steps, key=lambda s: (s["order"], s["id"])):
        if step["id"] in skipped:
            continue
        data = (work / step["file"]).read_bytes()
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            rows = parser.read_xlsx(BytesIO(data), step["account"])
        result = import_rows(
            engine, filename=step["file"], file_bytes=data, account=step["account"], rows=rows,
            uploaded_by_label=step.get("label"),
        )
        if result["duplicate"]:
            duplicates.append(step["id"])
            continue
        ids[result["batch_id"]] = step["id"]
        if stamp:
            _stamp(engine, result["batch_id"], step["order"])
    return ids, duplicates


def _replay(work: Path, steps: list[dict[str, Any]], undone: tuple[str, ...] = (), python_undo: bool = False) -> dict[str, Any]:
    """Import the steps oldest first (by order, then id) into a fresh database through the real import path.

    By default the undone steps are skipped, which is the D1 reference ("remaining-files"). With python_undo
    every step is imported and the undone ones are then removed with Python's own undo_import."""
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as scratch:
        engine = get_engine("sqlite:///" + (Path(scratch) / "reference.db").as_posix())
        try:
            init_db(engine)
            ids, duplicates = _import_steps(engine, work, steps, set() if python_undo else set(undone))
            if python_undo:
                by_step = {step_id: batch_id for batch_id, step_id in ids.items()}
                for step_id in undone:
                    undo_import(engine, by_step[step_id], undo_confirmation_phrase(by_step[step_id]))
                    del ids[by_step[step_id]]
            return _state(engine, ids) | {"duplicates": duplicates}
        finally:
            engine.dispose()


def _comparable(state: dict[str, Any]) -> dict[str, Any]:
    """A state without what a real undo legitimately changes: version numbers keep gaps and the undone-predecessor
    count is non-zero, while the replay numbers versions densely."""
    history = {key: [{k: v for k, v in item.items() if k != "version"} for item in items] for key, items in state["history"].items()}
    changes = {step: {k: v for k, v in change.items() if k != "lines_with_undone_predecessor"} for step, change in state["changes"].items()}
    return {"current": state["current"], "history": history, "changes": changes}


def _rejected_files(work: Path) -> list[dict[str, Any]]:
    """Files import_rows refuses with a ValueError, and its message."""
    rejected = []
    for name in ("collision",):
        file, account = f"{SEQ}{name}.xlsx", "ACC1"
        data = (work / file).read_bytes()
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as scratch:
            engine = get_engine("sqlite:///" + (Path(scratch) / "reference.db").as_posix())
            try:
                init_db(engine)
                try:
                    import_rows(engine, filename=file, file_bytes=data, account=account, rows=parser.read_xlsx(BytesIO(data), account))
                except ValueError as exc:
                    rejected.append({"file": file, "account": account, "message": str(exc)})
                else:
                    raise SystemExit(f"{file} was expected to be rejected by import_rows")
            finally:
                engine.dispose()
    return rejected


def _fold_cases(work: Path) -> list[dict[str, Any]]:
    cases = []
    for case in FOLD_CASES:
        undone = tuple(case["undone"])
        record = {k: case[k] for k in ("name", "steps", "undone", "agree")}
        record["expected"] = _replay(work, case["steps"], undone)
        record["python_undo"] = None
        if undone:
            real = _replay(work, case["steps"], undone, python_undo=True)
            same = _comparable(real) == _comparable(record["expected"])
            if same != case["agree"]:
                raise SystemExit(f"fold case {case['name']}: Python's undo and the remaining-files replay "
                                 f"{'differ' if case['agree'] else 'agree'}, the case says the opposite")
            record["python_undo"] = real
        cases.append(record)
    return cases


# ---- Report cases -----------------------------------------------------------------------------------
# Each case builds a SQLite database through the real import path (read_xlsx + import_rows), stamps deterministic import
# times, sets accounts and targets, then asks the real FastAPI app (TestClient, as tests/test_api.py does) for every
# request and records the response, error statuses included. "Now" is frozen per request, so analytics reads a fixed
# "today". The case also records the batch list and the settings the TypeScript reports take as input.

REPORT_BASE_MS = int(datetime(2026, 11, 30, tzinfo=timezone.utc).timestamp() * 1000)
SORT_COLUMNS = (
    "account", "order_id", "sku_id", "product_name", "shop_name", "status", "order_date", "units_sold", "units_refunded",
    "gmv", "estimated_commission", "final_received",
)


def _api_cells(**updates: Any) -> list[Any]:
    """tests/test_api.py raw_export_row: a settled Vietnamese order of 2026-03-01, with some headers replaced."""
    cells = {header: "/" for header in parser.EXPECTED_HEADERS} | {
        "ID đơn hàng": "O1", "ID SKU": "S1", "Tên sản phẩm": "Sản phẩm", "Trạng thái quyết toán đơn hàng": "Đã quyết toán",
        "GMV": "100.000", "Số món bán ra": "2", "Số món đã hoàn tiền": "1", "Tên cửa hàng": "Shop A",
        "Tổng số tiền nhận được cuối cùng": "7.000", "Hoa hồng tiêu chuẩn ước tính": "10.000",
        "Hoa hồng Quảng cáo cửa hàng ước tính": "1.000", "Thưởng ước tính": "2.000",
        "Thưởng ước tính của đối tác liên kết": "3.000", "Ước tính phần chia doanh thu": "4.000",
        "Ngày đặt hàng": "01/03/2026 08:00:00",
    } | updates
    return [cells[header] for header in parser.EXPECTED_HEADERS]


def _dated(n: int, day: str, **changes: Any) -> list[Any]:
    return _api_cells(**{"ID đơn hàng": f"O{n}", "ID SKU": f"S{n}", "Ngày đặt hàng": f"{day} 10:00:00"}, **changes)


def _report_fixtures(work: Path) -> None:
    """Small exports for the cases that follow tests/test_api.py, and ones that reach the quality and hour reports."""
    def save(name: str, rows: list[list[Any]]) -> None:
        _save(rows, work / f"affiliate_orders_rpt-{name}.xlsx")

    save("one", [_api_cells()])
    save("pages", [_api_cells(**{"ID đơn hàng": f"O{n}", "ID SKU": f"S{n}"}) for n in range(3)])
    save("sorts", [_api_cells(**{"ID đơn hàng": f"O{n}", "ID SKU": f"S{n}", "GMV": gmv}) for n, gmv in ((1, "300.000"), (2, "100.000"), (3, "200.000"))])
    save("two-months", [_dated(n, day) for n, day in enumerate(["20/07/2026", "25/07/2026", "05/08/2026"])])
    save("july", [_dated(1, "20/07/2026")])
    save("gap", [_dated(n, day) for n, day in enumerate(["20/07/2026", "05/08/2026"])])
    save("content", [_api_cells(**{"ID đơn hàng": f"O{n}", "ID SKU": f"S{n}", "Id nội dung": f"C-{c}", "Loại nội dung": "Video"}) for n, c in ((1, "AAA"), (2, "BBB"))])
    status = "Trạng thái quyết toán đơn hàng"
    settled = {"Ngày quyết toán hoa hồng": "20/12/2026 00:00:00"}
    # Pending lines 0, 7, 8, 14, 15, 30 and 31 days before 2026-12-17 fill every aging bucket.
    ages = [(0, "17/12/2026"), (7, "10/12/2026"), (8, "09/12/2026"), (14, "03/12/2026"), (15, "02/12/2026"), (30, "17/11/2026"), (31, "16/11/2026")]
    save("quality", [
        _dated(1, "01/12/2026", **settled),
        _dated(2, "02/12/2026", **{"Ngày quyết toán hoa hồng": "01/12/2026 09:00:00"}),  # settled before it was ordered
        _dated(3, "03/12/2026"),  # settled, no settlement date
        _dated(4, "04/12/2026", **{status: "Đã hủy"}),
        _dated(5, "05/12/2026", **{status: "Không đủ điều kiện", "GMV": "50.000"}),
        _dated(6, "06/12/2026", **{status: "weird"}),
        _dated(7, "07/12/2026", **{"Đơn vị tiền tệ": "USD"}),
        _dated(8, "08/12/2026", **{"Đơn vị tiền tệ": "vnd"}),
        _dated(9, "09/12/2026", **{"Tổng số tiền nhận được cuối cùng": "/"}),
        *[_dated(20 + i, day, **{status: "Chờ xử lý"}) for i, (_, day) in enumerate(ages)],
        _api_cells(**{"ID đơn hàng": "O40", "ID SKU": "S40", "Ngày đặt hàng": "/", status: "Chờ xử lý"}),  # no order date
        _api_cells(**{"ID đơn hàng": "O41", "ID SKU": None}),  # rejected: no SKU
    ])
    # One order with lines at three times (the earliest places it), edge hours, a Sunday, and an order without a date.
    def at(n: int, sku: str, stamp: str, **changes: Any) -> list[Any]:
        return _api_cells(**{"ID đơn hàng": f"H{n}", "ID SKU": sku, "Ngày đặt hàng": stamp}, **changes)

    save("hours", [
        at(1, "A", "07/12/2026 14:20:00"), at(1, "B", "07/12/2026 09:05:00"), at(1, "C", "07/12/2026 23:59:59", **{status: "Đã hủy"}),
        at(2, "A", "08/12/2026 00:00:00"), at(3, "A", "13/12/2026 23:30:00"), at(4, "A", "14/12/2026 00:15:00"),
        at(5, "A", "/"), at(5, "B", "/", **{status: "Không đủ điều kiện"}),
        at(6, "A", "09/12/2026 09:59:59"), at(7, "A", "09/12/2026 10:00:00"),
    ])
    # Edges: one order with a dated and an undated line (the undated commission goes to the dated cell), a settlement 12 hours
    # before its order (floors to -1 day, kept out of the lag median), a week across New Year, and the days around Feb 29.
    def edge(n: int, sku: str, stamp: str, **changes: Any) -> list[Any]:
        return _api_cells(**{"ID đơn hàng": f"E{n}", "ID SKU": sku, "Ngày đặt hàng": stamp}, **changes)

    save("edges", [
        edge(1, "A", "10/12/2026 11:00:00"), edge(1, "B", "/", **{"Hoa hồng tiêu chuẩn ước tính": "50.000"}),
        edge(2, "A", "11/12/2026 20:00:00", **{"Ngày quyết toán hoa hồng": "11/12/2026 08:00:00"}),
        edge(3, "A", "29/12/2026 10:00:00"), edge(4, "A", "01/01/2027 10:00:00"), edge(5, "A", "03/01/2027 23:59:59"),
        edge(6, "A", "04/01/2027 00:00:00"), edge(7, "A", "01/03/2027 08:00:00"),
        edge(8, "A", "28/02/2028 08:00:00"), edge(9, "A", "29/02/2028 08:00:00"), edge(10, "A", "01/03/2028 08:00:00"),
    ])
    # The extreme dates every supported pandas can hold: the nanosecond range of the Android pins is 1677-09-21 00:12:43 to
    # 2262-04-11 23:47:16 (the first day of the month must fit too), and a year below 1000 is formatted differently per platform.
    save("extremes", [
        edge(1, "A", "15/06/1700 10:00:00"), edge(2, "A", "15/10/1677 10:00:00"), edge(3, "A", "01/03/1900 10:00:00"),
        edge(4, "A", "11/04/2262 10:00:00"), edge(5, "A", "20/05/2250 10:00:00"),
        edge(6, "A", "20/12/2026 10:00:00", **{"Ngày quyết toán hoa hồng": "01/01/1800 00:00:00", status: "Chờ xử lý"}),
        edge(7, "A", "20/12/2026 11:00:00", **{"Ngày quyết toán hoa hồng": "01/01/2200 00:00:00"}),
    ])
    # K goes A -> B -> A and X is new in the last file, placed before K: with equal sort values the table order follows the
    # order the versions were created in, which compaction has to keep.
    def tie(order: str, gmv: str) -> list[Any]:
        return _api_cells(**{"ID đơn hàng": order, "ID SKU": "S1", "GMV": gmv})

    save("tie-a", [tie("K1", "100.000")])
    save("tie-b", [tie("K1", "200.000")])
    save("tie-c", [tie("X1", "300.000"), tie("K1", "100.000")])
    save("inactive", [_api_cells(**{"ID đơn hàng": f"I{n}", "ID SKU": f"S{n}"}) for n in range(3)])
    save("accents", [
        _api_cells(**{"ID đơn hàng": "A1", "ID SKU": "S1", "Tên sản phẩm": "Áo thun nam", "ID sản phẩm": "P1", "Mã cửa hàng": "SH1"}),
        _api_cells(**{"ID đơn hàng": "A2", "ID SKU": "S2", "Tên sản phẩm": "ÁO KHOÁC", "ID sản phẩm": "P2", "Mã cửa hàng": "SH1"}),
        _api_cells(**{"ID đơn hàng": "A3", "ID SKU": "S3", "Tên sản phẩm": "100% cotton_new", "ID sản phẩm": "P3,P4", "Mã cửa hàng": "SH2"}),
        _api_cells(**{"ID đơn hàng": "a_4", "ID SKU": "S4", "Tên sản phẩm": "Back\\slash", "ID sản phẩm": "P4", "Mã cửa hàng": "SH2"}),
    ])


NOW_NOON = 5  # 12:00 in Asia/Bangkok
NOW_EDGE = (17, 30)  # 00:30 of the next day in Asia/Bangkok, still the same UTC day


def _instant(day: date, hour: int = NOW_NOON, minute: int = 0) -> int:
    return int(datetime(day.year, day.month, day.day, hour, minute, tzinfo=timezone.utc).timestamp() * 1000)


def _spec(name: str, steps: list[dict[str, Any]], **options: Any) -> dict[str, Any]:
    return {"name": name, "steps": steps, "undone": [], "targets": [], "accounts": None, "requests": None, "standard": True, **options}


def _api_step(step_id: str, name: str, account: str, day: str = "2026-03-02") -> dict[str, Any]:
    ms = _instant(date.fromisoformat(day), 9, 30)
    return _step(step_id, f"affiliate_orders_rpt-{name}.xlsx", account, ms)


def _report_specs() -> list[dict[str, Any]]:
    specs = []
    for case in FOLD_CASES:
        steps = [{**step, "order": REPORT_BASE_MS + step["order"]} for step in case["steps"]]
        steps[0]["label"] = "Phone A"
        specs.append(_spec(f"fold-{case['name']}", steps, undone=case["undone"], targets="auto"))
    march = {"start": "2026-03-01", "end": "2026-03-31"}
    scope = {"account": "CHIISTORE", "start": "2026-07-13", "end": "2026-08-11"}
    kpi, an, daily = "/api/v1/monthly-kpi", "/api/v1/analytics", "/api/v1/daily"
    three = ["CHIISTORE", "EMLINHNOIY", "THAOBRA"]
    only_chii = [("CHIISTORE", True), ("EMLINHNOIY", False), ("THAOBRA", False)]

    def named(name: str, targets: list[tuple[str, str, int]], active: list[tuple[str, bool]], params: list[dict[str, Any]]) -> dict[str, Any]:
        requests = [{"path": path, "params": p} for p in params for path in (an, kpi, daily)]
        return _spec(name, [_api_step("b1", "one", "CHIISTORE")], accounts=active, targets=targets, requests=requests)

    specs += [
        _spec("api-report-endpoints", [_api_step("b1", "one", "CHIISTORE")], accounts=[(c, True) for c in three], requests=[
            {"path": "/api/v1/overview", "params": {"account": "CHIISTORE"}},
            {"path": daily, "params": {"start": "2026-03-01", "end": "2026-03-01"}},
            {"path": kpi, "params": {"month": "2026-04"}},
        ]),
        _spec("api-monthly-targets", [_api_step("b1", "one", "CHIISTORE")], accounts=[(c, True) for c in three],
              targets=[("CHIISTORE", "2026-03", 100)], requests=[
            {"path": kpi, "params": {"account": "CHIISTORE", "month": "2026-03"}},
            {"path": kpi, "params": {"account": "CHIISTORE", "month": "2026-03", "status": "settled"}},
        ]),
        _spec("api-two-months", [_api_step("b1", "two-months", "CHIISTORE")], accounts=[(c, True) for c in three],
              targets=[("CHIISTORE", "2026-07", 1000), ("CHIISTORE", "2026-08", 1000)], requests=[
            {"path": kpi, "params": scope}, {"path": "/api/v1/overview", "params": scope}, {"path": an, "params": scope},
        ]),
        _spec("api-month-without-row", [_api_step("b1", "july", "CHIISTORE")], accounts=[(c, True) for c in three],
              targets=[("CHIISTORE", "2026-07", 1000)], requests=[
            {"path": kpi, "params": scope}, {"path": kpi, "params": {**scope, "month": "2026-07"}},
        ]),
        _spec("api-some-accounts", [_api_step("b1", "july", "CHIISTORE")], accounts=[(c, True) for c in three],
              targets=[(a, m, 1000) for a in ("CHIISTORE", "EMLINHNOIY") for m in ("2026-07", "2026-08")], requests=[
            {"path": kpi, "params": {"account": ["CHIISTORE", "EMLINHNOIY"], "start": "2026-07-13", "end": "2026-08-11"}},
        ]),
        _spec("api-target-gap", [_api_step("b1", "gap", "CHIISTORE")], accounts=[(c, True) for c in three],
              targets=[("CHIISTORE", "2026-08", 1000)], requests=[
            {"path": kpi, "params": {"account": "CHIISTORE", "start": "2026-07-13", "end": "2026-08-11"}},
        ]),
        named("api-named-account", [("ALL", "2026-03", 300), ("CHIISTORE", "2026-03", 100)], only_chii,
              [{**march, "account": "CHIISTORE"}, march, {**march, "account": "ALL"}]),
        named("api-named-account-no-own-target", [("ALL", "2026-03", 300)], only_chii,
              [{**march, "account": "CHIISTORE"}, march]),
        named("api-named-two-active", [("ALL", "2026-03", 300), ("CHIISTORE", "2026-03", 100), ("EMLINHNOIY", "2026-03", 50)],
              [("CHIISTORE", True), ("EMLINHNOIY", True), ("THAOBRA", False)],
              [{**march, "account": ["CHIISTORE", "EMLINHNOIY"]}, march, {**march, "account": "CHIISTORE"}]),
        named("api-named-fallback", [("CHIISTORE", "2026-03", 100), ("ALL", "2026-04", 300)], only_chii,
              [{"account": "CHIISTORE", "start": "2026-03-01", "end": "2026-04-30"}]),
        _spec("api-orders-paginate", [_api_step("b1", "pages", "CHIISTORE")], accounts=[(c, True) for c in three], requests=[
            {"path": "/api/v1/orders", "params": {"limit": 2, "offset": 1, "search": "O"}},
        ]),
        _spec("api-orders-sort", [_api_step("b1", "sorts", "CHIISTORE")], accounts=[(c, True) for c in three], requests=[
            {"path": "/api/v1/orders", "params": params} for params in (
                {"sort": "gmv", "direction": "asc"}, {"sort": "gmv", "direction": "desc"},
                {"sort": "gmv", "direction": "asc", "limit": 2}, {"sort": "raw_json"},
            )
        ]),
        _spec("api-analytics-scope", [_api_step("b1", "one", "CHIISTORE")], accounts=[(c, True) for c in three], requests=[
            {"path": an, "params": {"account": "CHIISTORE", **march}}, {"path": an, "params": {"account": "ALL", **march}},
            {"path": an, "params": {"account": ["ALL", "NOT_ALLOWED"]}},
        ]),
        _spec("api-content-label", [_api_step("b1", "content", "CHIISTORE")], accounts=[(c, True) for c in three], requests=[
            {"path": an, "params": {}},
        ]),
        _spec("api-import-times", [_step("b1", "affiliate_orders_rpt-one.xlsx", "CHIISTORE", _instant(date(2026, 3, 12), 9, 30))],
              accounts=[(c, True) for c in three], requests=[{"path": "/api/v1/imports", "params": {}}]),
        _spec("rpt-quality", [
            {**_step("b1", "affiliate_orders_rpt-quality.xlsx", "ACC1", _instant(date(2026, 12, 12), 3)), "label": "Desktop"},
            _step("b2", "affiliate_orders_rpt-quality.xlsx", "ACC2", _instant(date(2026, 12, 13), 3)),
        ], accounts=[("ACC1", True), ("ACC2", True), ("NEVER", True)], targets="auto"),
        _spec("rpt-edges", [_step("b1", "affiliate_orders_rpt-edges.xlsx", "ACC1", _instant(date(2028, 3, 5), 3))],
              accounts=[("ACC1", True)], targets="auto", requests=[
            # 366 days is the last range that gets a dense day trend, 367 the first that does not.
            {"path": an, "params": {"start": "2027-03-01", "end": "2028-02-29"}, "now_ms": _instant(date(2028, 3, 5))},
            {"path": an, "params": {"start": "2027-03-01", "end": "2028-03-01"}, "now_ms": _instant(date(2028, 3, 5))},
            {"path": an, "params": {"start": "2027-02-28", "end": "2028-02-28"}, "now_ms": _instant(date(2028, 3, 5))},
            {"path": an, "params": {"start": "2026-12-28", "end": "2027-01-10", "group_by": "week"}, "now_ms": _instant(date(2027, 1, 20))},
            {"path": an, "params": {"start": "2026-12-28", "end": "2027-01-10", "group_by": "month"}, "now_ms": _instant(date(2027, 1, 20))},
            {"path": an, "params": {"start": "2028-02-29", "end": "2028-02-29"}, "now_ms": _instant(date(2028, 3, 5))},
            {"path": an, "params": {"start": "2028-02-01", "end": "2028-02-29"}, "now_ms": _instant(date(2028, 2, 29), 18)},
            {"path": an, "params": {"start": "2028-03-01", "end": "2028-03-31"}, "now_ms": _instant(date(2028, 2, 29), 18)},
            {"path": kpi, "params": {"start": "2028-02-01", "end": "2028-03-31"}, "now_ms": _instant(date(2028, 3, 5))},
            {"path": "/api/v1/analytics/order-hours", "params": {"start": "2026-12-10", "end": "2026-12-11"}},
            {"path": "/api/v1/analytics/order-hours", "params": {"start": "2026-12-28", "end": "2027-01-04"}},
        ]),
        # The standard ranges and a request without dates would reach a previous period before 1677, which the pandas 2 pins cannot compare.
        _spec("rpt-extremes", [_step("b1", "affiliate_orders_rpt-extremes.xlsx", "ACC1", _instant(date(2026, 12, 15), 3))],
              accounts=[("ACC1", True)], targets="auto", standard=False, requests=[
            {"path": an, "params": {"start": "1700-06-01", "end": "1700-06-30"}, "now_ms": _instant(date(2026, 12, 20))},
            {"path": an, "params": {"start": "1700-02-01", "end": "1700-03-31"}, "now_ms": _instant(date(2026, 12, 20))},
            {"path": an, "params": {"start": "2250-05-01", "end": "2250-05-31"}, "now_ms": _instant(date(2026, 12, 20))},
            {"path": an, "params": {"start": "2262-04-01", "end": "2262-04-11"}, "now_ms": _instant(date(2026, 12, 20))},
            {"path": daily, "params": {"start": "1677-10-15", "end": "1677-12-31"}},
            {"path": "/api/v1/analytics/order-hours", "params": {"start": "1678-01-01", "end": "1900-12-31"}},
            {"path": "/api/v1/analytics/order-hours", "params": {}},
            {"path": "/api/v1/overview", "params": {}}, {"path": daily, "params": {}}, {"path": kpi, "params": {}},
            {"path": "/api/v1/orders/ids", "params": {}}, {"path": "/api/v1/imports", "params": {}},
            *[{"path": "/api/v1/orders", "params": params} for params in (
                {}, {"sort": "order_date", "direction": "asc"}, {"sort": "order_date", "direction": "desc"},
                {"start": "1678-01-01", "end": "1800-01-01"}, {"start": "2200-01-01"},
            )],
        ]),
        _spec("rpt-compaction-ties", [
            _step("b1", "affiliate_orders_rpt-tie-a.xlsx", "ACC1", _instant(date(2026, 12, 10), 3)),
            _step("b2", "affiliate_orders_rpt-tie-b.xlsx", "ACC1", _instant(date(2026, 12, 11), 3)),
            _step("b3", "affiliate_orders_rpt-tie-c.xlsx", "ACC1", _instant(date(2026, 12, 12), 3)),
        ], accounts=[("ACC1", True)]),
        _spec("rpt-inactive", [
            _step("b1", "affiliate_orders_rpt-inactive.xlsx", "ACC1", _instant(date(2026, 12, 12), 3)),
            _step("b2", "affiliate_orders_rpt-inactive.xlsx", "OLD", _instant(date(2026, 12, 13), 3)),
        ], accounts=[("ACC1", True), ("OLD", False)], targets="auto", requests=[
            {"path": path, "params": {"account": "OLD"}} for path in ("/api/v1/overview", daily, kpi, an, "/api/v1/orders", "/api/v1/imports")
        ] + [{"path": "/api/v1/orders", "params": {"account": ["ACC1", "old"]}}]),
        _spec("rpt-no-active", [_step("b1", "affiliate_orders_rpt-inactive.xlsx", "ACC1", _instant(date(2026, 12, 12), 3))],
              accounts=[("ACC1", False)], targets="auto"),
        _spec("rpt-many-accounts", [
            _step(f"b{n}", "affiliate_orders_rpt-one.xlsx", f"ACC{n:02d}", _instant(date(2026, 12, 1), 3) + n * 1000) for n in range(1, 21)
        ], accounts=[(f"ACC{n:02d}", True) for n in range(1, 21)], targets="auto"),
        _spec("rpt-bad-dates", [], accounts=[("ACC1", True)], requests=[
            {"path": path, "params": params}
            for path in ("/api/v1/overview", daily, kpi, an, "/api/v1/analytics/order-hours", "/api/v1/orders", "/api/v1/orders/ids")
            for params in (
                {"start": "2026-02-30"}, {"end": "2026-13-01"}, {"start": "abc", "end": "2026-1-1"}, {"start": ""}, {"start": "0000-01-01"},
                {"start": "2026-12-01T10:00:00"}, {"start": "2026-12-01T00:00:00", "end": "2026-12-01"}, {"start": "20261201"},
                {"start": "2026-12-01Z"}, {"start": "10000-01-01"}, {"start": "2027-02-29"}, {"start": "2028-02-29", "end": "2028-02-29"},
                {"start": "2026-12-05", "end": "2026-12-01"}, {"start": "0099-03-01", "end": "0099-03-01"},
            )
        ]),
        _spec("rpt-hours", [_step("b1", "affiliate_orders_rpt-hours.xlsx", "ACC1", _instant(date(2026, 12, 15), 3))], accounts=[("ACC1", True)]),
        _spec("rpt-accents", [_step("b1", "affiliate_orders_rpt-accents.xlsx", "ACC1", _instant(date(2026, 12, 15), 3))], accounts=[("ACC1", True)], requests=[
            # search and the id filters belong to the orders table: the other endpoints ignore them, and validate nothing about them.
            {"path": path, "params": {"product_id": [f"P{n}" for n in range(21)], "shop_id": "x" * 200, "search": "zz"}}
            for path in ("/api/v1/overview", daily, kpi, an, "/api/v1/analytics/order-hours", "/api/v1/imports")
        ] + [
            {"path": "/api/v1/orders/ids", "params": {"product_id": [f"P{n}" for n in range(21)]}},
            {"path": "/api/v1/orders/ids", "params": {"shop_id": "x" * 129}},
            {"path": "/api/v1/orders", "params": {"shop_id": ["S", "S", " "]}},
        ]),
        _spec("rpt-empty", [], accounts=[("ACC1", True), ("ACC2", False)], targets="auto"),
        _spec("rpt-targets-only", [], accounts=[("ACC1", True), ("ACC2", True)], targets=[("ACC1", "2026-12", 5), ("ALL", "2026-12", 9)],
              requests=[{"path": path, "params": {"start": "2026-12-01", "end": "2026-12-31"}} for path in (an, kpi, daily, "/api/v1/overview")]),
    ]
    return specs


def _xlsx_payload(content: bytes) -> dict[str, Any]:
    """What an Excel export holds, for the oracle: the sheet, its first row, every row and which columns hold dates."""
    book = openpyxl.load_workbook(BytesIO(content))
    sheet = book.active
    rows = [list(row) for row in sheet.iter_rows(min_row=1, values_only=False)]
    header = [cell.value for cell in rows[0]] if rows else []
    dates = sorted({header[cell.column - 1] for row in rows[1:] for cell in row if cell.is_date})
    stamp = lambda value: value.strftime("%Y-%m-%d %H:%M:%S") if isinstance(value, datetime) else value
    return {
        "sheet": sheet.title, "freeze": sheet.freeze_panes, "filter": sheet.auto_filter.ref, "columns": header,
        "date_columns": dates, "rows": [[stamp(cell.value) for cell in row] for row in rows[1:]],
    }


def _report_info(engine: Any, spec: dict[str, Any]) -> dict[str, Any]:
    current = order_line_versions.c.is_current.is_(True)
    with engine.connect() as conn:
        first, last = conn.execute(select(func.min(order_line_versions.c.order_date), func.max(order_line_versions.c.order_date)).where(current)).one()
        sample = conn.execute(
            select(order_line_versions.c.order_id, order_line_versions.c.product_id, order_line_versions.c.shop_id, order_line_versions.c.product_name)
            .where(current, order_line_versions.c.order_id.is_not(None)).order_by(order_line_versions.c.id).limit(1)
        ).first()
        with_data = [row[0] for row in conn.execute(select(order_line_versions.c.account).where(current).distinct().order_by(order_line_versions.c.account))]
        month = func.strftime("%Y-%m", order_line_versions.c.order_date)
        months = [row[0] for row in conn.execute(select(month).where(current, order_line_versions.c.order_date.is_not(None)).distinct().order_by(month))]
    first_day = first.date() if first else date(2026, 12, 1)
    last_day = last.date() if last else date(2026, 12, 1)
    return {
        "codes": [item["code"] for item in list_accounts(engine)],
        "with_data": with_data,
        "months": months,
        "first": first_day,
        "last": last_day,
        "sample": dict(sample._mapping) if sample else {"order_id": "O", "product_id": "P", "shop_id": "S", "product_name": "Sản"},
    }


def _auto_targets(info: dict[str, Any]) -> list[tuple[str, str, int]]:
    """Targets for the accounts with data, a month short for the first one, and an ALL target for every month."""
    targets = []
    for index, account in enumerate(info["with_data"]):
        for number, month in enumerate(info["months"]):
            if index == 0 and number == len(info["months"]) - 1 and len(info["months"]) > 1:
                continue
            targets.append((account, month, 50_000 * (index + 1) + 1_000 * number))
    targets += [("ALL", month, 300_000 + 7_000 * number) for number, month in enumerate(info["months"])]
    return targets


def _standard_requests(info: dict[str, Any], light: bool) -> list[dict[str, Any]]:
    """Every endpoint with the filters the web client uses; `light` keeps the table, KPI and one analytics block only."""
    codes, first, last = info["codes"], info["first"], info["last"]
    mid = first + (last - first) // 2
    day = date.isoformat
    nows = {"after": _instant(last + timedelta(days=5)), "inside": _instant(mid), "edge": _instant(last, *NOW_EDGE)}
    named = codes[0] if codes else "ACC1"
    two = codes[:2]
    quiet = next((code for code in codes if code not in info["with_data"]), codes[-1] if codes else "ACC1")
    sample = info["sample"]
    name = str(sample["product_name"] or "Sản")
    out: list[dict[str, Any]] = []

    def add(path: str, now: str = "after", **params: Any) -> None:
        out.append({"path": path, "params": params, "now_ms": nows[now]})

    ranges = {"start": day(mid), "end": day(last)}
    for path in ("/api/v1/overview", "/api/v1/daily", "/api/v1/monthly-kpi"):
        add(path)
        add(path, account=named)
        add(path, account=two)
        add(path, account="ALL")
        add(path, account=quiet)
        add(path, status="settled")
        add(path, status="pending,ineligible")
        add(path, **ranges)
        add(path, start=day(first), end=day(mid), account=named, status=["settled", "unknown"])
        add(path, start=day(first), end=day(last))
        add(path, start="2031-01-01", end="2031-03-01")
    for month in info["months"][:2] + ["2031-01"]:
        add("/api/v1/monthly-kpi", month=month)
        add("/api/v1/monthly-kpi", month=month, account=named)
    for now in nows:
        add("/api/v1/analytics", now, start=day(first), end=day(last))
        add("/api/v1/analytics", now, account=named, **ranges)
    # The Excel exports of the two report pages, which the cloud mode builds in the browser.
    for path in ("/api/v1/orders/export.xlsx", "/api/v1/reports/daily.xlsx"):
        add(path)
        add(path, account=named, **ranges)
        add(path, account=two, status="settled")
    add("/api/v1/reports/daily.xlsx", **ranges)
    add("/api/v1/reports/daily.xlsx", start=day(first), end=day(last), account="ALL")
    add("/api/v1/orders/export.xlsx", start="2031-01-01", end="2031-03-01")
    add("/api/v1/reports/daily.xlsx", start="2031-01-01", end="2031-03-01")
    analytics = "/api/v1/analytics"
    if light:
        add("/api/v1/orders", limit=25)
        add("/api/v1/imports")
        return out
    add(analytics)
    add(analytics, group_by="week", start=day(first), end=day(last))
    add(analytics, group_by="month", start=day(first), end=day(last))
    add(analytics, group_by="week", **ranges, account=two)
    add(analytics, status="settled", **ranges)
    add(analytics, top=3, start=day(first), end=day(last))
    add(analytics, account=two, start=day(first), end=day(last))
    add(analytics, start=day(first - timedelta(days=400)), end=day(last))
    add(analytics, start=day(first), end=day(first))
    add(analytics, start=day(first - timedelta(days=40)), end=day(first - timedelta(days=10)))
    add(analytics, start=day(last + timedelta(days=2)), end=day(last + timedelta(days=9)))
    add(analytics, start=day(last))
    add(analytics, end=day(last))
    add(analytics, account=quiet, start=day(first), end=day(last))
    add(analytics, start=day(last), end=day(first))
    add(analytics, account=["ALL", "NOT_ALLOWED"])
    add(analytics, account="NOT_ALLOWED")
    add(analytics, top=0)
    add(analytics, group_by="year")
    hours = "/api/v1/analytics/order-hours"
    add(hours)
    add(hours, **ranges)
    add(hours, account=named, status="settled")
    add(hours, account=two, start=day(first), end=day(last))
    add(hours, start="2031-01-01", end="2031-01-02")
    add(hours, start=day(last), end=day(first))
    orders = "/api/v1/orders"
    add(orders, limit=25)
    for column in SORT_COLUMNS:
        add(orders, sort=column, direction="asc", limit=8)
        add(orders, sort=column, direction="desc", limit=8)
    add(orders, sort="order_date", limit=8)
    add(orders, limit=5, offset=3)
    add(orders, limit=5, offset=100000)
    add(orders, search=str(sample["order_id"] or "O")[:2], limit=10)
    add(orders, search=name[:3], limit=10)
    add(orders, search=name[:3].lower(), limit=10)
    add(orders, search=name[:3].upper(), limit=10)
    add(orders, search="thun", limit=10)
    add(orders, search="  ", limit=10)
    add(orders, search="%", limit=10)
    add(orders, search="_", limit=10)
    add(orders, search="\\", limit=10)
    add(orders, product_id=sample["product_id"] or "P", limit=10)
    add(orders, product_id=[sample["product_id"] or "P", "none"], shop_id=sample["shop_id"] or "S", limit=10)
    add(orders, product_id="P3,P4")
    add(orders, shop_id=" ")
    add(orders, status="settled", account=two, **ranges, limit=10)
    add(orders, account=quiet)
    add(orders, start="2031-01-01", end="2031-01-02", search="zz")
    add(orders, search="zzz-no-match", limit=10)
    add(orders, sort="raw_json")
    add(orders, limit=0)
    add(orders, direction="up")
    add(orders, product_id=[f"P{n}" for n in range(21)])
    ids = "/api/v1/orders/ids"
    add(ids)
    add(ids, account=named)
    add(ids, search=str(sample["order_id"] or "O")[:2])
    add(ids, **ranges, status="settled")
    add(ids, product_id=sample["product_id"] or "P")
    add(ids, account=quiet)
    imports = "/api/v1/imports"
    add(imports)
    add(imports, limit=2)
    add(imports, account=named)
    add(imports, account="ALL", limit=100)
    add(imports, limit=0)
    return out


def _report_case(work: Path, spec: dict[str, Any]) -> dict[str, Any]:
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as scratch:
        engine = get_engine("sqlite:///" + (Path(scratch) / "report.db").as_posix())
        try:
            app = create_app(engine)
            steps = spec["steps"]
            wanted = spec["accounts"] or [(code, True) for code in dict.fromkeys(step["account"].strip().upper() for step in steps)]
            if spec["accounts"] is None:
                wanted += [("EMPTYACC", True), ("OLDACC", False)]
            for position, (code, active) in enumerate(wanted):
                create_account(engine, code, display_name=code.title(), active=active, display_order=position * 10)
            ids, duplicates = _import_steps(engine, work, steps, set(spec["undone"]), stamp=True)
            info = _report_info(engine, spec)
            targets = _auto_targets(info) if spec["targets"] == "auto" else spec["targets"]
            with engine.begin() as conn:
                for account, month, value in targets:
                    conn.execute(monthly_targets.insert().values(
                        account=account, month=date.fromisoformat(f"{month}-01"), daily_target_commission=value))
            requests = (spec["requests"] or []) + (_standard_requests(info, spec["name"].startswith("api-")) if spec["standard"] else [])
            recorded = []
            # One portal for every request (a bare TestClient starts a thread per call); the app has no lifespan hooks.
            with TestClient(app, base_url="http://127.0.0.1", client=("127.0.0.1", 50000)) as client:
                for request in requests:
                    now_ms = request.get("now_ms") or _instant(info["last"] + timedelta(days=5))
                    with mock.patch.object(reports_module, "datetime", _frozen(now_ms)):
                        response = client.get(request["path"], params=request["params"])
                    recorded.append({
                        "path": request["path"], "params": request["params"], "now_ms": now_ms,
                        "today": datetime.fromtimestamp(now_ms / 1000, ZoneInfo("Asia/Bangkok")).date().isoformat(),
                        "status": response.status_code,
                        "json": _xlsx_payload(response.content) if response.status_code == 200 and request["path"].endswith(".xlsx") else response.json(),
                    })
            order_of = {step["id"]: step["order"] for step in steps}
            with engine.connect() as conn:
                batches = [
                    {
                        "id": ids[row["id"]], "account": row["account"], "filename": row["filename"], "order": order_of[ids[row["id"]]],
                        "stats": {key: row[key] for key in ("inserted", "updated", "unchanged", "rejected")},
                        "uploaded_by_label": row["uploaded_by_label"],
                    }
                    for row in conn.execute(select(import_batches).order_by(import_batches.c.id)).mappings()
                ]
                stored = list(conn.execute(select(monthly_targets.c.account, monthly_targets.c.month, monthly_targets.c.daily_target_commission)))
            settings: dict[str, Any] = {
                "accounts": {
                    item["code"]: {"displayName": item["display_name"], "displayOrder": item["display_order"], "active": bool(item["active"])}
                    for item in list_accounts(engine, include_inactive=True)
                },
                "targets": {},
            }
            for account, month, value in stored:
                settings["targets"].setdefault(account, {})[month.strftime("%Y-%m")] = {"value": int(value)}
            return {
                "name": spec["name"], "steps": steps, "undone": spec["undone"], "duplicates": duplicates,
                "batches": batches, "settings": settings, "requests": recorded,
            }
        finally:
            engine.dispose()


def _frozen(now_ms: int) -> type:
    """A datetime whose now() is a fixed instant, so analytics reads a fixed "today"."""
    class Frozen(datetime):
        @classmethod
        def now(cls, tz: Any = None) -> datetime:  # type: ignore[override]
            return datetime.fromtimestamp(now_ms / 1000, tz)

    return Frozen


def _report_cases(work: Path) -> list[dict[str, Any]]:
    _report_fixtures(work)
    return [_report_case(work, spec) for spec in _report_specs()]


MANIFEST = ".export_golden_manifest.json"


def _constants() -> dict[str, Any]:
    """parser.py's constant tables in a JSON form the TypeScript tables are compared with."""
    return {
        "EXPECTED_HEADERS": parser.EXPECTED_HEADERS,
        "HEADER_ALIASES": list(parser.HEADER_ALIASES.items()),
        "OPTIONAL_HEADERS": sorted(parser.OPTIONAL_HEADERS),
        "MAX_IMPORT_ROWS": parser.MAX_IMPORT_ROWS,
        "ID_FIELDS": sorted(parser.ID_FIELDS),
        "INT_FIELDS": sorted(parser.INT_FIELDS),
        "DATE_FIELDS": sorted(parser.DATE_FIELDS),
        "COMMISSION_EST_FIELDS": parser.COMMISSION_EST_FIELDS,
        "STATUS_MAP": list(parser.STATUS_MAP.items()),
        "FILENAME_REJECT_MESSAGE": parser.FILENAME_REJECT_MESSAGE,
        "KPI_DEFINITIONS": KPI_DEFINITIONS,
        "KPI_HELP": KPI_HELP,
    }


def _dump(path: Path, value: Any, **options: Any) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=1, **options) + "\n", encoding="utf-8")


def _build(work: Path) -> list[dict[str, Any]]:
    for fixture in sorted(FIXTURES.glob("*.xlsx")):
        (work / fixture.name).write_bytes(fixture.read_bytes())
    sample = FIXTURES / "affiliate_orders_e2e-sample.xlsx"
    _script("make_many_orders_export").main(str(work / "affiliate_orders_generated-many.xlsx"), "120")
    _script("make_shifted_export").main(
        str(work / "affiliate_orders_generated-shifted.xlsx"), "01/01/2026", "31/12/2025", "29/02/2028",
    )
    _synthetic_rows(work / "affiliate_orders_synthetic-rows.xlsx")
    _share_strings(work / "affiliate_orders_synthetic-rows.xlsx", work / "affiliate_orders_synthetic-shared.xlsx")
    _tiktok_cells(work / "affiliate_orders_synthetic-rows.xlsx", work / "affiliate_orders_synthetic-str.xlsx")
    _tiktok_cells(sample, work / "affiliate_orders_e2e-sample-str.xlsx")
    _tiktok_cells(work / "affiliate_orders_generated-many.xlsx", work / "affiliate_orders_generated-many-str.xlsx")
    _constants_rows(work / "affiliate_orders_constants.xlsx")
    _synthetic_headers(work / "affiliate_orders_synthetic-headers.xlsx")
    _missing_headers(work / "affiliate_orders_missing-headers.xlsx")
    _save([], work / "affiliate_orders_header-only.xlsx")
    openpyxl.Workbook().save(work / "affiliate_orders_empty-sheet.xlsx")
    _save([_row()], work / "Bad Name (1).xlsx")  # content is fine, the filename is not
    _over_limit(work / "affiliate_orders_over-limit.xlsx")
    (work / "affiliate_orders_not-xlsx.xlsx").write_bytes(b"\x89PNG\r\n\x1a\n" + bytes(200))
    (work / "affiliate_orders_truncated.xlsx").write_bytes(sample.read_bytes()[:3000])
    _corrupt_number(work / "affiliate_orders_synthetic-rows.xlsx", work / "affiliate_orders_corrupt-number.xlsx")
    _seq_fixtures(work)
    report_cases = _report_cases(work)

    records = [_golden(path) for path in sorted(work.glob("*.xlsx"))]
    for record in records:
        _dump(work / f"{record['fixture']}.json", record, sort_keys=True)
    _dump(work / "filenames.json", [{"name": n, "valid": parser.is_valid_export_filename(n)} for n in FILENAME_CASES])
    _dump(work / "constants.json", _constants(), sort_keys=True)
    _dump(work / "fold-cases.json", {"cases": _fold_cases(work), "rejected": _rejected_files(work)}, sort_keys=True)
    (work / "report-cases.json").write_text(json.dumps(report_cases, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n", encoding="utf-8")
    return records


def export(out: Path) -> list[dict[str, Any]]:
    """Build everything in a scratch directory, then replace what the previous run left in `out`.

    Only files named in the manifest of the previous run are ever deleted, and a file that is not ours is never
    overwritten, so `--out .` in a folder of real exports is safe."""
    out.mkdir(parents=True, exist_ok=True)
    manifest = out / MANIFEST
    previous = set(json.loads(manifest.read_text(encoding="utf-8"))) if manifest.exists() else set()
    with tempfile.TemporaryDirectory() as scratch:
        work = Path(scratch)
        records = _build(work)
        names = sorted(path.name for path in work.iterdir())
        foreign = [name for name in names if (out / name).exists() and name not in previous]
        if foreign:
            raise SystemExit(f"Refusing to overwrite files this script did not write in {out}: {foreign[:3]}")
        for name in previous - set(names):
            if Path(name).name == name:
                (out / name).unlink(missing_ok=True)
        for name in names:
            shutil.copyfile(work / name, out / name)
    manifest.write_text(json.dumps(names, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return records


def main(argv: list[str] | None = None) -> None:
    arguments = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    arguments.add_argument("--out", type=Path, default=DEFAULT_OUT)
    out = arguments.parse_args(argv).out
    records = export(out)
    rows = sum(len(record["rows"]) for record in records)
    print(f"Wrote {len(records)} fixtures, {rows} rows, to {out}")


if __name__ == "__main__":
    main()
