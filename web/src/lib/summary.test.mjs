import assert from "node:assert/strict";
import test from "node:test";

import * as format from "./format.ts";
import { dashboardSummaryText, importGapsText } from "./summary.ts";

const IMPORTED_AT = "2026-03-20T09:05:00";

function analytics(overrides = {}) {
  return {
    filters: { accounts: ["SHOP_A"], start: "2026-03-01", end: "2026-03-31", statuses: [], group_by: "day", top: 10 },
    summary: { actual_commission: 1234567, actual_gmv: 12345678, orders: 42 },
    target: null,
    data_quality: { latest_import_at: IMPORTED_AT, account_freshness: [] },
    ...overrides,
  };
}

function text(input) {
  return dashboardSummaryText({ accountLabels: ["Gian hàng chính — SHOP_A"], accountLabel: (code) => code, analytics: analytics(), ...input }, format);
}

const money = (value) => format.formatMoney(value);
const asOf = `Dữ liệu cập nhật: ${format.formatDateTime(IMPORTED_AT)}`;

test("summary of a current month with a target lists the API pace figures", () => {
  const target = {
    monthly_target: 3000000,
    actual_commission: 1234567,
    remaining: 1765433,
    achievement: 0.4122,
    elapsed_days: 20,
    scope_days: 31,
    remaining_days: 11,
    required_per_remaining_day: 160494,
    projected_month_end: 1913579,
    projected_achievement: 0.6378,
  };
  const summary = { actual_commission: 1234567, actual_gmv: 12345678, orders: 42, latest_order_date: "2026-03-20T08:30:00" };
  assert.equal(text({ analytics: analytics({ target, summary }), cancelledCommission: 25000 }), [
    "Báo cáo TikTok Affiliate",
    "Tài khoản: Gian hàng chính — SHOP_A",
    "Thời gian: 01/03/2026 đến 31/03/2026",
    `Hoa hồng thực tế: ${money(1234567)}`,
    `GMV thực tế: ${money(12345678)}`,
    "Đơn hàng: 42",
    `Hoa hồng bị hủy: ${money(25000)}`,
    `Mục tiêu trong kỳ: ${money(3000000)}, đã đạt 41.2%`,
    `Cần đạt mỗi ngày: ${money(160494)} (còn 11 ngày)`,
    `Dự báo đến 31/03/2026: ${money(1913579)}`,
    `Đơn mới nhất trong kỳ: ${format.formatDateTime("2026-03-20T08:30:00")}`,
    asOf,
  ].join("\n"));
});

test("a partial-month range labels the API target and forecast by that range, not the month", () => {
  const target = { monthly_target: 700000, achievement: 0.5, remaining_days: 3, required_per_remaining_day: 116667, projected_month_end: 612500 };
  const filters = { ...analytics().filters, start: "2026-03-14", end: "2026-03-20" };
  const result = text({ analytics: analytics({ target, filters }) });
  assert.match(result, /^Thời gian: 14\/03\/2026 đến 20\/03\/2026$/m);
  assert.match(result, /^Mục tiêu trong kỳ: .+, đã đạt 50\.0%$/m);
  assert.match(result, /^Dự báo đến 20\/03\/2026: /m);
  assert.doesNotMatch(result, /tháng/);
});

test("a reached target hides the zero required-per-day line the API sends", () => {
  const target = { monthly_target: 1000000, achievement: 1.1, remaining_days: 5, required_per_remaining_day: 0, projected_month_end: 1400000 };
  const result = text({ analytics: analytics({ target }) });
  assert.match(result, /đã đạt 110\.0%/);
  assert.doesNotMatch(result, /Cần đạt/);
});

test("summary without a target skips target lines and zero cancelled commission", () => {
  const result = text({ cancelledCommission: 0 });
  assert.equal(result.split("\n").length, 7);
  assert.doesNotMatch(result, /Mục tiêu|Cần đạt|Dự báo|bị hủy/);
  assert.equal(result.split("\n").at(-1), asOf);
});

test("a past month target shows achievement but no pace the API did not send", () => {
  const target = { monthly_target: 1000000, achievement: 1.25, remaining_days: 0, required_per_remaining_day: null, projected_month_end: null };
  const result = text({ analytics: analytics({ target }) });
  assert.match(result, /\nMục tiêu trong kỳ: .+, đã đạt 125\.0%\n/);
  assert.doesNotMatch(result, /Cần đạt|Dự báo/);
});

test("a single-account target comes from the KPI row like the dashboard target panel", () => {
  const target = { monthly_target: null, achievement: null, remaining_days: 11, required_per_remaining_day: null, projected_month_end: 1913579 };
  const result = text({ analytics: analytics({ target }), kpi: { monthly_target: 62000, target_achievement: 0.645 } });
  assert.match(result, /\nMục tiêu trong kỳ: .+, đã đạt 64\.5%\n/);
  assert.match(result, /^Dự báo đến 31\/03\/2026: /m);
  assert.doesNotMatch(result, /Cần đạt/);
});

test("a KPI row alone does not add a target when the API sent no month target scope", () => {
  const result = text({ kpi: { monthly_target: 62000, target_achievement: 0.645 } });
  assert.doesNotMatch(result, /Mục tiêu/);
});

test("summary for several accounts names each account and the status filter", () => {
  const result = dashboardSummaryText({
    accountLabels: ["Gian hàng chính — SHOP_A", "SHOP_B"],
    analytics: analytics({ filters: { ...analytics().filters, accounts: ["SHOP_A", "SHOP_B"], statuses: ["settled", "pending"] } }),
  }, format);
  assert.match(result, /^Tài khoản: Gian hàng chính — SHOP_A \+ SHOP_B$/m);
  assert.match(result, /^Trạng thái: Đã quyết toán, Đang chờ quyết toán$/m);
});

test("summary with nothing imported says so instead of printing zeros", () => {
  const result = text({
    analytics: analytics({ summary: { actual_commission: 0, actual_gmv: 0, orders: 0 }, data_quality: { latest_import_at: null } }),
  });
  assert.equal(result, [
    "Báo cáo TikTok Affiliate",
    "Tài khoản: Gian hàng chính — SHOP_A",
    "Thời gian: 01/03/2026 đến 31/03/2026",
    "Chưa có số liệu vì chưa nhập file TikTok nào cho phạm vi này.",
    "Dữ liệu cập nhật: chưa có lần nhập nào",
  ].join("\n"));
  assert.doesNotMatch(result, /0 ₫|Đơn hàng/);
});

test("imported data with no orders in range keeps the real zeros", () => {
  const result = text({ analytics: analytics({ summary: { actual_commission: 0, actual_gmv: 0, orders: 0 } }) });
  assert.match(result, /^Đơn hàng: 0$/m);
  assert.equal(result.split("\n").at(-1), asOf);
});

test("summary without a date range says it covers everything", () => {
  const result = text({ analytics: analytics({ filters: { ...analytics().filters, start: null, end: null } }) });
  assert.match(result, /^Thời gian: toàn bộ$/m);
});

test("a one-sided date range reads naturally", () => {
  const filters = analytics().filters;
  assert.match(text({ analytics: analytics({ filters: { ...filters, end: null } }) }), /^Thời gian: từ 01\/03\/2026$/m);
  assert.match(text({ analytics: analytics({ filters: { ...filters, start: null } }) }), /^Thời gian: đến 31\/03\/2026$/m);
});

const HOUR = 3_600_000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const shop = (code) => `Shop ${code}`;
const freshness = (...rows) => ({ latest_import_at: IMPORTED_AT, account_freshness: rows });

test("an in-scope account that was never imported is named after the totals", () => {
  const result = text({
    accountLabel: shop,
    analytics: analytics({ data_quality: freshness({ account: "SHOP_A", last_import_at: ago(HOUR) }, { account: "SHOP_B", last_import_at: null }) }),
  });
  assert.match(result, /^Hoa hồng thực tế: /m);
  assert.deepEqual(result.split("\n").slice(-2), [asOf, "Chưa nhập file TikTok: Shop SHOP_B"]);
});

test("a stale in-scope account is named with its last import time", () => {
  const stale = ago(5 * 24 * HOUR);
  const result = text({
    accountLabel: shop,
    analytics: analytics({ data_quality: freshness({ account: "SHOP_A", last_import_at: ago(HOUR) }, { account: "SHOP_B", last_import_at: stale }) }),
  });
  assert.deepEqual(result.split("\n").slice(-2), [asOf, `Lâu chưa nhập: Shop SHOP_B (lần cuối ${format.formatDateTime(stale)})`]);
  assert.doesNotMatch(result, /Chưa nhập file/);
});

test("never-imported and stale accounts each get their own line", () => {
  const stale = ago(4 * 24 * HOUR);
  const result = text({
    accountLabel: shop,
    analytics: analytics({ data_quality: freshness(
      { account: "SHOP_A", last_import_at: stale },
      { account: "SHOP_B", last_import_at: null },
      { account: "SHOP_C", last_import_at: null },
    ) }),
  });
  assert.deepEqual(result.split("\n").slice(-3), [
    asOf,
    "Chưa nhập file TikTok: Shop SHOP_B, Shop SHOP_C",
    `Lâu chưa nhập: Shop SHOP_A (lần cuối ${format.formatDateTime(stale)})`,
  ]);
});

test("fresh in-scope accounts add no freshness lines", () => {
  const result = text({
    accountLabel: shop,
    analytics: analytics({ data_quality: freshness({ account: "SHOP_A", last_import_at: ago(HOUR) }, { account: "SHOP_B", last_import_at: ago(2 * 24 * HOUR) }) }),
  });
  assert.equal(result.split("\n").at(-1), asOf);
  assert.doesNotMatch(result, /Chưa nhập file TikTok:|Lâu chưa nhập/);
});

// range_coverage (API data_quality): per imported account, the closed days of the range its imports do not
// cover and whether the range is final (closed, fully imported, nothing pending or unknown).
const rangeCoverage = (account, notImported = [], final = false) => ({ account, not_imported: notImported, final });
const gap = (start, end = start) => ({ start, end });
const withRange = (rows, coverage) => ({ ...freshness(...rows), range_coverage: coverage });

test("a final closed range drops the stale line: a later import cannot change it", () => {
  const result = text({
    accountLabel: shop,
    analytics: analytics({ data_quality: withRange(
      [{ account: "SHOP_A", last_import_at: ago(HOUR) }, { account: "SHOP_B", last_import_at: ago(5 * 24 * HOUR) }],
      [rangeCoverage("SHOP_A", [], true), rangeCoverage("SHOP_B", [], true)],
    ) }),
  });
  assert.equal(result.split("\n").at(-1), asOf);
  assert.doesNotMatch(result, /Lâu chưa nhập|Chưa nhập đủ/);
});

test("a range the API does not call final keeps the stale line (unsettled lines, or a range including today)", () => {
  const stale = ago(5 * 24 * HOUR);
  const result = text({
    accountLabel: shop,
    analytics: analytics({ data_quality: withRange([{ account: "SHOP_B", last_import_at: stale }], [rangeCoverage("SHOP_B", [], false)]) }),
  });
  assert.deepEqual(result.split("\n").slice(-2), [asOf, `Lâu chưa nhập: Shop SHOP_B (lần cuối ${format.formatDateTime(stale)})`]);
});

test("an account whose imports do not cover the range is named with the days, as an estimate", () => {
  const result = text({
    accountLabel: shop,
    analytics: analytics({ data_quality: withRange(
      [{ account: "SHOP_A", last_import_at: ago(HOUR) }, { account: "SHOP_B", last_import_at: ago(HOUR) }],
      [rangeCoverage("SHOP_A"), rangeCoverage("SHOP_B", [gap("2026-03-03", "2026-03-04"), gap("2026-03-06")])],
    ) }),
  });
  // A recent import does not hide the gap, and the wording never claims orders are missing.
  assert.deepEqual(result.split("\n").slice(-2), [asOf, "Chưa nhập đủ kỳ này (ước tính): Shop SHOP_B (chưa nhập 03/03/2026–04/03/2026, 06/03/2026)"]);
  assert.doesNotMatch(result, /Lâu chưa nhập|thiếu đơn/i);
});

test("never-imported, not fully imported and stale accounts each get their own line", () => {
  const stale = ago(4 * 24 * HOUR);
  const result = text({
    accountLabel: shop,
    analytics: analytics({ data_quality: withRange(
      [{ account: "SHOP_A", last_import_at: stale }, { account: "SHOP_B", last_import_at: null }],
      // A never-imported account is not in range_coverage: the never line alone names it.
      [rangeCoverage("SHOP_A", [gap("2026-03-01", "2026-03-31")])],
    ) }),
  });
  assert.deepEqual(result.split("\n").slice(-4), [
    asOf,
    "Chưa nhập file TikTok: Shop SHOP_B",
    "Chưa nhập đủ kỳ này (ước tính): Shop SHOP_A (chưa nhập 01/03/2026–31/03/2026)",
    `Lâu chưa nhập: Shop SHOP_A (lần cuối ${format.formatDateTime(stale)})`,
  ]);
});

test("importGapsText names a one-day gap once and counts the ranges past the limit", () => {
  assert.equal(importGapsText([gap("2026-03-06")]), "06/03/2026");
  assert.equal(
    importGapsText([gap("2026-03-01", "2026-03-02"), gap("2026-03-04"), gap("2026-03-06", "2026-03-07"), gap("2026-03-09"), gap("2026-03-11")]),
    "01/03/2026–02/03/2026, 04/03/2026, 06/03/2026–07/03/2026 và 2 khoảng khác",
  );
});

test("no in-scope account imported keeps the single no-data line", () => {
  const result = text({
    accountLabel: shop,
    analytics: analytics({
      summary: { actual_commission: 0, actual_gmv: 0, orders: 0 },
      data_quality: { latest_import_at: null, account_freshness: [{ account: "SHOP_A", last_import_at: null }, { account: "SHOP_B", last_import_at: null }] },
    }),
  });
  assert.equal(result, [
    "Báo cáo TikTok Affiliate",
    "Tài khoản: Gian hàng chính — SHOP_A",
    "Thời gian: 01/03/2026 đến 31/03/2026",
    "Chưa có số liệu vì chưa nhập file TikTok nào cho phạm vi này.",
    "Dữ liệu cập nhật: chưa có lần nhập nào",
  ].join("\n"));
});

test("a cross-month range prints the scope target the dashboard ring shows, without month pace", () => {
  // Python sums each month's target over the range (collapse_kpi_to_scope) and sends no month target.
  const crossMonth = analytics({ filters: { accounts: ["SHOP_A"], start: "2026-02-01", end: "2026-03-31", statuses: [], group_by: "day", top: 10 } });
  const result = text({ analytics: crossMonth, kpi: { monthly_target: 4350000, target_achievement: 0.0092 } });
  assert.match(result, new RegExp(`\nMục tiêu cả phạm vi: ${money(4350000)}, đã đạt 0\\.9%\n`));
  assert.doesNotMatch(result, /Cần đạt|Dự báo|Mục tiêu trong kỳ/);
});

test("a cross-month range with a month missing its target prints no target line", () => {
  const crossMonth = analytics({ filters: { accounts: ["SHOP_A"], start: "2026-02-01", end: "2026-03-31", statuses: [], group_by: "day", top: 10 } });
  assert.doesNotMatch(text({ analytics: crossMonth, kpi: { monthly_target: null, target_achievement: null } }), /Mục tiêu/);
});
