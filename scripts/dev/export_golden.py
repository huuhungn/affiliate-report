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
from datetime import date, datetime, time
from io import BytesIO
from pathlib import Path
from typing import Any

import openpyxl
from sqlalchemy import select

from affiliate_report import parser
from affiliate_report.db import get_engine, import_rows, init_db, order_line_versions
from affiliate_report.imports import import_changes, order_line_history, undo_confirmation_phrase, undo_import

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


def _replay(work: Path, steps: list[dict[str, Any]], undone: tuple[str, ...] = (), python_undo: bool = False) -> dict[str, Any]:
    """Import the steps oldest first (by order, then id) into a fresh database through the real import path.

    By default the undone steps are skipped, which is the D1 reference ("remaining-files"). With python_undo
    every step is imported and the undone ones are then removed with Python's own undo_import."""
    skipped = set() if python_undo else set(undone)
    duplicates: list[str] = []
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as scratch:
        engine = get_engine("sqlite:///" + (Path(scratch) / "reference.db").as_posix())
        try:
            init_db(engine)
            ids: dict[int, str] = {}
            for step in sorted(steps, key=lambda s: (s["order"], s["id"])):
                if step["id"] in skipped:
                    continue
                data = (work / step["file"]).read_bytes()
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")
                    rows = parser.read_xlsx(BytesIO(data), step["account"])
                result = import_rows(engine, filename=step["file"], file_bytes=data, account=step["account"], rows=rows)
                if result["duplicate"]:
                    duplicates.append(step["id"])
                else:
                    ids[result["batch_id"]] = step["id"]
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

    records = [_golden(path) for path in sorted(work.glob("*.xlsx"))]
    for record in records:
        _dump(work / f"{record['fixture']}.json", record, sort_keys=True)
    _dump(work / "filenames.json", [{"name": n, "valid": parser.is_valid_export_filename(n)} for n in FILENAME_CASES])
    _dump(work / "constants.json", _constants(), sort_keys=True)
    _dump(work / "fold-cases.json", {"cases": _fold_cases(work), "rejected": _rejected_files(work)}, sort_keys=True)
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
