// The first days of 2027 with files that end in December: what the pages may and may not claim.
import assert from "node:assert/strict";
import test from "node:test";
import { streakModel } from "../streaks.ts";
import { analytics } from "./analytics.ts";
import { row } from "./engine-testkit.mjs";
import { race, standing } from "./race.ts";
import { buildReportModel } from "./report-model.ts";

const settings = {
  accounts: { A: { displayName: "A", displayOrder: 0, active: true }, B: { displayName: "B", displayOrder: 1, active: true } },
  targets: { ALL: { "2027-01": { value: 500_000 } } },
};

/** One order of `commission` on each day of first..last. */
const daily = (first, last, commission, account = "A") => {
  const rows = [];
  for (let at = Date.parse(`${first}T00:00:00Z`); at <= Date.parse(`${last}T00:00:00Z`); at += 86_400_000) {
    const day = new Date(at).toISOString().slice(0, 10);
    rows.push(row(`${account}|O-${day}|S-1`, 0, { order_date: `${day} 12:00:00`, status: "settled", estimated_commission: commission, final_received: commission, settlement_date: null }));
  }
  return rows;
};
const modelOf = (...files) => buildReportModel(
  { batches: files.map((rows, at) => ({ id: `b${at}`, order: at + 1, rows })) },
  files.map((rows, at) => ({ id: `b${at}`, account: rows[0].business_key.split("|")[0], filename: "x.xlsx", order: Date.parse("2027-01-04T08:00:00+07:00") + at, stats: { inserted: rows.length, updated: 0, unchanged: 0, rejected: 0 } })),
  settings,
);
const DECEMBER = [...daily("2026-10-01", "2026-10-31", 30_000), ...daily("2026-11-01", "2026-11-30", 10_000), ...daily("2026-12-01", "2026-12-31", 20_000)];
const NOW = Date.parse("2027-01-04T10:00:00+07:00");
const january = (model, extra) => analytics(model, { start: "2027-01-01", end: "2027-01-31", like_for_like: true, ...extra }, NOW);

test("a month nothing is imported for yet is not compared with the month before", () => {
  assert.equal(january(modelOf(DECEMBER)).previous_period, null);
  assert.equal(analytics(modelOf(DECEMBER), { start: "2027-01-01", end: "2027-01-31", like_for_like: true }, Date.parse("2027-01-01T00:10:00+07:00")).previous_period, null);
});

test("once January has a file it is compared with the same days of December", () => {
  const before = january(modelOf(DECEMBER, daily("2027-01-01", "2027-01-03", 25_000))).previous_period;
  assert.deepEqual([before.range, before.summary.actual_commission], [{ start: "2026-12-01", end: "2026-12-03" }, 60_000]);
});

test("a month nothing is imported for yet has no month-end forecast", () => {
  const { target } = january(modelOf(DECEMBER));
  assert.deepEqual([target.monthly_target, target.projected_month_end, target.projected_achievement], [15_500_000, null, null]);
  assert.equal(january(modelOf(DECEMBER, daily("2027-01-01", "2027-01-03", 25_000))).target.projected_month_end, 581_250);
});

test("the race starts 2027 against 2026 months and the streak runs over the new year", () => {
  const run = race(modelOf(DECEMBER), ["A"], "2027-01-04");
  assert.deepEqual([run.month, run.cutoff, run.current, run.last.month, run.best.month, standing(run, run.best)], ["2027-01", null, [], "2026-12", "2026-10", null]);

  const streak = streakModel(january(modelOf(DECEMBER, daily("2027-01-01", "2027-01-03", 25_000)), { start: "2026-12-01" }).trend);
  assert.deepEqual(streak.currentStreak, { length: 34, start: "2026-12-01", end: "2027-01-03" });
});

const DECEMBER_B = daily("2026-12-01", "2026-12-31", 5_000, "B");

test("an account without a January file is named, so the drop is not read as a fall", () => {
  const report = january(modelOf(DECEMBER, DECEMBER_B, daily("2027-01-01", "2027-01-03", 25_000)));
  assert.deepEqual(report.viewed_gap, { all: false, accounts: ["B"] });
  // On the first of January too, when only the other account has an order of today.
  const first = analytics(modelOf(DECEMBER, DECEMBER_B, daily("2027-01-01", "2027-01-01", 25_000)), { start: "2027-01-01", end: "2027-01-31", like_for_like: true }, Date.parse("2027-01-01T20:00:00+07:00"));
  assert.deepEqual(first.viewed_gap, { all: false, accounts: ["B"] });
});

test("nothing imported for January is said as such, and days after the last order are not a gap", () => {
  assert.deepEqual(january(modelOf(DECEMBER, DECEMBER_B)).viewed_gap, { all: true, accounts: ["A", "B"] });
  const both = modelOf(DECEMBER, DECEMBER_B, daily("2027-01-01", "2027-01-02", 25_000), daily("2027-01-01", "2027-01-02", 5_000, "B"));
  assert.equal(january(both).viewed_gap, undefined);
});
