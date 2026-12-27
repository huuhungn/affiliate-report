import assert from "node:assert/strict";
import test from "node:test";

import { TREND_EMPTY_MESSAGE, TREND_SERIES, TREND_WINDOW, coverageText, dayColumns, formatCount, hasCoverageGaps, hasDailyTarget, hasPreviousDay, isIsolated, previousText, targetResultText, comparisonNote, trendWindowState, visibleTrend } from "./trend.ts";

const day = (index, value) => ({ period: `d${index}`, actual_commission: value });

test("the chart window is the last 30 periods", () => {
  const rows = Array.from({ length: 45 }, (_, index) => day(index, index));
  assert.equal(TREND_WINDOW, 30);
  assert.deepEqual(visibleTrend(rows).map((row) => row.period), rows.slice(15).map((row) => row.period));
});

test("trend window state follows the rows the chart renders", () => {
  // A long range whose imports end early: only rows before the last 30 carry values.
  const early = Array.from({ length: 40 }, (_, index) => day(index, index < 10 ? 5000 : null));
  assert.equal(trendWindowState(early), "window_empty");

  const notImported = Array.from({ length: 12 }, (_, index) => day(index, null));
  assert.equal(trendWindowState(notImported), "none");
  // No rows at all (week, month, an open range or a status filter with no match) proves nothing about imports.
  assert.equal(trendWindowState([]), "empty");
  assert.equal(TREND_EMPTY_MESSAGE.empty, "Chưa có dữ liệu xu hướng trong phạm vi này.");

  // A covered day without orders is a real zero, so the chart has a flat line to draw.
  assert.equal(trendWindowState([day(0, null), day(1, 0)]), "plottable");
  assert.equal(trendWindowState(Array.from({ length: 40 }, (_, index) => day(index, index === 39 ? 1 : null))), "plottable");
});

test("only a value with no value on either side needs a dot", () => {
  const values = [5, null, 7, 8, null, 0, null];
  assert.deepEqual(values.map((_, index) => isIsolated(values, index)), [true, false, false, false, false, true, false]);
  assert.equal(isIsolated([3], 0), true);
});

test("coverage text never reads a missing day as covered", () => {
  const label = (code) => `@${code}`;
  assert.equal(coverageText({ coverage: "covered", missing_accounts: [] }), "Đủ");
  assert.equal(coverageText({ coverage: "partial", missing_accounts: ["B", "C"] }, label), "Một phần (thiếu: @B, @C)");
  assert.equal(coverageText({ coverage: "not_imported", missing_accounts: ["B"] }), "Chưa nhập");
  assert.equal(coverageText({ coverage: "open", missing_accounts: [] }), "Ngày chưa kết thúc");
  // Week and month rows (and older mocks) carry no state: they count as covered.
  assert.equal(coverageText({}), "Đủ");
  assert.equal(hasCoverageGaps([{ coverage: "covered" }, { coverage: "open" }, {}]), false);
  assert.equal(hasCoverageGaps([{ coverage: "covered" }, { coverage: "partial" }]), true);
});

test("the result column maps the API's target_met to text and never judges a day itself", () => {
  assert.equal(targetResultText({ target_met: true }), "Đạt");
  assert.equal(targetResultText({ target_met: false }), "Chưa đạt");
  // Partial, not-imported, open and no-target days come with null; week and month rows without the field.
  assert.equal(targetResultText({ target_met: null }), "—");
  assert.equal(targetResultText({}), "—");
});

test("target series, legend and columns show only when some row has a daily target", () => {
  assert.equal(hasDailyTarget([{ daily_target: null }, {}]), false);
  assert.equal(hasDailyTarget([]), false);
  assert.equal(hasDailyTarget([{ daily_target: null }, { daily_target: 0 }]), true);
});

test("the KPI tiles switch between four series of the API, actual commission first", () => {
  assert.deepEqual(TREND_SERIES.map((series) => series.key), ["actual_commission", "actual_gmv", "orders", "final_received"]);
  // Orders are a count, never money: the axis and the tooltip must not show them in dong.
  assert.deepEqual(TREND_SERIES.map((series) => series.unit), ["money", "money", "count", "money"]);
  // The default title is the chart's name before the tiles existed.
  assert.equal(TREND_SERIES[0].title, "Xu hướng hoa hồng thực tế và tiền đã nhận");
  for (const series of TREND_SERIES) assert.match(series.title, /^Xu hướng /);
  assert.equal(new Set(TREND_SERIES.map((series) => series.label)).size, TREND_SERIES.length);
});

test("an order count says its unit, and a not-imported day says nothing", () => {
  assert.equal(formatCount(1), "1 đơn");
  assert.equal(formatCount(1234), "1.234 đơn");
  assert.equal(formatCount(0), "0 đơn");
  assert.equal(formatCount(null), "—");
  assert.equal(formatCount(undefined), "—");
});

test("the previous line exists only when a drawn day has a matching day", () => {
  assert.equal(hasPreviousDay([{ previous: null }, { previous: { actual_commission: 0 } }]), true);
  assert.equal(hasPreviousDay([{ previous: null }, {}]), false);
  assert.equal(hasPreviousDay([]), false);
});

test("the previous column holds the figure the chart draws, with the matching day", () => {
  const row = { previous: { period: "2026-11-12", actual_commission: 1000, actual_gmv: 20000, orders: 3, final_received: 0 } };
  assert.deepEqual(TREND_SERIES.map((series) => [series.key, previousText(row, series).replace(/\s/g, " ")]), [
    ["actual_commission", "1.000 ₫ (12/11)"], ["actual_gmv", "20.000 ₫ (12/11)"], ["orders", "3 đơn (12/11)"], ["final_received", "0 ₫ (12/11)"],
  ]);
  assert.equal(previousText({ previous: null }, TREND_SERIES[0]), "—");
});

test("the small day chart keeps unimported days apart from days without orders, and groups a long range", () => {
  const rows = ["2026-12-01", "2026-12-02", "2026-12-03"].map((period, index) => ({ period, coverage: index ? "covered" : "not_imported" }));
  assert.deepEqual(dayColumns(rows, { "2026-12-03": 5 }), [
    { start: "2026-12-01", end: "2026-12-01", value: null, partial: true }, { start: "2026-12-02", end: "2026-12-02", value: 0, partial: false }, { start: "2026-12-03", end: "2026-12-03", value: 5, partial: false },
  ]);
  assert.deepEqual(dayColumns(rows, { "2026-12-02": 7, "2026-12-03": 5 }, 2), [{ start: "2026-12-01", end: "2026-12-02", value: 7, partial: true }, { start: "2026-12-03", end: "2026-12-03", value: 5, partial: false }]);
  assert.deepEqual(dayColumns([], {}), []);
});

test("the comparison note names the side that is missing", () => {
  const full = { partial: false };
  assert.equal(comparisonNote(full, undefined), null);
  assert.equal(comparisonNote(null, undefined), "Chưa có kỳ so sánh");
  assert.equal(comparisonNote({ partial: true }, undefined), "Kỳ trước chưa nhập đủ");
  assert.equal(comparisonNote(null, { all: true, accounts: ["A"] }), "Kỳ đang xem chưa nhập dữ liệu");
  assert.equal(comparisonNote(full, { all: false, accounts: ["B"] }), "Kỳ này chưa nhập đủ");
  assert.equal(comparisonNote({ partial: true }, { all: false, accounts: ["B"] }), "Kỳ trước chưa nhập đủ");
});
