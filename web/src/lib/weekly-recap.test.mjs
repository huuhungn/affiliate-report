import assert from "node:assert/strict";
import { test } from "node:test";
import { row } from "./engine/engine-testkit.mjs";
import { buildReportModel } from "./engine/report-model.ts";
import { setAmountsHidden } from "./hide-amounts.ts";
import { recapWeek, weeklyRecap } from "./weekly-recap.ts";

const settings = { accounts: { A: { displayName: "A", displayOrder: 0, active: true }, B: { displayName: "B", displayOrder: 1, active: true } } };
let number = 0;
const sale = (account, at, commission, extra = {}) =>
  row(`${account}|O-${++number}|S-1`, 0, { order_date: `${at} 12:00:00`, status: "settled", estimated_commission: commission, final_received: commission, ...extra });
const dayAfter = (rows) => new Date(Date.parse(`${rows.map((item) => item.order_date.slice(0, 10)).sort().at(-1)}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
/** One batch per account's rows; its coverage runs from its first to its last order day. Imported the day after it when not said. */
const modelOf = (...batches) => buildReportModel(
  { batches: batches.map(([, rows], at) => ({ id: `b${at}`, order: at + 1, rows })) },
  batches.map(([account, rows, imported], at) => ({ id: `b${at}`, account, filename: "x.xlsx", order: Date.parse(`${imported ?? (rows.length ? dayAfter(rows) : "2026-01-01")}T12:00:00Z`), date_order: "dmy" })),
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
  assert.equal(good, "Tính đến Thứ Bảy 26/12: Hoa hồng tăng 12.000 ₫ so với cùng kỳ tuần trước.");
  // Read on Sunday from data known on Wednesday: still true, and dated.
  assert.match(recap(UP(), "2026-12-23T08:00", [], "2026-12-27T20:00").good, /^Tính đến Thứ Ba 22\/12: Hoa hồng tăng 4\.000 ₫/);
});

test("today is never compared with a whole day, and a Sunday counted on Monday needs no date", () => {
  const model = modelOf(["A", [...days("A", "2026-12-14", "2026-12-20", 1000), ...days("A", "2026-12-21", "2026-12-27", 2000)]]);
  assert.match(recap(model, "2026-12-27T19:00").good, /^Tính đến Thứ Bảy 26\/12: /);
  assert.equal(recap(model, "2026-12-28T08:00").good, "Hoa hồng tăng 7.000 ₫ so với cùng kỳ tuần trước.");
});

test("a week without data asks for the file and never claims a zero week", () => {
  const asks = { good: "Đến lúc nhìn lại tuần này.", next: "Nhập tệp TikTok mới nhất rồi xem tuần này đi đến đâu." };
  assert.deepEqual(recap(UP(), "2026-12-30T08:00", [sample(1, "2026-12-31T05:00:00Z")], "2027-01-03T20:00"), recap(UP(), "2027-01-10T08:00"));
  assert.deepEqual(recap(UP(), "2027-01-10T08:00"), asks);
  assert.equal(recap(modelOf(), "2026-12-27T19:00"), null);
});

test("the week that crosses into the new year compares with the last week of December", () => {
  const model = modelOf(["A", [...days("A", "2026-12-21", "2026-12-27", 1000), ...days("A", "2026-12-28", "2027-01-02", 1500)]]);
  assert.equal(recapWeek(vn("2027-01-03T20:00")), "2026-12-28");
  assert.equal(recap(model, "2027-01-03T19:00").good, "Tính đến Thứ Bảy 02/01: Hoa hồng tăng 3.000 ₫ so với cùng kỳ tuần trước.");
});

test("an account without the week before is left out of the comparison, and one imported less far holds the day back", () => {
  const model = modelOf(["A", [...days("A", "2026-12-14", "2026-12-20", 1000), ...days("A", "2026-12-21", "2026-12-26", 3000)]], ["B", days("B", "2026-12-21", "2026-12-23", 90_000)]);
  assert.equal(recap(model, "2026-12-27T19:00").good, "Tính đến Thứ Tư 23/12: Hoa hồng tăng 6.000 ₫ so với cùng kỳ tuần trước (1/2 tài khoản).");
});

test("a slower week: best day in N weeks, else a streak, else a new product, else the plain figures", () => {
  const before = days("A", "2026-11-23", "2026-12-20", 5000);
  const best = modelOf(["A", [...before, ...days("A", "2026-12-21", "2026-12-22", 100), sale("A", "2026-12-23", 9000), ...days("A", "2026-12-24", "2026-12-26", 100)]]);
  assert.equal(recap(best, "2026-12-27T19:00").good, "Tính đến Thứ Bảy 26/12: Thứ Tư 23/12 đạt hoa hồng cao nhất trong hơn 4 tuần qua: 9.000 ₫.");

  const streak = modelOf(["A", [...before, ...days("A", "2026-12-21", "2026-12-26", 100)]]);
  assert.equal(recap(streak, "2026-12-27T19:00").good, "Tính đến Thứ Bảy 26/12: Bạn đã có đơn ít nhất 34 ngày liên tiếp.");

  // Orders on Monday and Saturday only; the days between are inside the file and had none.
  const quiet = [...days("A", "2026-12-01", "2026-12-20", 5000, { product_id: "OLD" }), sale("A", "2026-12-21", 100, { product_id: "OLD" })];
  const fresh = modelOf(["A", [...quiet, sale("A", "2026-12-26", 100, { product_id: "NEW", product_name: "Đèn ngủ" })]]);
  assert.equal(recap(fresh, "2026-12-27T19:00").good, "Tính đến Thứ Bảy 26/12: Bạn có đơn đầu tiên từ sản phẩm mới: Đèn ngủ.");
  const plain = modelOf(["A", [...quiet, sale("A", "2026-12-26", 100, { product_id: "OLD" })]]);
  assert.equal(recap(plain, "2026-12-27T19:00").good, "Tính đến Thứ Bảy 26/12: Bạn đã có 2 đơn, hoa hồng 200 ₫.");
});

test("next week: samples due first, then the pace, then the best selling hour", () => {
  const tasks = [sample(1, "2026-12-31T05:00:00Z"), sample(2, "2026-12-29T05:00:00Z"), sample(3, "2027-01-09T05:00:00Z"), sample(4, "2026-12-28T05:00:00Z", { status: "posted" })];
  assert.equal(recap(UP(), "2026-12-27T19:00", tasks).next, "Trả 2 hàng mẫu trong 7 ngày tới, làm trước mẫu hạn 29/12: Mẫu 2.");
  assert.equal(recap(UP(), "2026-12-27T19:00", [sample(1, "2026-12-25T05:00:00Z")]).next, "Trả 1 hàng mẫu quá hạn từ 25/12 (còn trả bù được): Mẫu 1.");
  assert.equal(recap(UP(), "2026-12-27T19:00", [sample(1, "2026-12-25T05:00:00Z"), sample(2, "2026-12-29T05:00:00Z")]).next, "Trả 2 hàng mẫu quá hạn hoặc đến hạn trong 7 ngày tới, làm trước mẫu quá hạn từ 25/12 (còn trả bù được): Mẫu 1.");
  // A long name is cut, after the date.
  assert.equal(recap(UP(), "2026-12-27T19:00", [sample(1, "2026-12-29T05:00:00Z", { product_name: "x".repeat(200) })]).next, `Trả 1 hàng mẫu trong 7 ngày tới, hạn 29/12: ${"x".repeat(80)}.`);

  const behind = modelOf(["A", [...days("A", "2026-11-01", "2026-11-30", 10_000), ...days("A", "2026-12-01", "2026-12-26", 1000)]]);
  assert.equal(recap(behind, "2026-12-27T19:00").next, "Cố đạt 55.000 ₫ mỗi ngày từ 27/12 đến hết tháng để bằng tháng 11.");
  assert.equal(recap(UP(), "2026-12-27T19:00").next, "Đăng video hoặc LIVE trước khung 12:00–12:59: từ 14/12 đến 26/12, 13/13 đơn được đặt trong khung này.");
});

test("accounts without a file for the week are counted out in every sentence", () => {
  // B earned far more the week before and has no file for this one: the shop's total may well have fallen.
  const a = [...days("A", "2026-12-14", "2026-12-20", 1000), ...days("A", "2026-12-21", "2026-12-26", 3000)];
  const gone = modelOf(["A", a], ["B", days("B", "2026-12-14", "2026-12-20", 90_000)]);
  const told = recap(gone, "2026-12-27T19:00");
  assert.equal(told.good, "Tính đến Thứ Bảy 26/12: Hoa hồng tăng 12.000 ₫ so với cùng kỳ tuần trước (1/2 tài khoản).");
  assert.equal(told.next, "Đăng video hoặc LIVE trước khung 12:00–12:59: từ 14/12 đến 26/12, 13/13 đơn được đặt trong khung này (1/2 tài khoản).");
  // Imported today with no order since: covered, so its fall counts and nothing is "up".
  const quiet = modelOf(["A", a], ["B", days("B", "2026-12-14", "2026-12-20", 90_000), "2026-12-27"]);
  const whole = recap(quiet, "2026-12-27T19:00");
  assert.doesNotMatch(whole.good, /tăng|tài khoản/);
  assert.doesNotMatch(whole.next, /tài khoản/);
});

test("a streak reads twelve months like the dashboard, and says \"at least\" when it runs past what is known", () => {
  const flat = (from) => modelOf(["A", days("A", from, "2026-12-26", 100)]);
  assert.match(recap(flat("2026-03-01"), "2026-12-27T19:00").good, /Bạn đã có đơn ít nhất 301 ngày liên tiếp\.$/);
  assert.match(recap(flat("2025-06-01"), "2026-12-27T19:00").good, /Bạn đã có đơn ít nhất 360 ngày liên tiếp\.$/);
  // Broken by days inside a file with no order: the length is exact.
  const broken = modelOf(["A", [...days("A", "2026-12-01", "2026-12-10", 100), ...days("A", "2026-12-13", "2026-12-26", 100)]]);
  assert.match(recap(broken, "2026-12-27T19:00").good, /: Bạn đã có đơn 14 ngày liên tiếp\.$/);
});

test("the pace names the year of a month of another year, and is not asked for when the month ends that night", () => {
  const behind = modelOf(["A", [...days("A", "2026-11-01", "2026-11-30", 10_000), ...days("A", "2026-12-01", "2027-01-09", 1000)]]);
  assert.match(recap(behind, "2027-01-10T19:00").next, /để bằng tháng 11\/2026\.$/);
  // Sunday 31 January 2027.
  const ending = modelOf(["A", [...days("A", "2026-12-01", "2026-12-31", 10_000), ...days("A", "2027-01-01", "2027-01-30", 1000)]]);
  assert.match(recap(ending, "2027-01-24T19:00").next, /^Cố đạt /);
  assert.doesNotMatch(recap(ending, "2027-01-31T08:00", [], "2027-01-31T20:00").next, /Cố đạt/);
});

test("a product is only new for an account whose own history covers the two weeks before", () => {
  const old = [...days("A", "2026-12-01", "2026-12-20", 5000, { product_id: "OLD" }), sale("A", "2026-12-21", 100, { product_id: "OLD" }), sale("A", "2026-12-26", 100, { product_id: "OLD" })];
  const started = [sale("B", "2026-12-21", 100, { product_id: "NEW", product_name: "Đèn ngủ" }), sale("B", "2026-12-26", 100, { product_id: "NEW", product_name: "Đèn ngủ" })];
  assert.equal(recap(modelOf(["A", old], ["B", started]), "2026-12-27T19:00").good, "Tính đến Thứ Bảy 26/12: Bạn đã có 4 đơn, hoa hồng 400 ₫.");
});

test("hidden amounts: no pace is asked for", () => {
  const behind = modelOf(["A", [...days("A", "2026-11-01", "2026-11-30", 10_000), ...days("A", "2026-12-01", "2026-12-26", 1000)]]);
  globalThis.window = { localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } };
  try {
    setAmountsHidden(true);
    assert.match(recap(behind, "2026-12-27T19:00").next, /^Đăng video/);
  } finally {
    setAmountsHidden(false);
    delete globalThis.window;
  }
});

test("on the page, a new week with no covered day yet still shows the week before", () => {
  const page = weeklyRecap(UP(), [], vn("2026-12-30T08:00"), undefined, true);
  assert.equal(page.monday, "2026-12-21");
  assert.match(money(page.good), /^Hoa hồng tăng|^Tính đến Thứ Bảy 26\/12: Hoa hồng tăng/);
  // The notification does not: it asks for the file.
  assert.equal(recap(UP(), "2026-12-30T08:00").good, "Đến lúc nhìn lại tuần này.");
  // With nothing for either week the page asks too, for the current one.
  assert.equal(weeklyRecap(UP(), [], vn("2027-01-20T08:00"), undefined, true).monday, "2027-01-18");
});

test("an account that starts selling mid-week does not cut the week of the others", () => {
  const friday = [sale("B", "2026-12-25", 50)];
  const whole = modelOf(["A", [...days("A", "2026-12-14", "2026-12-20", 1000), ...days("A", "2026-12-21", "2026-12-26", 3000)]], ["B", friday]);
  assert.equal(recap(whole, "2026-12-27T19:00").good, "Tính đến Thứ Bảy 26/12: Hoa hồng tăng 12.000 ₫ so với cùng kỳ tuần trước (1/2 tài khoản).");
  const wednesday = modelOf(["A", [...days("A", "2026-12-14", "2026-12-20", 1000), ...days("A", "2026-12-21", "2026-12-23", 3000)]], ["B", friday]);
  assert.equal(recap(wednesday, "2026-12-27T19:00").good, "Tính đến Thứ Tư 23/12: Hoa hồng tăng 6.000 ₫ so với cùng kỳ tuần trước (1/2 tài khoản).");
  // Covered without a break, an import without new orders included: still counted.
  const both = modelOf(["A", [...days("A", "2026-12-14", "2026-12-20", 1000), ...days("A", "2026-12-21", "2026-12-26", 3000)]],
    ["B", days("B", "2026-12-14", "2026-12-22", 10), "2026-12-27"]);
  assert.doesNotMatch(recap(both, "2026-12-27T19:00").good, /tài khoản/);
  // All of them started mid-week: their own days are what there is.
  assert.match(recap(modelOf(["B", friday]), "2026-12-27T19:00").good, /^Tính 1 ngày có dữ liệu, đến Thứ Sáu 25\/12: /);
});

test("a rest day inside the streak is not called days in a row", () => {
  const rested = modelOf(["A", [...days("A", "2026-12-01", "2026-12-23", 100), ...days("A", "2026-12-25", "2026-12-26", 100)]]);
  assert.match(recap(rested, "2026-12-27T19:00").good, /Bạn đã giữ được chuỗi ít nhất 25 ngày có đơn\.$/);
});

test("the week before, on the page, names the day it counts to and asks for the newest file", () => {
  const model = modelOf(["A", [...days("A", "2026-12-14", "2026-12-20", 1000), ...days("A", "2026-12-21", "2026-12-27", 3000)]]);
  const page = weeklyRecap(model, [], vn("2026-12-30T08:00"), undefined, true);
  assert.match(money(page.good), /^Tính đến Chủ Nhật 27\/12: /);
  assert.equal(page.next, "Nhập tệp TikTok mới nhất để xem tuần này bạn đi đến đâu.");
  const due = weeklyRecap(model, [sample(1, "2026-12-31T05:00:00Z")], vn("2026-12-30T08:00"), undefined, true);
  assert.match(due.next, /^Trả 1 hàng mẫu/);
});
