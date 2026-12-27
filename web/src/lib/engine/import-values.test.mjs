// What the app reads from an export where parser.py guessed: amounts that are not whole đồng, statuses and headers
// written with separate accents, and the order of files picked together.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import { sheetToXlsx } from "../cloud/export-xlsx.ts";
import { GOLDEN } from "./engine-testkit.mjs";
import * as parser from "./parser.ts";

const { EXPECTED_HEADERS, INT_FIELDS, loadExport, normalizeStatus, parseExport } = parser;

const VALUES = {
  "ID đơn hàng": "O-1",
  "ID SKU": "S-1",
  "Hoa hồng tiêu chuẩn ước tính": "39.800",
  "Trạng thái quyết toán đơn hàng": "Đã quyết toán",
  "Ngày đặt hàng": "01/12/2026 10:15:30",
};

/** A workbook with the 47 TikTok columns, one row per object; a number becomes a numeric cell. */
async function workbook(rows, header = (name) => name) {
  const values = rows.map((row) => EXPECTED_HEADERS.map((name) => row[name] ?? VALUES[name] ?? ""));
  return loadExport(new Uint8Array(await sheetToXlsx({ name: "Orders", columns: EXPECTED_HEADERS.map(header), rows: values, dateColumns: [] })));
}
const read = async (rows, header) => (await parseExport(await workbook(rows, header), "A")).rows;
const commission = "Hoa hồng tiêu chuẩn ước tính";

test("a numeric cell is rounded to whole đồng instead of losing its point", async () => {
  const cells = [12345.5, 1234.0000001, -0.5, -2500.4, 39800];
  const rows = await read(cells.map((value) => ({ [commission]: value })));
  assert.deepEqual(rows.map((row) => row.estimated_commission), [12346, 1234, -1, -2500, 39800]);
  // The same amounts written as whole numbers are the same rows.
  const whole = await read([12346, 1234, -1, -2500, 39800].map((value) => ({ [commission]: value })));
  assert.deepEqual(rows.map((row) => row.normalized_hash), whole.map((row) => row.normalized_hash));
});

test("text that is not grouped by thousands rejects its row instead of being guessed", async () => {
  const bad = ["12,345.00", "(5.000)", "12.5", "1.5", "-0.4", "39.800,5"];
  const rows = await read(bad.map((value) => ({ [commission]: value })));
  assert.deepEqual(rows.map((row) => row._rejected?.reason), bad.map((value) => `${commission}: số '${value}' không đúng định dạng`));

  const good = ["39.800", "1,234 VND", "39800", "1.000.000 ₫", "/", "abc"];
  const kept = await read(good.map((value) => ({ [commission]: value })));
  assert.deepEqual(kept.map((row) => row.estimated_commission), [39800, 1234, 39800, 1000000, 0, 0]);
});

// parser.py's reading of the same workbook: what every cell the app has no reason to change must still give.
const both = async (rows) => {
  const table = await workbook(rows);
  return [(await parseExport(table, "A")).rows, (await parseExport(table, "A", undefined, undefined, true)).rows];
};

test("the rate columns are read as before: the row stays, with the same value and hash", async () => {
  const rates = ["Tiêu chuẩn", "Quảng cáo cửa hàng", "TikTok thưởng", "Đối tác thưởng", "Phần chia doanh thu"];
  const [app, old] = await both(rates.flatMap((column) => ["8.5%", "12.5%", "8.5%/5%", "-0.5%", "(1.5%)"].map((value) => ({ [column]: value }))));
  assert.equal(app.length, 25);
  assert.deepEqual(app, old);
  // A numeric cell in a rate column is not rounded either.
  const [numeric, before] = await both([{ "Tiêu chuẩn": 0.085 }]);
  assert.deepEqual(numeric, before);
});

test("amounts and counts the old reading got right are not touched", async () => {
  const same = ["0.00", "0,0", "(0)", "(0.00)", "-0.0", "39.800 đ.", "1234.", "VNĐ.39800", "39.800 (VND)", "-5,000"];
  const columns = [commission, "Số món bán ra", "Số món đã hoàn tiền"];
  const [app, old] = await both(columns.flatMap((column) => same.map((value) => ({ [column]: value }))));
  assert.deepEqual(app.map((row) => row._rejected), app.map(() => undefined));
  assert.deepEqual(app, old);
});

test("a count written with zero decimals is that count, not ten or a hundred times it", async () => {
  const rows = await read(["1", "1.0", "1,00", 1].map((value) => ({ "Số món bán ra": value })));
  assert.deepEqual(rows.map((row) => row.units_sold), [1, 1, 1, 1]);
  assert.equal(new Set(rows.map((row) => row.normalized_hash)).size, 1);
  const [fraction, grouped] = await read(["1.5", "1.000"].map((value) => ({ "Số món bán ra": value })));
  assert.equal(fraction._rejected.reason, "Số món bán ra: số '1.5' không đúng định dạng");
  assert.equal(grouped.units_sold, 1000);
});

test("a minus behind a currency sign, or written as U+2212, is a minus", async () => {
  const rows = await read(["₫ -5,000", "VND -5.000", "đ -5.000", "\u22125.000", "₫\u22125.000", "-₫5.000"].map((value) => ({ [commission]: value })));
  assert.deepEqual(rows.map((row) => row.estimated_commission), [-5000, -5000, -5000, -5000, -5000, -5000]);
});

test("a header is not renamed to a column name another header already took", async () => {
  const table = await workbook([{ "PIT ước tính": "1.000" }]);
  const at = table.header.indexOf("PIT ước tính");
  const header = [...table.header, "Ước tính thuế thu nhập cá nhân - do nhà sáng tạo chi trả (người bán nộp thay)"];
  header[at] = "PIT ước tính".normalize("NFD");
  const [row] = (await parseExport({ header, rawHeader: header, dataRows: table.dataRows.map((cells) => [...cells, "2.000"]) }, "A")).rows;
  assert.equal(row["PIT ước tính"], 1000);
});

test("a status with separate accents or the other accent placement is read like the usual one", async () => {
  for (const text of ["Đã huỷ", "Đã hủy".normalize("NFD"), "Đã huỷ".normalize("NFD"), "Không đủ điều kiện".normalize("NFD")]) {
    assert.equal(normalizeStatus(text), "ineligible", JSON.stringify(text));
  }
  assert.equal(normalizeStatus("Đã quyết toán".normalize("NFD")), "settled");
});

test("headers with separate accents are the TikTok columns, with the same row hashes", async () => {
  const [plain] = await read([{}]);
  const [split] = await read([{}], (name) => name.normalize("NFD"));
  assert.equal(split.normalized_hash, plain.normalized_hash);
});

test("on the oracle's fixtures the app reads every row as before, hashes included, except the odd amounts", async (t) => {
  const rejected = new Set();
  const rounded = new Set();
  const signed = new Set();
  let same = 0;
  for (const file of readdirSync(GOLDEN).filter((name) => name.endsWith(".xlsx.json"))) {
    const golden = JSON.parse(readFileSync(`${GOLDEN}${file}`, "utf8"));
    if (golden.error) continue;
    const table = await loadExport(new Uint8Array(readFileSync(`${GOLDEN}${golden.fixture}`)));
    const { rows } = await parseExport(table, golden.account);
    assert.equal(rows.length, golden.rows.length);
    rows.forEach((row, index) => {
      const before = golden.rows[index];
      const fractions = table.header.filter((name, at) => INT_FIELDS.has(name) && table.fractions.has(`${index}:${at}`));
      if (row._rejected && !before._rejected) rejected.add(row._rejected.reason);
      else if (fractions.length && !before._rejected) for (const name of fractions) rounded.add(`${name} ${before._raw[name]} -> ${row[name]}`);
      else if (row["Giá"] !== before["Giá"]) signed.add(`Giá ${before._raw["Giá"]} -> ${row["Giá"]}`);
      else {
        assert.deepStrictEqual(row, before, `${golden.fixture} row ${before._row_number}`);
        same++;
      }
    });
  }
  t.diagnostic(`${same} rows unchanged`);
  // Only the synthetic fixtures' deliberately odd cells.
  assert.deepEqual([...rejected], ["Giá: số '1.5' không đúng định dạng"]);
  assert.deepEqual([...signed], ["Giá ₫ -5,000 -> -5000"]);
  assert.deepEqual([...rounded].sort(), ["Giá -0.4 -> 0", "Giá 1.5 -> 2", "Giá 12.5 -> 13", "Thưởng ước tính -2500.75 -> -2501"]);
});

const line = (id, placed, status, settled = "") => ({
  "ID đơn hàng": id, "Ngày đặt hàng": placed, "Trạng thái quyết toán đơn hàng": status, "Ngày quyết toán hoa hồng": settled,
});
const sorted = async (files) => {
  const items = [];
  for (const [name, rows] of files) {
    const table = await workbook(rows);
    items.push({ name, modified: 0, key: parser.exportRecency(table), ...parser.lineProgress(table) });
  }
  return parser.oldestFirst(items).map((item) => item.name);
};

test("files picked together: a line still pending puts its file first, whatever the dates say", async () => {
  // X was exported first. Y, later and narrower, shows line x settled on a date before X's latest settlement.
  const x = ["x", [line("n", "20/11/2026 10:00:00", "Đã quyết toán", "19/12/2026 00:00:00"), line("x", "05/12/2026 10:00:00", "Đang chờ")]];
  const y = ["y", [line("x", "05/12/2026 10:00:00", "Đã quyết toán", "18/12/2026 00:00:00")]];
  assert.deepEqual(await sorted([y, x]), ["x", "y"]);
  assert.deepEqual(await sorted([x, y]), ["x", "y"]);
});

test("files picked together keep the date order without shared proof, or when the proof contradicts itself", async () => {
  const early = ["early", [line("a", "01/11/2026 10:00:00", "Đã quyết toán", "10/11/2026 00:00:00"), line("b", "01/11/2026 10:00:00", "Đang chờ")]];
  const late = ["late", [line("c", "01/12/2026 10:00:00", "Đang chờ")]];
  assert.deepEqual(await sorted([early, late]), ["late", "early"], "settlement date first, as before");
  const other = ["other", [line("a", "01/11/2026 10:00:00", "Đang chờ"), line("b", "01/11/2026 10:00:00", "Đã quyết toán", "12/11/2026 00:00:00")]];
  assert.deepEqual(await sorted([other, early]), ["early", "other"]);
});

test("a row without its ids proves nothing about the order of files", async () => {
  const table = await workbook([line("", "01/11/2026 10:00:00", "Đang chờ"), { ...line("a", "01/11/2026 10:00:00", "Đang chờ"), "ID SKU": "/" }]);
  assert.deepEqual(parser.lineProgress(table), { pending: new Set(), final: new Set() });
});
