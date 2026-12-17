"""Write the Python parser's result for a set of fixtures as golden JSON for the TypeScript engine.

Usage: python -m scripts.dev.export_golden [--out web/.engine-golden]

For every fixture workbook the output directory gets the xlsx itself and `<name>.json` with the file hash,
the filename verdict, and either the parsed rows and warnings or the error read_xlsx raised. The web test
`web/src/lib/engine/parser.test.mjs` parses the same bytes with the TypeScript port and deep-equals the two.
The output is deterministic: rerunning it produces byte-identical files.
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

from affiliate_report import parser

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

    records = [_golden(path) for path in sorted(work.glob("*.xlsx"))]
    for record in records:
        _dump(work / f"{record['fixture']}.json", record, sort_keys=True)
    _dump(work / "filenames.json", [{"name": n, "valid": parser.is_valid_export_filename(n)} for n in FILENAME_CASES])
    _dump(work / "constants.json", _constants(), sort_keys=True)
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
