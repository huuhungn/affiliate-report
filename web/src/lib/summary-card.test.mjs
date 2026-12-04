import assert from "node:assert/strict";
import test from "node:test";

import * as format from "./format.ts";
import { dashboardSummaryText, summaryCardModel } from "./summary.ts";

const IMPORTED_AT = "2026-03-20T09:05:00";
const HOUR = 3_600_000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const money = (value) => format.formatMoney(value);
const NAMES = { SHOP_A: "Gian hàng chính — SHOP_A", SHOP_B: "Shop phụ — SHOP_B", SHOP_C: "Kho Hà Nội — SHOP_C" };

function analytics(overrides = {}) {
  return {
    filters: { accounts: ["SHOP_A"], start: "2026-03-01", end: "2026-03-31", statuses: [], group_by: "day", top: 10 },
    summary: { actual_commission: 1234567, actual_gmv: 12345678, orders: 42, final_received: 987654 },
    target: null,
    data_quality: { latest_import_at: IMPORTED_AT, account_freshness: [] },
    ...overrides,
  };
}

function input(overrides = {}) {
  const data = overrides.analytics ?? analytics();
  const accountLabels = data.filters.accounts.length ? data.filters.accounts.map((code) => NAMES[code]) : ["Tất cả tài khoản"];
  return { accountLabels, accountLabel: (code) => NAMES[code] ?? code, analytics: data, ...overrides };
}

const card = (overrides, hide = false) => summaryCardModel(input(overrides), format, hide);

test("a month with a target draws the scope, the four headline figures, the target bar and the data time", () => {
  const target = { monthly_target: 3000000, achievement: 0.4122, remaining_days: 11, required_per_remaining_day: 160494, projected_month_end: 1913579 };
  assert.deepEqual(card({ analytics: analytics({ target }) }), {
    title: "Báo cáo TikTok Affiliate",
    scope: ["Tài khoản: Gian hàng chính — SHOP_A", "Thời gian: 01/03/2026 đến 31/03/2026"],
    kpis: [
      { label: "Hoa hồng thực tế", value: money(1234567) },
      { label: "GMV thực tế", value: money(12345678) },
      { label: "Đơn hàng", value: "42" },
      { label: "Đã nhận cuối cùng", value: money(987654) },
    ],
    empty: null,
    target: { label: "Mục tiêu trong kỳ", value: money(3000000), achievement: "đã đạt 41.2%", progress: 0.4122 },
    warnings: [],
    asOf: `Dữ liệu cập nhật: ${format.formatDateTime(IMPORTED_AT)}`,
    filename: "tom-tat-affiliate-2026-03-01_2026-03-31.png",
  });
});

test("no target leaves the target block out instead of drawing an empty bar", () => {
  assert.equal(card().target, null);
  // A KPI row alone, inside one month, is no target either: the API sent none for the scope.
  assert.equal(card({ kpi: { monthly_target: 3000000, target_achievement: 0.5 } }).target, null);
});

test("a target without an achievement shows the amount and no bar", () => {
  const target = { monthly_target: 3000000, achievement: null, remaining_days: 11, required_per_remaining_day: 0, projected_month_end: null };
  assert.deepEqual(card({ analytics: analytics({ target }) }).target, { label: "Mục tiêu trong kỳ", value: money(3000000), achievement: null, progress: null });
});

test("an exceeded target says the real percent but fills the bar only to the end", () => {
  const target = { monthly_target: 1000000, achievement: 1.1, remaining_days: 5, required_per_remaining_day: 0, projected_month_end: 1400000 };
  assert.deepEqual(card({ analytics: analytics({ target }) }).target, { label: "Mục tiêu trong kỳ", value: money(1000000), achievement: "đã đạt 110.0%", progress: 1 });
});

test("a cross-month range draws the scope target the dashboard ring shows", () => {
  const filters = { ...analytics().filters, start: "2026-02-15", end: "2026-03-31" };
  const model = card({ analytics: analytics({ filters }), kpi: { monthly_target: 4500000, target_achievement: 0.25 } });
  assert.deepEqual(model.target, { label: "Mục tiêu cả phạm vi", value: money(4500000), achievement: "đã đạt 25.0%", progress: 0.25 });
});

test("nothing imported draws the no-data line instead of zeros", () => {
  const model = card({ analytics: analytics({ data_quality: { latest_import_at: null, account_freshness: [{ account: "SHOP_A", last_import_at: null }] } }) });
  assert.deepEqual(
    { kpis: model.kpis, empty: model.empty, target: model.target, warnings: model.warnings, asOf: model.asOf },
    { kpis: [], empty: "Chưa có số liệu vì chưa nhập file TikTok nào cho phạm vi này.", target: null, warnings: [], asOf: "Dữ liệu cập nhật: chưa có lần nhập nào" },
  );
});

test("a status filter and an open range are part of the drawn scope", () => {
  const filters = { ...analytics().filters, start: null, end: null, statuses: ["Đã hoàn tất"] };
  const model = card({ analytics: analytics({ filters }) });
  assert.deepEqual(model.scope, ["Tài khoản: Gian hàng chính — SHOP_A", "Thời gian: toàn bộ", `Trạng thái: ${format.statusLabel("Đã hoàn tất")}`]);
  assert.equal(model.filename, "tom-tat-affiliate-toan-bo.png");
});

const stale = ago(5 * 24 * HOUR);
const warned = () => analytics({
  filters: { ...analytics().filters, accounts: ["SHOP_A", "SHOP_B"] },
  data_quality: {
    latest_import_at: IMPORTED_AT,
    account_freshness: [{ account: "SHOP_A", last_import_at: ago(HOUR) }, { account: "SHOP_B", last_import_at: stale }, { account: "SHOP_C", last_import_at: null }],
    range_coverage: [{ account: "SHOP_A", not_imported: [{ start: "2026-03-03", end: "2026-03-04" }], final: false }, { account: "SHOP_B", not_imported: [], final: false }],
  },
});

test("the not fully imported warnings use the text summary's lines", () => {
  const data = warned();
  const model = card({ analytics: data });
  assert.deepEqual(model.warnings, [
    "Chưa nhập file TikTok: Kho Hà Nội — SHOP_C",
    "Chưa nhập đủ kỳ này (ước tính): Gian hàng chính — SHOP_A (chưa nhập 03/03/2026–04/03/2026)",
    `Lâu chưa nhập: Shop phụ — SHOP_B (lần cuối ${format.formatDateTime(stale)})`,
  ]);
  const text = dashboardSummaryText(input({ analytics: data }), format).split("\n");
  for (const line of [...model.scope, ...model.warnings, model.asOf]) assert.ok(text.includes(line), line);
});

test("hiding account names numbers the scope first, then the other warned accounts, and keeps the numbers", () => {
  const model = card({ analytics: warned() }, true);
  assert.deepEqual(model.scope.slice(0, 1), ["Tài khoản: Tài khoản 1 + Tài khoản 2"]);
  assert.deepEqual(model.warnings, [
    "Chưa nhập file TikTok: Tài khoản 3",
    "Chưa nhập đủ kỳ này (ước tính): Tài khoản 1 (chưa nhập 03/03/2026–04/03/2026)",
    `Lâu chưa nhập: Tài khoản 2 (lần cuối ${format.formatDateTime(stale)})`,
  ]);
  const drawn = JSON.stringify(model);
  for (const leak of ["SHOP_", "Gian hàng", "Shop phụ", "Kho Hà Nội"]) assert.ok(!drawn.includes(leak), leak);
  // Only the names change: the figures and the rest stay the same.
  const shown = card({ analytics: warned() });
  assert.deepEqual({ ...model, scope: model.scope.slice(1), warnings: [] }, { ...shown, scope: shown.scope.slice(1), warnings: [] });
});

test("hiding names on the whole scope keeps the all-accounts label and numbers warned accounts in the API's order", () => {
  // With no account chosen the API still lists every permitted account in filters.accounts.
  const model = card({ analytics: warned(), accountLabels: ["Tất cả tài khoản"], selectedAccounts: [] }, true);
  assert.equal(model.scope[0], "Tài khoản: Tất cả tài khoản");
  assert.deepEqual(model.warnings.map((line) => line.match(/Tài khoản \d/g)), [["Tài khoản 3"], ["Tài khoản 1"], ["Tài khoản 2"]]);
});

test("a zero target is no target on the card, as on the dashboard", () => {
  const target = { monthly_target: 0, achievement: null, remaining_days: 11, required_per_remaining_day: 0, projected_month_end: null };
  assert.equal(card({ analytics: analytics({ target }) }).target, null);
});
