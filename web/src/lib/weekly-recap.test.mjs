import assert from "node:assert/strict";
import { test } from "node:test";
import { row } from "./engine/engine-testkit.mjs";
import { buildReportModel } from "./engine/report-model.ts";
import { recapWeek, weeklyRecap } from "./weekly-recap.ts";

const settings = { accounts: { A: { displayName: "A", displayOrder: 0, active: true }, B: { displayName: "B", displayOrder: 1, active: true } } };
let number = 0;
const sale = (account, at, commission, extra = {}) =>
  row(`${account}|O-${++number}|S-1`, 0, { order_date: `${at} 12:00:00`, status: "settled", estimated_commission: commission, final_received: commission, ...extra });
/** One batch per account's rows; its coverage runs from its first to its last order day. */
const modelOf = (...batches) => buildReportModel(
  { batches: batches.map(([, rows], at) => ({ id: `b${at}`, order: at + 1, rows })) },
  batches.map(([account], at) => ({ id: `b${at}`, account, filename: "x.xlsx", order: Date.parse("2027-02-01T12:00:00Z"), date_order: "dmy" })),
  settings,
);
const days = (account, from, to, commission, extra) => {
  const rows = [];
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += 86_400_000) rows.push(sale(account, new Date(at).toISOString().slice(0, 10), commission, extra));
  return rows;
};
const vn = (at) => new Date(`${at}:00+07:00`);
const money = (text) => text.replace(/\u00a0/g, " ");
const recap = (model, now, tasks = [], at) => {
  const result = weeklyRecap(model, tasks, vn(now), at && vn(at));
  return result && { good: money(result.good), next: money(result.next) };
};
const sample = (id, deadline_at, extra = {}) => ({ id, account: "A", product_name: `Mẫu ${id}`, deadline_at, status: "todo", extended: false, video_url: null, note: null, posted_at: null, ...extra });

// 2026-12-27 is a Sunday.
const UP = () => modelOf(["A", [...days("A", "2026-12-14", "2026-12-20", 1000), ...days("A", "2026-12-21", "2026-12-26", 3000)]]);

test("the week is the one of yesterday: Monday still recaps the week that ended", () => {
  assert.equal(recapWeek(vn("2026-12-27T20:00")), "2026-12-21");
  assert.equal(recapWeek(vn("2026-12-28T09:00")), "2026-12-21");
  assert.equal(recapWeek(vn("2026-12-29T00:00")), "2026-12-28");
});

test("commission up is told first, over the same weekdays, and says the day it counts to", () => {
  const { good } = recap(UP(), "2026-12-27T19:00");
  assert.equal(good, "Tính đến Thứ Bảy 26/12: Hoa hồng tăng 12.000 ₫ so với cùng các ngày tuần trước.");
  // Read on Sunday from data known on Wednesday: still true, and dated.
  assert.match(recap(UP(), "2026-12-23T08:00", [], "2026-12-27T20:00").good, /^Tính đến Thứ Ba 22\/12: Hoa hồng tăng 4\.000 ₫/);
});

test("today is never compared with a whole day, and a Sunday counted on Monday needs no date", () => {
  const model = modelOf(["A", [...days("A", "2026-12-14", "2026-12-20", 1000), ...days("A", "2026-12-21", "2026-12-27", 2000)]]);
  assert.match(recap(model, "2026-12-27T19:00").good, /^Tính đến Thứ Bảy 26\/12: /);
  assert.equal(recap(model, "2026-12-28T08:00").good, "Hoa hồng tăng 7.000 ₫ so với cùng các ngày tuần trước.");
});

test("a week without data asks for the file and never claims a zero week", () => {
  const asks = { good: "Đến giờ nhìn lại tuần này.", next: "Nhập tệp TikTok mới nhất rồi xem tuần này đi đến đâu." };
  assert.deepEqual(recap(UP(), "2026-12-30T08:00", [sample(1, "2026-12-31T05:00:00Z")], "2027-01-03T20:00"), recap(UP(), "2027-01-10T08:00"));
  assert.deepEqual(recap(UP(), "2027-01-10T08:00"), asks);
  assert.equal(recap(modelOf(), "2026-12-27T19:00"), null);
});

test("the week that crosses into the new year compares with the last week of December", () => {
  const model = modelOf(["A", [...days("A", "2026-12-21", "2026-12-27", 1000), ...days("A", "2026-12-28", "2027-01-02", 1500)]]);
  assert.equal(recapWeek(vn("2027-01-03T20:00")), "2026-12-28");
  assert.equal(recap(model, "2027-01-03T19:00").good, "Tính đến Thứ Bảy 02/01: Hoa hồng tăng 3.000 ₫ so với cùng các ngày tuần trước.");
});

test("an account without the week before is left out of the comparison, and one imported less far holds the day back", () => {
  const model = modelOf(["A", [...days("A", "2026-12-14", "2026-12-20", 1000), ...days("A", "2026-12-21", "2026-12-26", 3000)]], ["B", days("B", "2026-12-21", "2026-12-23", 90_000)]);
  assert.equal(recap(model, "2026-12-27T19:00").good, "Tính đến Thứ Tư 23/12: Hoa hồng tăng 6.000 ₫ so với cùng các ngày tuần trước (1 tài khoản đủ dữ liệu).");
});

test("a slower week: best day in N weeks, else a streak, else a new product, else the plain figures", () => {
  const before = days("A", "2026-11-23", "2026-12-20", 5000);
  const best = modelOf(["A", [...before, ...days("A", "2026-12-21", "2026-12-22", 100), sale("A", "2026-12-23", 9000), ...days("A", "2026-12-24", "2026-12-26", 100)]]);
  assert.equal(recap(best, "2026-12-27T19:00").good, "Tính đến Thứ Bảy 26/12: Thứ Tư 23/12 là ngày hoa hồng cao nhất trong hơn 4 tuần: 9.000 ₫.");

  const streak = modelOf(["A", [...before, ...days("A", "2026-12-21", "2026-12-26", 100)]]);
  assert.equal(recap(streak, "2026-12-27T19:00").good, "Tính đến Thứ Bảy 26/12: Chuỗi ngày có đơn đang là 34 ngày.");

  // Orders on Monday and Saturday only; the days between are inside the file and had none.
  const quiet = [...days("A", "2026-12-01", "2026-12-20", 5000, { product_id: "OLD" }), sale("A", "2026-12-21", 100, { product_id: "OLD" })];
  const fresh = modelOf(["A", [...quiet, sale("A", "2026-12-26", 100, { product_id: "NEW", product_name: "Đèn ngủ" })]]);
  assert.equal(recap(fresh, "2026-12-27T19:00").good, "Tính đến Thứ Bảy 26/12: Có đơn đầu tiên từ một sản phẩm mới: Đèn ngủ.");
  const plain = modelOf(["A", [...quiet, sale("A", "2026-12-26", 100, { product_id: "OLD" })]]);
  assert.equal(recap(plain, "2026-12-27T19:00").good, "Tính đến Thứ Bảy 26/12: Đã có 2 đơn, hoa hồng 200 ₫.");
});

test("next week: samples due first, then the pace, then the best selling hour", () => {
  const tasks = [sample(1, "2026-12-31T05:00:00Z"), sample(2, "2026-12-29T05:00:00Z"), sample(3, "2027-01-09T05:00:00Z"), sample(4, "2026-12-28T05:00:00Z", { status: "posted" })];
  assert.equal(recap(UP(), "2026-12-27T19:00", tasks).next, "Trả 2 hàng mẫu, làm trước Mẫu 2 (hạn 29/12).");
  assert.equal(recap(UP(), "2026-12-27T19:00", [sample(1, "2026-12-25T05:00:00Z")]).next, "Trả 1 hàng mẫu, làm trước Mẫu 1 (quá hạn từ 25/12, còn trả bù được).");

  const behind = modelOf(["A", [...days("A", "2026-11-01", "2026-11-30", 10_000), ...days("A", "2026-12-01", "2026-12-26", 1000)]]);
  assert.equal(recap(behind, "2026-12-27T19:00").next, "Nhắm 55.000 ₫ mỗi ngày từ 27/12 đến hết tháng để bằng tháng 11.");
  assert.equal(recap(UP(), "2026-12-27T19:00").next, "Đăng video hoặc LIVE trước khung 12:00–12:59: 13/13 đơn của 28 ngày đến 26/12 rơi vào khung này.");
});
