import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { liveSessions } from "./live-sessions.ts";
import { buildReportModel } from "./report-model.ts";
import { sellingLead } from "../selling-lead.ts";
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

const sold = (count, extra) => Array.from({ length: count }, () => ({ product_id: "P", ...extra }));
const video = { content_type: "Video", content_id: "V" };

test("a product is compared only with 3 distinct orders each way, contents counted per account", () => {
  const lines = [...sold(3), ...sold(2, video), { product_id: "P", ...video, account: "B", status: "ineligible", estimated_commission: 99 }];
  assert.deepEqual(liveSessions(model(lines), {}).compared, [{ id: "P", name: "Đèn ngủ", live: { contents: 1, orders: 3, actual_commission: 30 }, video: { contents: 2, orders: 3, actual_commission: 20 } }]);
  assert.deepEqual(liveSessions(model(lines), { account: ["A"] }).compared, []);
  assert.deepEqual(liveSessions(model([...sold(3), ...sold(3, { ...video, order: "one" })]), {}).compared, []);
  assert.deepEqual(liveSessions(model([...sold(3), ...sold(3, { ...video, content_type: "Trang trưng bày" })]), {}).compared, []);
});

test("at most five products by total commission, ties by name", () => {
  const lines = ["f", "e", "d", "c", "b", "a"].flatMap((id) => {
    const extra = { product_id: id, product_name: id, estimated_commission: id === "d" ? 50 : 10 };
    return [...sold(3, extra), ...sold(3, { ...extra, ...video })];
  });
  assert.deepEqual(liveSessions(model(lines), {}).compared.map((product) => product.id), ["d", "a", "b", "c", "e"]);
});

test("the lead is per content: a multiple cut to one decimal, none when close or a side earned nothing", () => {
  const lead = (live, video, contents = 1) => sellingLead({ live: { contents: 1, orders: 3, actual_commission: live }, video: { contents, orders: 3, actual_commission: video } });
  assert.deepEqual(lead(249, 100), { side: "live", times: 2.4 });
  assert.deepEqual(lead(100, 480, 2), { side: "video", times: 2.4 });
  assert.deepEqual(lead(119, 100), { side: null, times: null });
  assert.deepEqual(lead(100, 100), { side: null, times: null });
  assert.deepEqual(lead(120, 100), { side: "live", times: 1.2 });
  assert.deepEqual(lead(0, 100), { side: "video", times: null });
  assert.deepEqual(lead(100, -5), { side: "live", times: null });
  assert.equal(lead(0, -5), null);
});

test("a product with and without its id is one product, in a LIVE and against video", () => {
  const named = { product_name: "Quạt", product_id: "P" };
  const bare = { product_name: "  QUẠT ", product_id: null };
  const clip = { content_type: "Video", content_id: "V1" };
  const result = liveSessions(model([named, named, bare, { ...named, ...clip }, { ...named, ...clip }, { ...bare, ...clip }]), {});
  assert.deepEqual([result.sessions[0].products, result.sessions[0].best_product.actual_commission], [1, 30]);
  assert.deepEqual(result.compared.map(({ id, live, video }) => [id, live.orders, video.orders]), [["P", 3, 3]]);
  // The same name at another shop is another product.
  const elsewhere = { ...bare, shop_name: "Shop Hai" };
  const sold = { ...named, ...clip, shop_name: "Shop Một" };
  assert.deepEqual(liveSessions(model([elsewhere, elsewhere, elsewhere, sold, sold, sold]), {}).compared, []);
});
