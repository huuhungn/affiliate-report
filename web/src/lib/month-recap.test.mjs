import assert from "node:assert/strict";
import test from "node:test";
import { analytics } from "./engine/analytics.ts";
import { cashflow } from "./engine/cashflow.ts";
import { row } from "./engine/engine-testkit.mjs";
import { movers } from "./engine/movers.ts";
import { buildReportModel } from "./engine/report-model.ts";
import { monthlyKpi, orderMonths } from "./engine/reports.ts";
import { formatMoney, justFinishedMonth, lastDayOfMonth, monthsBack, vietnamToday } from "./format.ts";
import { monthRecap, neighbourMonths, recapFigure } from "./month-recap.ts";

// The real engine over a few made-up lines, so the recap is checked against the figures the dashboard gets.
const NOW = Date.parse("2027-01-03T05:00:00Z");
let serial = 0;
const line = (account, day, commission, extra = {}) => row(`${account}|O-${++serial}|S-1`, 0, {
  account, order_id: `O-${serial}`, order_date: `${day} 09:00:00`, status: "settled", estimated_commission: commission, final_received: commission, settlement_date: `${day} 20:00:00`,
  product_id: "p1", product_name: "Kem chống nắng", shop_id: "s1", shop_name: "Shop", ...extra,
});
const days = (account, month, from, to, commission, extra) => Array.from({ length: to - from + 1 }, (_, index) => line(account, `${month}-${String(from + index).padStart(2, "0")}`, commission, extra));

/** `never`: accounts of the workspace without any import. */
function modelOf(files, targets = {}, never = []) {
  const accounts = [...new Set([...files.map((file) => file.account), ...never])];
  const batches = files.map((file, index) => ({ id: `b${index}`, account: file.account, filename: "x.xlsx", order: NOW - 86_400_000 + index * 1000, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: null }));
  return buildReportModel(
    { batches: files.map((file, index) => ({ id: `b${index}`, order: batches[index].order, rows: file.rows })) },
    batches,
    { accounts: Object.fromEntries(accounts.map((code, index) => [code, { displayName: code, displayOrder: index, active: true }])), targets },
  );
}

/** What the dialog loads for a month, through the engine functions behind loadAnalytics and friends. */
function recap(model, month, { accounts = [], hidden = false, hideNames = false } = {}) {
  const request = { account: accounts, start: `${month}-01`, end: lastDayOfMonth(month) };
  const report = analytics(model, { ...request, like_for_like: true }, NOW);
  const previous = report.previous_period;
  const names = { A: "Mẹ và Bé", B: "Đồ gia dụng" };
  const data = { analytics: report, kpi: monthlyKpi(model, request).items, cash: cashflow(model, accounts.length ? accounts : null), movers: previous && !previous.partial ? movers(model, request, previous.range) : null };
  return monthRecap({ ...data, month, hidden, selectedAccounts: accounts, accountLabels: accounts.length ? accounts.map((code) => names[code]) : ["Tất cả tài khoản"], accountLabel: (code) => names[code] ?? code }, hideNames);
}

const panel = (model, id) => model.panels.find((item) => item.id === id);
const words = (model) => JSON.stringify([model.title, model.scope, model.empty, model.warnings, model.panels.map((item) => [item.label, recapFigure(item), item.subject, item.sentence, item.note])]);

const fullYearEnd = modelOf([{ account: "A", rows: [
  ...days("A", "2026-11", 1, 30, 100_000),
  ...days("A", "2026-12", 1, 11, 100_000),
  line("A", "2026-12-12", 900_000, { product_id: "p2", product_name: "Nồi chiên" }),
  line("A", "2026-12-12", 100_000),
  ...days("A", "2026-12", 14, 31, 100_000),
  line("A", "2027-01-01", 100_000),
] }], { A: { "2026-12": { value: 100_000 } } });

test("a full month: six panels in order, each with the engine's own figure for that month", () => {
  const model = recap(fullYearEnd, "2026-12", { accounts: ["A"] });
  assert.deepEqual(model.panels.map((item) => item.id), ["commission", "target", "best-day", "product", "streak", "cash"]);
  assert.equal(model.title, "Tổng kết tháng 12/2026");
  assert.equal(model.filename, "tong-ket-thang-2026-12.png");
  assert.deepEqual(model.warnings, []);
  const report = analytics(fullYearEnd, { account: ["A"], start: "2026-12-01", end: "2026-12-31", like_for_like: true }, NOW);
  assert.equal(panel(model, "commission").value, report.summary.actual_commission);
  assert.equal(panel(model, "commission").value, 3_900_000);
  assert.equal(panel(model, "commission").sentence, `Tăng 30,0% (${formatMoney(900_000)}) so với tháng 11/2026.`);
  assert.equal(panel(model, "target").value, report.target.achievement);
  assert.equal(panel(model, "target").sentence, `Đã đạt mục tiêu ${formatMoney(3_100_000)}.`);
  assert.equal(panel(model, "best-day").value, 1_000_000);
  assert.equal(panel(model, "best-day").sentence, "Thứ Bảy, 12/12/2026, với 2 đơn.");
  // December 13 had no order: one rest day in 7 keeps the streak and is not counted.
  assert.equal(panel(model, "streak").value, 30);
  assert.equal(panel(model, "streak").sentence, "Từ 01/12/2026 đến 31/12/2026, chỉ nghỉ 1 ngày mà chuỗi không đứt.");
  assert.equal(panel(model, "cash").value, 3_900_000);
});

test("the product of the month and the biggest riser: named apart, or once when they are the same", () => {
  assert.equal(panel(recap(fullYearEnd, "2026-12"), "product").subject, "Kem chống nắng");
  assert.equal(panel(recap(fullYearEnd, "2026-12"), "product").note, `Tăng mạnh nhất so với tháng 11/2026 (+${formatMoney(900_000)}): Nồi chiên`);
  const one = modelOf([{ account: "A", rows: [...days("A", "2026-11", 1, 30, 100), ...days("A", "2026-12", 1, 31, 200)] }]);
  assert.equal(panel(recap(one, "2026-12"), "product").note, "Cũng là sản phẩm tăng mạnh nhất so với tháng 11/2026.");
});

test("a partly imported month says so and is not compared with the month before", () => {
  const model = modelOf([{ account: "A", rows: [...days("A", "2026-11", 1, 30, 100_000), ...days("A", "2026-12", 1, 5, 100_000)] }], { A: { "2026-12": { value: 100_000 } } });
  const partial = recap(model, "2026-12", { accounts: ["A"] });
  assert.deepEqual(partial.warnings, ["Tháng này chưa nhập đủ (ước tính): Mẹ và Bé, thiếu 06/12/2026–31/12/2026."]);
  assert.equal(panel(partial, "commission").sentence, "Chưa so được với tháng 11/2026 vì tháng này chưa nhập đủ.");
  assert.match(panel(partial, "target").sentence, /^Theo số đã nhập: chưa đạt mục tiêu .*, còn thiếu /);
  assert.equal(panel(partial, "product").note, undefined);
  assert.equal(panel(partial, "streak").note, "Tháng còn ngày chưa nhập nên chuỗi thật có thể dài hơn.");
});

test("no month before, or one with days missing, gives no comparison and no riser", () => {
  const first = recap(modelOf([{ account: "A", rows: days("A", "2026-12", 1, 31, 100) }]), "2026-12");
  assert.equal(panel(first, "commission").sentence, "Chưa so được với tháng 11/2026 vì tháng đó chưa được nhập.");
  assert.equal(panel(first, "product").note, undefined);
  const gap = recap(modelOf([{ account: "A", rows: [...days("A", "2026-11", 10, 30, 100), ...days("A", "2026-12", 1, 31, 100)] }]), "2026-12");
  assert.equal(panel(gap, "commission").sentence, "Chưa so được với tháng 11/2026 vì tháng đó chưa nhập đủ.");
  assert.equal(panel(gap, "product").note, undefined);
});

test("without a target the panel is left out; accounts with their own target are counted", () => {
  const files = [{ account: "A", rows: days("A", "2026-12", 1, 31, 100_000) }, { account: "B", rows: days("B", "2026-12", 1, 31, 100_000) }];
  assert.equal(panel(recap(modelOf(files), "2026-12"), "target"), undefined);
  const own = panel(recap(modelOf(files, { A: { "2026-12": { value: 100_000 } }, B: { "2026-12": { value: 200_000 } } }), "2026-12"), "target");
  assert.equal(recapFigure(own), "1/2");
  assert.equal(own.sentence, "Còn 1 tài khoản có mục tiêu riêng chưa đạt.");
});

test("an account that was never imported: its target is not judged as missed, nor its month as empty", () => {
  const files = [{ account: "A", rows: days("A", "2026-12", 1, 31, 100_000) }];
  const own = panel(recap(modelOf(files, { A: { "2026-12": { value: 50_000 } }, B: { "2026-12": { value: 50_000 } } }, ["B"]), "2026-12"), "target");
  assert.deepEqual([recapFigure(own), own.sentence], ["1/2", "Theo số đã nhập: còn 1 tài khoản có mục tiêu riêng chưa đạt."]);
  const quiet = modelOf([{ account: "A", rows: [line("A", "2026-09-01", 100), line("A", "2026-12-31", 100)] }], {}, ["B"]);
  assert.equal(recap(quiet, "2026-10").empty, "Chưa thấy đơn nào của tháng 10/2026 trong các tệp đã nhập.");
});

test("a month just short of its target never reads 100%, and a count on its way up stays whole", () => {
  const model = recap(modelOf([{ account: "A", rows: [...days("A", "2026-12", 1, 30, 100_000), line("A", "2026-12-31", 99_000)] }], { A: { "2026-12": { value: 100_000 } } }), "2026-12", { accounts: ["A"] });
  const target = panel(model, "target");
  assert.equal(recapFigure(target), "99,9%");
  assert.match(target.sentence, /^Chưa đạt mục tiêu/);
  assert.equal(recapFigure(panel(model, "streak"), 12.667), "13 ngày");
});

test("hidden amounts: no panel, sentence or warning carries one, counts and percentages stay", () => {
  for (const accounts of [["A"], []]) {
    const model = recap(fullYearEnd, "2026-12", { accounts, hidden: true });
    assert.doesNotMatch(words(model), /₫|•/);
    assert.equal(model.panels.length, 6);
    assert.equal(recapFigure(panel(model, "commission")), "+30,0%");
    assert.equal(recapFigure(panel(model, "best-day")), "2 đơn");
    assert.equal(recapFigure(panel(model, "cash")), "31 dòng đơn");
  }
  const first = recap(modelOf([{ account: "A", rows: days("A", "2026-12", 1, 31, 100) }]), "2026-12", { hidden: true });
  assert.doesNotMatch(words(first), /₫|•/);
  assert.equal(recapFigure(panel(first, "commission")), "31 đơn");
});

test("hidden names: the scope and the warnings number the accounts instead", () => {
  const model = modelOf([{ account: "A", rows: days("A", "2026-12", 1, 5, 100) }, { account: "B", rows: days("B", "2026-12", 1, 31, 100) }]);
  assert.match(words(recap(model, "2026-12", { accounts: ["A", "B"] })), /Mẹ và Bé \+ Đồ gia dụng/);
  const hidden = recap(model, "2026-12", { accounts: ["A", "B"], hideNames: true });
  assert.equal(hidden.scope, "Tài khoản 1 + Tài khoản 2");
  assert.doesNotMatch(words(hidden), /Mẹ và Bé|Đồ gia dụng/);
  assert.equal(recap(model, "2026-12", { hideNames: true }).scope, "Tất cả tài khoản");
  assert.deepEqual(recap(model, "2026-12", { hideNames: true }).warnings, ["Tháng này chưa nhập đủ (ước tính): Tài khoản 1, thiếu 06/12/2026–31/12/2026."]);
});

test("a month without orders shows no zeros, and one nobody imported is told apart", () => {
  const model = modelOf([{ account: "A", rows: [...days("A", "2026-09", 1, 30, 100), line("A", "2026-12-31", 100)] }]);
  const none = recap(model, "2026-10");
  assert.deepEqual([none.panels, none.empty], [[], "Không có đơn nào trong tháng 10/2026."]);
  assert.equal(recap(model, "2026-08").empty, "Chưa nhập tệp TikTok nào của tháng 08/2026.");
});

test("December and January: the month before and the settlement month cross the year", () => {
  const model = modelOf([{ account: "A", rows: [
    ...days("A", "2025-12", 1, 31, 200, { settlement_date: "2026-01-15 10:00:00" }),
    ...days("A", "2026-01", 1, 31, 100, { settlement_date: null, status: "pending", final_received: null }),
  ] }]);
  const january = recap(model, "2026-01");
  assert.match(panel(january, "commission").sentence, /^Giảm 50,0% .* so với tháng 12\/2025\.$/);
  assert.equal(panel(january, "cash").value, 31 * 200);
  assert.equal(panel(recap(model, "2025-12"), "cash"), undefined);
  assert.equal(monthsBack(1, "2026-01"), "2025-12");
  assert.equal(justFinishedMonth("2026-01-01"), "2025-12");
});

test("the month changes at midnight in Vietnam and the invitation lasts seven days", () => {
  assert.equal(justFinishedMonth(vietnamToday(Date.parse("2026-12-31T16:59:59Z"))), null);
  assert.equal(justFinishedMonth(vietnamToday(Date.parse("2026-12-31T17:00:00Z"))), "2026-12");
  assert.equal(justFinishedMonth(vietnamToday(Date.parse("2027-01-07T16:59:59Z"))), "2026-12");
  assert.equal(justFinishedMonth(vietnamToday(Date.parse("2027-01-07T17:00:00Z"))), null);
});

test("previous and next go to months with orders, never past the month that ended last", () => {
  assert.deepEqual(orderMonths(modelOf([{ account: "A", rows: [line("A", "2026-12-31", 1), line("A", "2026-09-01", 1), line("A", "2027-01-02", 1)] }]), ["A"]), ["2026-09", "2026-12", "2027-01"]);
  const months = ["2026-09", "2026-12", "2027-01"];
  assert.deepEqual(neighbourMonths(months, "2026-12", "2026-12"), { older: "2026-09", newer: null });
  assert.deepEqual(neighbourMonths(months, "2026-09", "2026-12"), { older: null, newer: "2026-12" });
  // The month that just ended stays reachable even when it has no order yet.
  assert.deepEqual(neighbourMonths(["2026-09"], "2026-09", "2026-12"), { older: null, newer: "2026-12" });
  assert.deepEqual(neighbourMonths([], "2026-12", "2026-12"), { older: null, newer: null });
});
