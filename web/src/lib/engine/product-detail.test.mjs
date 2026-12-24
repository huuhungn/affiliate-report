import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { analytics } from "./analytics.ts";
import { productDetail } from "./product-detail.ts";
import { buildReportModel } from "./report-model.ts";

const idAt = (vietnam) => String(BigInt(Date.parse(`${vietnam}+07:00`) / 1000) << 32n);
const FIRST = idAt("2026-11-20T21:00:00");
const line = (at, day, estimated_commission, extra = {}) => row(`A|O-${at}|S-1`, 0, { order_date: `${day} 09:00:00`, status: "pending", product_id: "p", product_name: "Lamp", gmv: estimated_commission * 10, estimated_commission, content_type: "Video", content_id: FIRST, ...extra });
const rows = [
  line(1, "2026-11-25", 500),
  line(2, "2026-12-01", 100), line(3, "2026-12-01", 50), line(4, "2026-12-03", 999, { status: "ineligible" }),
  line(5, "2026-12-04", 400, { content_id: "123" }),
  line(6, "2026-12-05", 30, { content_type: "LIVE", content_id: idAt("2026-12-01T20:00:00") }), line(7, "2026-12-05", 20, { content_type: null, content_id: null }),
  line(8, "2026-12-06", 7000, { product_id: "q" }),
];
const model = buildReportModel({ batches: [{ id: "b", order: 1, rows }] }, [{ id: "b", account: "A", filename: "x.xlsx", order: 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" }],
  { accounts: { A: { displayName: "A", displayOrder: 0, active: true } }, targets: {} });
const december = { start: "2026-12-01", end: "2026-12-31" };

test("a product's detail adds up to its row of the ranking and names the videos that sold it", () => {
  const detail = productDetail(model, december, "p", { start: "2026-11-01", end: "2026-11-30" });
  const ranked = analytics(model, december, Date.parse("2026-12-31T12:00:00+07:00")).products.find((product) => product.id === "p");
  for (const key of ["orders", "actual_commission", "actual_gmv", "ineligible_rate"]) assert.equal(detail.now[key], ranked[key], key);
  assert.equal(detail.now.actual_commission, 600);
  assert.equal(detail.now.effective_commission_rate, 0.1);
  assert.equal(detail.before.actual_commission, 500);
  assert.deepEqual(detail.daily, { "2026-12-01": 150, "2026-12-03": 0, "2026-12-04": 400, "2026-12-05": 50 });
  assert.deepEqual(detail.videos, [
    { account: "A", content_id: "123", orders: 1, actual_commission: 400, posted_at: null },
    { account: "A", content_id: FIRST, orders: 3, actual_commission: 150, posted_at: "2026-11-20T21:00:00" },
  ]);
  assert.deepEqual([detail.more_videos, detail.other_commission], [{ videos: 0, actual_commission: 0 }, 50]);
  assert.equal(detail.renamed, false);
});

test("a renamed product is one product, and says so", () => {
  const renamed = buildReportModel({ batches: [{ id: "b", order: 1, rows: [line(1, "2026-12-01", 300), line(2, "2026-12-02", 200, { product_name: "Old lamp" })] }] }, [{ id: "b", account: "A", filename: "x.xlsx", order: 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" }],
    { accounts: { A: { displayName: "A", displayOrder: 0, active: true } }, targets: {} });
  const detail = productDetail(renamed, december, "p", null);
  assert.deepEqual([detail.now.actual_commission, detail.renamed], [500, true]);
});

test("videos past the listed ones are summed, and a range before that was not imported is not compared", () => {
  const detail = productDetail(model, december, "p", null, 1);
  assert.equal(detail.before, null);
  assert.deepEqual(detail.videos.map((video) => video.content_id), ["123"]);
  assert.deepEqual(detail.more_videos, { videos: 1, actual_commission: 150 });
});
