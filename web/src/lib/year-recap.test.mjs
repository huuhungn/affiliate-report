import assert from "node:assert/strict";
import test from "node:test";
import { analytics } from "./engine/analytics.ts";
import { cashflow } from "./engine/cashflow.ts";
import { row } from "./engine/engine-testkit.mjs";
import { buildReportModel } from "./engine/report-model.ts";
import { orderMonths } from "./engine/reports.ts";
import { formatMoney } from "./format.ts";
import { recapFigure } from "./month-recap.ts";
import { yearRecap } from "./year-recap.ts";

const NAMES = { A: "Mẹ và Bé", B: "Đồ gia dụng" };
const NOW = Date.parse("2027-01-03T05:00:00Z");
let serial = 0;
const line = (day, commission, { account = "A", ...extra } = {}) => row(`${account}|O-${++serial}|S-1`, 0, {
  account, order_id: `O-${serial}`, order_date: `${day} 09:00:00`, status: "settled", estimated_commission: commission, final_received: commission, settlement_date: `${day} 20:00:00`,
  product_id: "p1", product_name: "Kem chống nắng", shop_id: "s1", shop_name: "Shop", ...extra,
});

function recap(rows, { hidden = false, hideNames = false, year = "2026", accounts = ["A"] } = {}) {
  // One file per account and run of rows: an array of arrays is several files.
  const files = (Array.isArray(rows[0]) ? rows : [rows]).map((part, index) => ({ id: `b${index}`, account: part[0].account, order: NOW - 86_400_000 + index * 1000, rows: part }));
  const model = buildReportModel(
    { batches: files.map(({ id, order, rows: part }) => ({ id, order, rows: part })) },
    files.map(({ id, account, order }) => ({ id, account, filename: "x.xlsx", order, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: null })),
    { accounts: Object.fromEntries(accounts.map((code, displayOrder) => [code, { displayName: NAMES[code], displayOrder, active: true }])), targets: {} },
  );
  const report = analytics(model, { account: accounts, start: `${year}-01-01`, end: `${year}-12-31`, like_for_like: true }, NOW);
  return yearRecap({ analytics: report, cash: cashflow(model, accounts), year, hidden, selectedAccounts: accounts,
    firstMonths: Object.fromEntries(accounts.map((code) => [code, orderMonths(model, [code])[0] ?? null])), accountLabels: accounts.map((code) => NAMES[code]), accountLabel: (code) => NAMES[code] }, hideNames);
}

const YEAR = [
  line("2025-12-31", 9_000_000), // the years on both sides stay out
  line("2026-01-01", 100_000),
  line("2026-06-10", 100_000),
  line("2026-11-11", 500_000, { product_id: "p2", product_name: "Nồi chiên" }),
  line("2026-11-12", 100_000),
  line("2026-12-31", 200_000, { product_id: "p3", product_name: "Khăn", settlement_date: "2027-01-15 20:00:00" }),
  line("2027-01-01", 9_000_000),
];
const panel = (model, id) => model.panels.find((item) => item.id === id);

test("a whole year: its own total, best month and day, product, streak and money by settlement date", () => {
  const model = recap(YEAR);
  assert.deepEqual(model.panels.map((item) => item.id), ["commission", "best-month", "best-day", "product", "streak", "cash"]);
  assert.deepEqual([model.title, model.filename, model.scope, model.empty, model.warnings], ["Tổng kết năm 2026", "tong-ket-nam-2026.png", "Mẹ và Bé", null, []]);
  assert.equal(panel(model, "commission").value, 1_000_000);
  assert.equal(panel(model, "commission").sentence, "Từ 5 đơn trong 4 tháng có đơn.");
  assert.equal(panel(model, "best-month").value, 600_000);
  assert.equal(panel(model, "best-month").sentence, "Tháng 11/2026, bằng 60,0% hoa hồng cả năm.");
  assert.equal(panel(model, "best-day").sentence, "Thứ Tư, 11/11/2026, với 1 đơn.");
  assert.deepEqual([panel(model, "product").label, panel(model, "product").subject], ["Sản phẩm của năm", "Nồi chiên"]);
  assert.equal(panel(model, "streak").value, 2);
  // December's order was paid in January, so it is next year's money.
  assert.deepEqual([panel(model, "cash").label, panel(model, "cash").value], ["Tiền đã nhận trong năm", 800_000]);
  assert.match(panel(model, "cash").sentence, /^Theo 4 dòng đơn/);
});

test("hidden amounts and names: counts and percentages only, no account name", () => {
  const model = recap(YEAR, { hidden: true, hideNames: true });
  const words = JSON.stringify([model, model.panels.map((item) => recapFigure(item))]);
  assert.doesNotMatch(words, /₫|Mẹ và Bé/);
  assert.equal(recapFigure(panel(model, "commission")), "5 đơn");
  assert.equal(recapFigure(panel(model, "best-month")), "60,0%");
  assert.equal(panel(model, "best-month").sentence, "Phần hoa hồng cả năm đến từ tháng 11/2026.");
});

test("the time before an account's first file is told apart from files that are missing", () => {
  const both = { accounts: ["A", "B"] };
  const full = [line("2026-01-01", 100_000), line("2026-12-31", 100_000)];
  const first = (model) => [panel(model, "commission").sentence, model.warnings];
  assert.deepEqual(first(recap([full, [line("2026-07-01", 1, { account: "B" }), line("2026-12-31", 1, { account: "B" })]], both)),
    ["Từ 4 đơn trong 3 tháng có đơn; Đồ gia dụng có số liệu từ 01/07/2026.", []]);
  // It began after the year: nothing is missing from it.
  assert.deepEqual(first(recap([full, [line("2027-01-01", 1, { account: "B" })]], both)), ["Từ 2 đơn trong 2 tháng có đơn.", []]);
  // Files of 2025 and none of 2026, or 2026 from April on only: those files are missing.
  assert.deepEqual(first(recap([full, [line("2025-06-01", 1, { account: "B" })]], both)),
    ["Từ 2 đơn trong 2 tháng có đơn.", ["Năm 2026 chưa nhập đủ (ước tính): Đồ gia dụng, thiếu 01/01/2026–31/12/2026."]]);
  assert.deepEqual(first(recap([[line("2025-12-01", 1)], [line("2026-04-01", 1), line("2026-12-31", 1)]])),
    ["Từ 2 đơn trong 2 tháng có đơn.", ["Năm 2026 chưa nhập đủ (ước tính): Mẹ và Bé, thiếu 01/01/2026–31/03/2026."]]);
});

test("a leap year is read day by day to its end", () => {
  const model = recap([line("2024-01-01", 100_000), line("2024-02-29", 300_000), line("2024-12-31", 100_000)], { year: "2024" });
  assert.equal(panel(model, "best-day").sentence, "Thứ Năm, 29/02/2024, với 1 đơn.");
  assert.deepEqual(model.warnings, []);
});

test("a month that lost money leaves the best month without a share of the year", () => {
  const rows = [line("2026-01-01", 1000), line("2026-02-01", -1000), line("2026-12-31", 100)];
  assert.equal(panel(recap(rows), "best-month").sentence, "Tháng 01/2026.");
  assert.equal(panel(recap(rows, { hidden: true }), "best-month"), undefined);
});

test("one month of orders has no best month; days without a file are said; a year without orders is empty", () => {
  const model = recap([line("2026-03-01", 100_000), line("2026-03-02", 300_000)]);
  assert.equal(panel(model, "best-month"), undefined);
  assert.equal(panel(model, "commission").sentence, "Từ 2 đơn trong 1 tháng có đơn, số liệu bắt đầu từ 01/03/2026.");
  // The time before the first file is no warning, the days after the last one are.
  assert.deepEqual(model.warnings, ["Năm 2026 chưa nhập đủ (ước tính): Mẹ và Bé, thiếu 03/03/2026–31/12/2026."]);
  assert.match(panel(model, "streak").note, /^Năm còn ngày chưa nhập/);
  assert.equal(recap([line("2026-03-01", 100_000)], { year: "2025" }).empty, "Chưa nhập tệp TikTok nào của năm 2025.");
  const refunded = recap([line("2026-03-01", 0), line("2026-04-01", 0)]);
  assert.equal(panel(refunded, "best-month"), undefined);
  assert.equal(panel(refunded, "commission").value, 0);
  assert.equal(recapFigure(panel(refunded, "commission")), formatMoney(0));
});
