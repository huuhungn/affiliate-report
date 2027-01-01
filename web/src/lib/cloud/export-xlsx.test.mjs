import assert from "node:assert/strict";
import test from "node:test";
import { inflateRawSync } from "node:zlib";
import { readSheet } from "read-excel-file/universal";

import { sheetToXlsx } from "./export-xlsx.ts";

const SHEET = {
  name: "Orders",
  columns: ["account", "order_date", "gmv", "note"],
  rows: [["ACC1", "2026-03-10 08:02:00", 100000, null], ["ACC2", null, 5, "x"]],
  dateColumns: ["order_date"],
};

test("the export file reads back with its header, numbers, empty cells and date-times", async () => {
  const bytes = new Uint8Array(await sheetToXlsx(SHEET));
  assert.deepEqual([...bytes.slice(0, 4)], [0x50, 0x4b, 3, 4]); // a zip
  const rows = await readSheet(bytes, { trim: false, worker: false });
  assert.deepEqual(rows[0], ["account", "order_date", "gmv", "note"]);
  assert.equal(rows[1][0], "ACC1");
  assert.equal(rows[1][1] instanceof Date ? rows[1][1].toISOString() : rows[1][1], "2026-03-10T08:02:00.000Z");
  assert.equal(rows[1][2], 100000);
  assert.equal(rows[1][3] ?? null, null);
  assert.equal(rows[2][1] ?? null, null);
  assert.equal(rows[2][3], "x");
});

test("a sheet with only a header still makes a file", async () => {
  const bytes = new Uint8Array(await sheetToXlsx({ name: "Daily report", columns: ["Ngày", "KPI/ngày"], rows: [], dateColumns: [] }));
  assert.deepEqual((await readSheet(bytes, { trim: false, worker: false }))[0], ["Ngày", "KPI/ngày"]);
});

/** The sheet's XML, inflated from its entry in the zip's central directory. */
function sheetXml(bytes) {
  const zip = Buffer.from(bytes);
  for (let at = zip.indexOf("PK\x01\x02", 0, "latin1"); at >= 0; at = zip.indexOf("PK\x01\x02", at + 4, "latin1")) {
    if (!/worksheets\/sheet\d+\.xml$/.test(zip.toString("latin1", at + 46, at + 46 + zip.readUInt16LE(at + 28)))) continue;
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + zip.readUInt32LE(at + 20));
    return (zip.readUInt16LE(at + 10) ? inflateRawSync(data) : data).toString();
  }
  throw new Error("no worksheet in the file");
}

test("the filter covers the data and leaves the sums below it in place", async () => {
  assert.match(sheetXml(await sheetToXlsx(SHEET)), /<autoFilter ref="A1:D3"/);
  assert.match(sheetXml(await sheetToXlsx({ ...SHEET, rows: [...SHEET.rows, ["Sum", null, 100005, null]], footerRows: 1 })), /<autoFilter ref="A1:D3"/);
});
