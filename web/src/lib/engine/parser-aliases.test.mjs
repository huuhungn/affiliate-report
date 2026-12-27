// readXlsx and inspectColumns with the user's extra aliases (a column TikTok renamed that no built-in alias knows).
import assert from "node:assert/strict";
import test from "node:test";

import { sheetToXlsx } from "../cloud/export-xlsx.ts";
import { EXPECTED_HEADERS, ValueError, inspectTable, loadExport, normalizeRow, parseExport, readXlsx } from "./parser.ts";

const VALUES = {
  "ID đơn hàng": "O-1",
  "ID SKU": "S-1",
  "Giá": "199.000",
  "GMV": "398.000",
  "Hoa hồng tiêu chuẩn ước tính": "39.800",
  "Trạng thái quyết toán đơn hàng": "Đã quyết toán",
  "Ngày đặt hàng": "01/12/2026 10:15:30",
};

/** A workbook with the 47 TikTok columns; `rename` changes header texts, `extra` appends columns of its own. */
async function workbook({ rename = {}, extra = {}, drop = [], more = [] } = {}) {
  const names = EXPECTED_HEADERS.filter((name) => !drop.includes(name));
  const columns = [...names.map((name) => rename[name] ?? name), ...Object.keys(extra), ...more.map(([name]) => name)];
  const row = [...names.map((name) => VALUES[name] ?? ""), ...Object.values(extra), ...more.map(([, value]) => value)];
  return new Uint8Array(await sheetToXlsx({ name: "Orders", columns, rows: [row], dateColumns: [] }));
}

const aliases = (...pairs) => new Map(pairs);
const inspectColumns = async (bytes, extra) => inspectTable(await loadExport(bytes), extra);

test("a renamed required column rejects the file without an alias", async () => {
  const bytes = await workbook({ rename: { "GMV": "Doanh số" } });
  await assert.rejects(readXlsx(bytes, "A"), (error) => error instanceof ValueError && /thiếu 1 cột bắt buộc/.test(error.message));
});

test("an extra alias reads the renamed column as its field, equal to the canonical file", async () => {
  const canonical = await readXlsx(await workbook(), "A");
  const renamed = await readXlsx(await workbook({ rename: { "GMV": "Doanh số" } }), "A", aliases(["Doanh số", "GMV"]));
  assert.deepStrictEqual(renamed.rows, canonical.rows);
  assert.deepStrictEqual(renamed.warnings, canonical.warnings);
});

test("an optional tax column is matched the same way", async () => {
  const bytes = await workbook({ rename: { "Thuế - PIT": "PIT mới" } });
  assert.match((await readXlsx(bytes, "A")).warnings[0], /Thiếu 1 cột thuế/);
  assert.deepStrictEqual((await readXlsx(bytes, "A", aliases(["PIT mới", "Thuế - PIT"]))).warnings, []);
});

test("an alias applies to an exact header only", async () => {
  const bytes = await workbook({ rename: { "GMV": "Doanh số" } });
  for (const header of ["doanh số", "Doanh số ", "Doanh so"]) {
    await assert.rejects(readXlsx(bytes, "A", aliases([header, "GMV"])), ValueError, header);
  }
});

test("an alias never overrides a column that already is a field, and a field goes to one column", async () => {
  // The file has GMV itself plus a renamed copy: the real column keeps the name, the alias is ignored.
  const both = await workbook({ extra: { "Doanh số": "1" } });
  const read = await readXlsx(both, "A", aliases(["Doanh số", "GMV"]));
  assert.equal(read.rows[0]._raw.GMV, "398.000");
  assert.match(read.warnings.join("\n"), /Doanh số/);

  // Two renamed columns claim one field: the first in file order wins, the second stays a stray column.
  const twice = await workbook({ rename: { "GMV": "A1" }, extra: { "A2": "5" } });
  const claimed = await readXlsx(twice, "A", aliases(["A2", "GMV"], ["A1", "GMV"]));
  assert.equal(claimed.rows[0]._raw.GMV, "398.000");
  assert.match(claimed.warnings.join("\n"), /A2/);
});

test("an alias to something that is not a TikTok field, or from a TikTok field, does nothing", async () => {
  const bytes = await workbook({ rename: { "GMV": "Doanh số" } });
  await assert.rejects(readXlsx(bytes, "A", aliases(["Doanh số", "Not a field"])), ValueError);
  const plain = await workbook();
  assert.deepStrictEqual((await readXlsx(plain, "A", aliases(["Giá", "GMV"]))).rows, (await readXlsx(plain, "A")).rows);
});

test("inspectColumns lists missing fields, unmatched columns with samples, and the aliases it used", async () => {
  const bytes = await workbook({ rename: { "GMV": "Doanh số", "Thuế - PIT": "PIT mới" }, extra: { "Ghi chú": "x" } });
  const plan = await inspectColumns(bytes);
  assert.deepStrictEqual(plan.missing, [
    { field: "GMV", required: true, money: true, descriptive: false },
    { field: "Thuế - PIT", required: false, money: true, descriptive: false },
  ]);
  assert.deepStrictEqual(plan.unmatched, [
    { header: "Doanh số", samples: ["398.000"], stable: true },
    { header: "PIT mới", samples: [], stable: true },
    { header: "Ghi chú", samples: ["x"], stable: true },
  ]);
  assert.deepStrictEqual(plan.applied, []);

  const after = await inspectColumns(bytes, aliases(["Doanh số", "GMV"]));
  assert.deepStrictEqual(after.missing.map((item) => item.field), ["Thuế - PIT"]);
  assert.deepStrictEqual(after.unmatched.map((item) => item.header), ["PIT mới", "Ghi chú"]);
  assert.deepStrictEqual(after.applied, [{ header: "Doanh số", field: "GMV" }]);
});

test("inspectColumns marks counts as not money, puts required fields first and keeps three samples", async () => {
  const sheet = { name: "Orders", columns: ["Units", "Ngày đặt hàng"], rows: ["1", "", "3", "4", "5"].map((v) => [v, "01/12/2026 10:15:30"]), dateColumns: [] };
  const plan = await inspectColumns(new Uint8Array(await sheetToXlsx(sheet)));
  assert.deepStrictEqual(plan.unmatched, [{ header: "Units", samples: ["1", "3", "4"], stable: true }]);
  const units = plan.missing.find((item) => item.field === "Số món bán ra");
  assert.deepStrictEqual(units, { field: "Số món bán ra", required: true, money: false, descriptive: false });
  assert.deepStrictEqual(plan.missing.filter((item) => item.descriptive).map((item) => item.field), ["Tên sản phẩm", "Tên cửa hàng"]);
  const firstOptional = plan.missing.findIndex((item) => !item.required);
  assert.ok(plan.missing.slice(0, firstOptional).every((item) => item.required) && plan.missing.slice(firstOptional).every((item) => !item.required));
});

test("a file that already matches has nothing to decide", async () => {
  const plan = await inspectColumns(await workbook());
  assert.deepStrictEqual(plan, { missing: [], unmatched: [], applied: [] });
});

test("a blank or repeated header cell makes a column that is good for this import only", async () => {
  const bytes = await workbook({ more: [["", "7"], ["Ghi chú", "a"], ["Ghi chú", "b"], ["Riêng", "c"]] });
  const plan = await inspectColumns(bytes);
  assert.deepStrictEqual(plan.unmatched.map(({ header, stable }) => [header, stable]), [
    [`Unnamed: ${EXPECTED_HEADERS.length}`, false],
    ["Ghi chú", false],
    ["Ghi chú.1", false],
    ["Riêng", true],
  ]);
});

test("a position-named column still reads for the import that matched it", async () => {
  const bytes = await workbook({ drop: ["GMV"], more: [["", "398.000"]] });
  const table = await loadExport(bytes);
  const name = `Unnamed: ${EXPECTED_HEADERS.length - 1}`;
  const { rows } = await parseExport(table, "A", undefined, aliases([name, "GMV"]));
  assert.equal(rows[0]._raw.GMV, "398.000");
});

test("reading the sheet once serves both the inspection and the parse", async () => {
  const bytes = await workbook({ rename: { "GMV": "Doanh số" } });
  const table = await loadExport(bytes);
  const extra = aliases(["Doanh số", "GMV"]);
  assert.deepStrictEqual(inspectTable(table, extra).missing, []);
  assert.deepStrictEqual(await parseExport(table, "A", extra), await readXlsx(bytes, "A", extra));
});

test("a remembered alias is not applied to a header that occurs twice, but a confirmed one may be", async () => {
  const bytes = await workbook({ drop: ["GMV"], more: [["Doanh số", "398.000"], ["Doanh số", "1"]] });
  const table = await loadExport(bytes);
  const remembered = aliases(["Doanh số", "GMV"]);
  const plan = inspectTable(table, remembered);
  assert.deepStrictEqual(plan.applied, []);
  assert.deepStrictEqual(plan.missing.map((item) => item.field), ["GMV"]);
  assert.deepStrictEqual(plan.unmatched.map((item) => item.header), ["Doanh số", "Doanh số.1"]);
  await assert.rejects(parseExport(table, "A", remembered), ValueError);
  // The user's explicit choice in the dialog maps the duplicate column for this import.
  const confirmed = inspectTable(table, remembered, aliases(["Doanh số.1", "GMV"]));
  assert.deepStrictEqual(confirmed.missing, []);
  assert.equal((await parseExport(table, "A", remembered, aliases(["Doanh số.1", "GMV"]))).rows[0]._raw.GMV, "1");
});

test("a long parse gives the page turns, and hashes rows as normalizeRow does", async (t) => {
  const table = await loadExport(await workbook());
  table.dataRows = Array.from({ length: 20 }, () => table.dataRows[0]);
  let clock = 0;
  t.mock.method(performance, "now", () => (clock += 100)); // every row outlasts a slice
  let turns = 0;
  let parsing = true;
  const count = () => {
    turns += 1;
    if (parsing) setImmediate(count);
  };
  setImmediate(count);
  const native = await parseExport(table, "A");
  parsing = false;
  assert.ok(turns >= 19, `the event loop ran ${turns} times during 20 slices`);

  assert.match(native.rows[0].normalized_hash, /^[0-9a-f]{64}$/);
  assert.equal(native.rows[0].normalized_hash, normalizeRow(native.rows[0]._raw, "A").normalized_hash);
});
