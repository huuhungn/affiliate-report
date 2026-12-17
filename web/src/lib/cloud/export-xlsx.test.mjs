import assert from "node:assert/strict";
import test from "node:test";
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
