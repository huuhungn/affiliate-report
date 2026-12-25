import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { likelyReturns } from "./likely-returns.ts";
import { buildReportModel } from "./report-model.ts";

const at = (text) => Date.parse(`${text}+07:00`);
const contentId = (posted, n = 1) => String((BigInt(at(posted) / 1000) << 32n) | BigInt(n));

function model(lines) {
  const rows = lines.map(({ account = "A", ...line }, index) => row(`${account}|O-${line.order ?? index}|S-${index}`, 0, { status: "pending", estimated_commission: 10, content_type: "Video", product_name: "Đèn ngủ", order_date: "2026-12-20 09:00:00", ...line }));
  const meta = { id: "b", account: "A", filename: "x.xlsx", order: 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" };
  return buildReportModel({ batches: [{ id: "b", order: 1, rows }] }, [meta], { accounts: { A: { displayName: "A", displayOrder: 0, active: true }, B: { displayName: "B", displayOrder: 1, active: true } }, targets: {} });
}

const sample = { id: 7, account: "A", product_name: " đèn  NGỦ ", from_ms: at("2026-12-10T00:00:00"), to_ms: at("2027-01-20T00:00:00") };

test("the first video of the account that sold the product inside the sample's days is the likely return", () => {
  const first = contentId("2026-12-12T20:15:00");
  const found = likelyReturns(model([
    { content_id: contentId("2026-12-15T08:00:00") },
    { content_id: first, order: "1" }, { content_id: first, order: "1" }, { content_id: first, status: "ineligible" },
  ]), [sample], []);
  assert.deepEqual(found, { 7: { content_id: first, posted_at: "2026-12-12T13:15:00.000Z", orders: 2 } });
});

test("another product, account, kind of content or time is no return, and neither is a video already used", () => {
  const video = contentId("2026-12-12T20:15:00");
  const none = (lines, used = []) => assert.deepEqual(likelyReturns(model(lines), [sample], used), {});
  none([]);
  none([{ content_id: video, product_name: "Đèn ngủ mini" }]);
  none([{ content_id: video, account: "B" }]);
  none([{ content_id: video, content_type: "Trang trưng bày" }]);
  none([{ content_id: contentId("2026-12-09T23:59:59") }]);
  none([{ content_id: contentId("2027-01-20T00:00:01"), order_date: "2027-01-21 09:00:00" }]);
  none([{ content_id: "123" }]);
  // Its id says it went up after its own order: not a posting time.
  none([{ content_id: contentId("2026-12-21T00:00:00") }]);
  none([{ content_id: video }], [`A|${video}`]);
});
