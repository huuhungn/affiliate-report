import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { movers } from "./movers.ts";
import { buildReportModel } from "./report-model.ts";

const line = (at, day, product_id, estimated_commission, extra = {}) => row(`A|O-${at}|S-1`, 0, { order_date: `${day} 09:00:00`, status: "pending", product_id, product_name: `Name ${product_id}`, shop_id: "shop", shop_name: "Shop", estimated_commission, ...extra });
const rows = [
  line(1, "2026-11-05", "riser", 100), line(2, "2026-12-05", "riser", 400, { product_name: "Renamed riser" }),
  line(11, "2026-12-02", "riser", 0), // an older name from a file imported later
  line(3, "2026-11-06", "faller", 600), line(4, "2026-12-06", "faller", 100),
  line(5, "2026-12-07", "fresh", 200),
  line(6, "2026-11-07", "gone", 50),
  line(7, "2026-11-08", "same", 70), line(8, "2026-12-08", "same", 70),
  line(9, "2026-12-08", null, 9999, { shop_id: null }),
  line(10, "2026-10-01", "fresh", 5000),
];
const model = buildReportModel({ batches: [{ id: "b", order: 1, rows }] }, [{ id: "b", account: "A", filename: "x.xlsx", order: 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" }],
  { accounts: { A: { displayName: "A", displayOrder: 0, active: true } }, targets: {} });
const request = { start: "2026-12-01", end: "2026-12-31" };
const previous = { start: "2026-11-01", end: "2026-11-24" };

test("movers name what rose, fell, is new or stopped selling, by absolute change and under the current name", () => {
  const { products, shops } = movers(model, request, previous);
  assert.deepEqual(products.map(({ id, kind, before, after }) => [id, kind, before, after]), [["faller", "down", 600, 100], ["riser", "up", 100, 400], ["fresh", "new", 0, 200], ["gone", "gone", 50, 0]]);
  assert.equal(products[1].label, "Renamed riser");
  assert.deepEqual(shops.map(({ id, kind, before, after }) => [id, kind, before, after]), [["shop", "down", 820, 770]]);
});

test("the status filter narrows both ranges and the list is cut at its length", () => {
  assert.deepEqual(movers(model, { ...request, status: ["settled"] }, previous), { products: [], shops: [] });
  assert.equal(movers(model, request, previous, 1).products.length, 1);
});
