// The first days of 2027 with files that end in December: what the pages may and may not claim.
import assert from "node:assert/strict";
import test from "node:test";
import { streakModel } from "../streaks.ts";
import { ownAccountPace, unimportedAccounts } from "../target-draft.ts";
import { monthBehind } from "../today-card.ts";
import { analytics } from "./analytics.ts";
import { row } from "./engine-testkit.mjs";
import { race, standing } from "./race.ts";
import { buildReportModel } from "./report-model.ts";
import { monthlyKpi } from "./reports.ts";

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
/** The same file, imported on the morning of `day` instead of 2027-01-04. */
const importedOn = (day, rows) => Object.assign([...rows], { day });
const modelWith = (targets, files) => buildReportModel(
  { batches: files.map((rows, at) => ({ id: `b${at}`, order: at + 1, rows })) },
  files.map((rows, at) => ({ id: `b${at}`, account: rows[0].business_key.split("|")[0], filename: "x.xlsx", order: Date.parse(`${rows.day ?? "2027-01-04"}T08:00:00+07:00`) + at, stats: { inserted: rows.length, updated: 0, unchanged: 0, rejected: 0 } })),
  targets,
);
const modelOf = (...files) => modelWith(settings, files);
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

const DECEMBER_B = importedOn("2026-12-31", daily("2026-12-01", "2026-12-31", 5_000, "B"));

test("an account without a January file is named, so the drop is not read as a fall", () => {
  const report = january(modelOf(DECEMBER, DECEMBER_B, daily("2027-01-01", "2027-01-03", 25_000)));
  assert.deepEqual(report.viewed_gap, { all: false, accounts: ["B"], empty: ["B"] });
  // On the first of January too, when only the other account has an order of today.
  const first = analytics(modelOf(DECEMBER, DECEMBER_B, importedOn("2027-01-01", daily("2027-01-01", "2027-01-01", 25_000))), { start: "2027-01-01", end: "2027-01-31", like_for_like: true }, Date.parse("2027-01-01T20:00:00+07:00"));
  assert.deepEqual(first.viewed_gap, { all: false, accounts: ["B"], empty: ["B"] });
});

test("nothing imported for January is said as such, and days after the last order are not a gap", () => {
  assert.deepEqual(january(modelOf(DECEMBER, DECEMBER_B)).viewed_gap, { all: true, accounts: ["A", "B"], empty: ["A", "B"] });
  const both = modelOf(DECEMBER, DECEMBER_B, daily("2027-01-01", "2027-01-02", 25_000), daily("2027-01-01", "2027-01-02", 5_000, "B"));
  assert.equal(january(both).viewed_gap, undefined);
});

const JAN_8 = Date.parse("2027-01-08T10:00:00+07:00");
const lastWeek = (model) => analytics(model, { start: "2027-01-01", end: "2027-01-31", like_for_like: true }, JAN_8);
const soldTo7 = importedOn("2027-01-08", daily("2027-01-01", "2027-01-07", 25_000));

test("a quiet account with a file of today is not a missing one", () => {
  const quiet = lastWeek(modelOf(DECEMBER, DECEMBER_B, soldTo7, importedOn("2027-01-08", daily("2027-01-01", "2027-01-04", 5_000, "B"))));
  assert.equal(quiet.viewed_gap, undefined);
  assert.deepEqual([quiet.previous_period.partial, quiet.previous_period.range.end], [false, "2026-12-07"]);
});

test("an account imported today that sold nothing all month is a real zero, not a gap", () => {
  const nothing = importedOn("2027-01-08", daily("2026-12-01", "2026-12-31", 5_000, "B"));
  const report = lastWeek(modelOf(DECEMBER, nothing, soldTo7));
  assert.equal(report.viewed_gap, undefined);
  assert.equal(report.previous_period.partial, false);
});

const ownTargets = { ...settings, targets: { A: { "2027-01": { value: 100_000 } } } };
const behindWith = (model) => {
  const report = january(model);
  const kpi = monthlyKpi(model, { start: "2027-01-01", end: "2027-01-31", month: "2027-01" }).items;
  const pace = ownAccountPace(kpi, report.target.remaining_days, unimportedAccounts(report));
  return [pace.accounts, monthBehind(report.target, pace.achievement)];
};

test("own targets are not behind while their accounts have nothing imported for the month", () => {
  const sells = daily("2027-01-01", "2027-01-03", 5_000, "B");
  assert.deepEqual(behindWith(modelWith(ownTargets, [importedOn("2026-12-31", DECEMBER), sells])), [["A"], false]);
  // Never imported a file at all.
  assert.deepEqual(behindWith(modelWith(ownTargets, [sells])), [["A"], false]);
  // Imported, and really short of the target.
  assert.deepEqual(behindWith(modelWith(ownTargets, [DECEMBER, daily("2027-01-01", "2027-01-03", 100), sells])), [["A"], true]);
});
