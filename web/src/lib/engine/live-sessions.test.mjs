import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { liveSessions } from "./live-sessions.ts";
import { buildReportModel } from "./report-model.ts";
import { isLive } from "./video-life.ts";

function model(lines) {
  const rows = lines.map(({ account = "A", ...line }, index) => row(`${account}|O-${line.order ?? index}|S-${index}`, 0, { status: "pending", estimated_commission: 10, content_type: "LIVE", content_id: "L1", product_name: "Đèn ngủ", order_date: "2026-12-20 09:00:00", ...line }));
  const meta = { id: "b", account: "A", filename: "x.xlsx", order: 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" };
  return buildReportModel({ batches: [{ id: "b", order: 1, rows }] }, [meta], { accounts: { A: { displayName: "A", displayOrder: 0, active: true }, B: { displayName: "B", displayOrder: 1, active: true } }, targets: {} });
}

test("a LIVE is named by its content type, a promotion before it is not", () => {
  for (const [content_type, expected] of [
    ["LIVE", true], ["Live", true], ["Phiên LIVE", true], ["Livestream", true], ["LIVE_stream", true],
    ["Trực tiếp", true], ["Phát trực tiếp".normalize("NFD"), true],
    ["Pre-LIVE", false], ["pre_live video", false], ["Video trước LIVE", false],
    ["Video", false], ["Trang trưng bày", false], ["Delivery", false], ["Liveshow", false], [null, false],
  ]) assert.equal(isLive({ content_id: "1", content_type }), expected, String(content_type));
  assert.equal(isLive({ content_id: null, content_type: "LIVE" }), false);
});

test("one row per LIVE of an account, newest first, with what it sold and the best product", () => {
  const lines = [
    { order: "1", order_date: "2026-12-20 20:00:00" },
    { order: "1", order_date: "2026-12-20 20:00:00", product_name: "Quạt", estimated_commission: 30 },
    { order_date: "2026-12-20 22:30:00", status: "ineligible", product_name: "Nồi", estimated_commission: 99 },
    { account: "B", order_date: "2026-12-21 08:00:00" },
    { content_id: "V", content_type: "Video" },
  ];
  const found = liveSessions(model(lines), {});
  assert.equal(found.total, 2);
  assert.equal(found.actual_commission, 50);
  assert.deepEqual(found.sessions.map((session) => session.account), ["B", "A"]);
  assert.deepEqual(found.sessions[1], { account: "A", content_id: "L1", first_at: "2026-12-20 20:00:00", last_at: "2026-12-20 22:30:00", orders: 2, actual_commission: 40, products: 3, best_product: { name: "Quạt", actual_commission: 30 } });
  assert.equal(liveSessions(model(lines), {}, 1).sessions.length, 1);
  const [refused] = liveSessions(model([lines[2]]), {}).sessions;
  assert.deepEqual([refused.orders, refused.actual_commission, refused.best_product], [1, 0, null]);
  assert.equal(liveSessions(model(lines), { account: ["A"], start: "2026-12-21", end: "2026-12-31" }).total, 0);
});
