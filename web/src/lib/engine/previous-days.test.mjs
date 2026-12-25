import assert from "node:assert/strict";
import test from "node:test";
import { visibleTrend } from "../trend.ts";
import { analytics } from "./analytics.ts";
import { row } from "./engine-testkit.mjs";
import { withPreviousDays } from "./previous-days.ts";
import { buildReportModel } from "./report-model.ts";

const at = (day) => Date.parse(`${day}T12:00:00+07:00`);
/** `days`: [order day, commission, status?]; the file covers every day from the first to the last of them. */
function modelOf(days, account = "A") {
  const rows = days.map(([day, estimated_commission, status = "pending"], index) => row(`${account}|O-${index}|S-1`, 0, { order_date: `${day} 09:00:00`, status, gmv: estimated_commission * 10, estimated_commission, final_received: status === "settled" ? estimated_commission : null }));
  return buildReportModel({ batches: [{ id: "b", order: 1, rows }] }, [{ id: "b", account, filename: "x.xlsx", order: 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" }],
    { accounts: { A: { displayName: "A", displayOrder: 0, active: true } }, targets: {} });
}
function trendOf(model, request, today) {
  const report = analytics(model, { ...request, like_for_like: true }, at(today));
  return { report, ...withPreviousDays(model, request, report) };
}
const pairs = (trend) => trend.map((item) => [item.period.slice(5), item.previous && item.previous.period.slice(5), item.previous && item.previous.actual_commission]);

test("a range of equal length is set beside the days right before it, first day beside first day", () => {
  const model = modelOf([["2026-12-05", 100], ["2026-12-07", 300, "settled"], ["2026-12-08", 10], ["2026-12-10", 30]]);
  const { trend } = trendOf(model, { start: "2026-12-08", end: "2026-12-10" }, "2026-12-20");
  assert.deepEqual(pairs(trend), [["12-08", "12-05", 100], ["12-09", "12-06", 0], ["12-10", "12-07", 300]]);
  // Every series of the chart, and a day without an order is 0 in each.
  assert.deepEqual(trend[2].previous, { period: "2026-12-07", orders: 1, actual_gmv: 3000, actual_commission: 300, final_received: 300 });
  assert.deepEqual(trend[1].previous, { period: "2026-12-06", orders: 0, actual_gmv: 0, actual_commission: 0, final_received: 0 });
});

test("the days add up to the previous total of the report, under the status filter too", () => {
  const model = modelOf([["2026-12-05", 100], ["2026-12-06", 40, "ineligible"], ["2026-12-07", 300, "settled"], ["2026-12-08", 10, "settled"], ["2026-12-10", 30]]);
  for (const status of [undefined, ["settled"]]) {
    const { report, trend } = trendOf(model, { start: "2026-12-08", end: "2026-12-10", status }, "2026-12-20");
    for (const key of ["orders", "actual_gmv", "actual_commission", "final_received"]) assert.equal(trend.reduce((sum, item) => sum + item.previous[key], 0), report.previous_period.summary[key], `${key} ${status}`);
  }
});

test("a whole February stands beside the first 28 days of January, a whole March runs past the end of February", () => {
  const model = modelOf([["2026-01-01", 1], ["2026-01-28", 28], ["2026-01-31", 31], ["2026-02-01", 201], ["2026-02-28", 228], ["2026-03-01", 5], ["2026-03-31", 6]]);
  const { trend: february, previous_rest } = trendOf(model, { start: "2026-02-01", end: "2026-02-28" }, "2026-06-01");
  assert.equal(february.length, 28);
  assert.deepEqual(previous_rest, { start: "2026-01-29", end: "2026-01-31" }, "in the totals of January, beside no day of February");
  assert.deepEqual([pairs(february)[0], pairs(february)[27]], [["02-01", "01-01", 1], ["02-28", "01-28", 28]]);
  const { trend: march, previous_rest: afterMarch } = trendOf(model, { start: "2026-03-01", end: "2026-03-31" }, "2026-06-01");
  assert.equal(afterMarch, null);
  assert.deepEqual(pairs(march).slice(27), [["03-28", "02-28", 228], ["03-29", null, null], ["03-30", null, null], ["03-31", null, null]]);
});

test("a running month has no days left over, only days it has not reached yet", () => {
  const model = modelOf([["2026-01-01", 1], ["2026-01-31", 31], ["2026-02-01", 201], ["2026-02-10", 210]]);
  const { report, trend, previous_rest } = trendOf(model, { start: "2026-02-01", end: "2026-02-28" }, "2026-02-11");
  assert.deepEqual([report.previous_period.range.end, trend.length, previous_rest], ["2026-01-10", 10, null]);
});

test("the chart window keeps each day beside its own match", () => {
  const days = Array.from({ length: 80 }, (_, index) => [new Date(Date.UTC(2026, 8, 1 + index)).toISOString().slice(0, 10), index + 1]);
  const { trend } = trendOf(modelOf(days), { start: "2026-10-11", end: "2026-11-19" }, "2026-12-20");
  assert.equal(trend.length, 40);
  const shown = pairs(visibleTrend(trend));
  assert.deepEqual([shown.length, shown[0], shown[29]], [30, ["10-21", "09-11", 11], ["11-19", "10-10", 40]]);
});

test("no line without a whole previous range: never imported, partly imported, by week, an open range, or a range past a year, whose empty days have no row", () => {
  const plain = (model, request, today = "2026-12-20") => {
    const report = analytics(model, { ...request, like_for_like: true }, at(today));
    assert.deepEqual(withPreviousDays(model, request, report), { trend: report.trend, previous_rest: null });
    return report.previous_period;
  };
  const range = { start: "2026-12-08", end: "2026-12-10" };
  assert.equal(plain(modelOf([["2026-12-08", 10], ["2026-12-10", 30]]), range), null);
  assert.equal(plain(modelOf([["2026-12-06", 5], ["2026-12-10", 30]]), range).partial, true);
  const whole = modelOf([["2026-12-05", 100], ["2026-12-10", 30]]);
  assert.equal(plain(whole, { ...range, group_by: "week" }).partial, false);
  assert.equal(plain(whole, { start: "2026-12-08" }), null);
  const years = modelOf([["2024-01-01", 1], ["2025-01-02", 2], ["2025-06-01", 3], ["2026-01-02", 4]]);
  assert.equal(plain(years, { start: "2025-01-02", end: "2026-01-03" }).partial, false);
  assert.equal(trendOf(years, { start: "2025-01-02", end: "2026-01-02" }, "2026-12-20").trend[1].previous.actual_commission, 0, "366 days are still dense");
});
