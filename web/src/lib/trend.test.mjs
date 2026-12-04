import assert from "node:assert/strict";
import test from "node:test";

import { TREND_EMPTY_MESSAGE, TREND_WINDOW, coverageText, hasCoverageGaps, isIsolated, trendWindowState, visibleTrend } from "./trend.ts";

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
