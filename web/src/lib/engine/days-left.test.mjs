import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { analytics } from "./analytics.ts";
import { withTodayLeft } from "./days-left.ts";
import { race, standing } from "./race.ts";
import { buildReportModel } from "./report-model.ts";

/** 100 of commission every day of November and of December up to `through`, imported the day after; 3100 a day is the target. */
function modelThrough(through) {
  const days = [];
  for (let at = Date.parse("2026-11-01T00:00:00Z"); at <= Date.parse(`${through}T00:00:00Z`); at += 86_400_000) days.push(new Date(at).toISOString().slice(0, 10));
  const rows = days.map((day, index) => row(`A|O-${index}|S-1`, 0, { order_date: `${day} 09:00:00`, status: "pending", estimated_commission: 100, gmv: 1000 }));
  return buildReportModel({ batches: [{ id: "b", order: 1, rows }] }, [{ id: "b", account: "A", filename: "x.xlsx", order: Date.parse(`${through}T23:00:00+07:00`) + 3_600_000 * 9, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedAt: new Date(Date.parse(`${through}T23:00:00+07:00`) + 3_600_000 * 9).toISOString() }],
    { accounts: { A: { displayName: "A", displayOrder: 0, active: true } }, targets: { ALL: { "2026-12": { value: 3100 }, "2026-11": { value: 3100 }, "2027-01": { value: 3100 } } } });
}
const answer = (now, { month = "2026-12", last = 31, through = "2026-12-31" } = {}) =>
  analytics(modelThrough(through), { start: `${month}-01`, end: `${month}-${last}`, like_for_like: true }, Date.parse(`${now}+07:00`));
/** What the app shows: the answer with today counted as a day left. `now` is Vietnam time. */
const target = (now, options) => withTodayLeft(answer(now, options).target, `${options?.month ?? "2026-12"}-01`, now.slice(0, 10));
const pick = (found) => [found.remaining_days, found.required_per_remaining_day, found.projected_month_end];

test("today is a day left, the daily need covers it, and only finished days make the forecast", () => {
  const goal = 3100 * 31;
  // First day: all 31 days left, nothing finished to make a forecast from.
  assert.deepEqual(pick(target("2026-12-01T00:01:00", { through: "2026-12-01" })), [31, Math.round((goal - 100) / 31), null]);
  // The 15th: 14 finished days and today's 100 in the bank.
  assert.deepEqual(pick(target("2026-12-15T12:00:00", { through: "2026-12-15" })), [17, Math.round((goal - 1500) / 17), Math.round((1500 / 14) * 31)]);
  // Last day: today is the one day left, and it needs all that is missing.
  assert.deepEqual(pick(target("2026-12-31T23:59:00")), [1, goal - 3100, Math.round((3100 / 30) * 31)]);
});

test("the day turns at midnight in Vietnam", () => {
  assert.equal(target("2026-12-26T23:59:00", { through: "2026-12-26" }).remaining_days, 6);
  assert.equal(target("2026-12-27T00:01:00", { through: "2026-12-26" }).remaining_days, 5);
});

test("a past and a future month have no day left and nothing to divide by", () => {
  const past = target("2026-12-15T12:00:00", { month: "2026-11", last: 30, through: "2026-12-15" });
  assert.deepEqual(pick(past), [0, null, null]);
  assert.deepEqual(pick(target("2026-12-15T12:00:00", { month: "2027-01", through: "2026-12-15" })), [0, null, null]);
});

test("the parity answer under it still counts today as gone", () => {
  assert.deepEqual(pick(answer("2026-12-31T23:59:00").target), [0, null, 3100]);
  assert.equal(answer("2026-12-15T12:00:00", { through: "2026-12-15" }).target.remaining_days, 16);
  assert.equal(withTodayLeft(null, "2026-12-01", "2026-12-15"), null);
});

test("the race counts the same days left as the dashboard", () => {
  for (const [today, through] of [["2026-12-02", "2026-12-01"], ["2026-12-15", "2026-12-14"], ["2026-12-31", "2026-12-30"]]) {
    const run = race(modelThrough(through), ["A"], today);
    assert.equal(standing(run, run.last).daysLeft, target(`${today}T12:00:00`, { through }).remaining_days, today);
  }
});
