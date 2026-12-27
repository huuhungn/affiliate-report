import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { analytics } from "./analytics.ts";
import { unfinishedCommission, withPaceAchievement, withTodayLeft } from "./days-left.ts";
import { monthBehind } from "../today-card.ts";
import { ownAccountPace, videoGap } from "../target-draft.ts";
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
const target = (now, options) => {
  const [month, today] = [options?.month ?? "2026-12", now.slice(0, 10)];
  return withTodayLeft(answer(now, options).target, `${month}-01`, today, unfinishedCommission(modelThrough(options?.through ?? "2026-12-31").lines, ["A"], today, `${month}-01`, `${month}-${options?.last ?? 31}`));
};
const pick = (found) => [found.remaining_days, found.required_per_remaining_day, found.projected_month_end];

test("today is a day left, the daily need covers it, and only finished days make the forecast", () => {
  const goal = 3100 * 31;
  // First day: all 31 days left, nothing finished to make a forecast from.
  assert.deepEqual(pick(target("2026-12-01T00:01:00", { through: "2026-12-01" })), [31, Math.round((goal - 100) / 31), null]);
  // The 15th: 14 finished days of 100 and today's 100 in the bank, which the need counts and the pace does not.
  assert.deepEqual(pick(target("2026-12-15T12:00:00", { through: "2026-12-15" })), [17, Math.round((goal - 1500) / 17), 3100]);
  // Last day: today is the one day left, and it needs all that is missing.
  assert.deepEqual(pick(target("2026-12-31T23:59:00")), [1, goal - 3100, 3100]);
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
  assert.equal(withTodayLeft(null, "2026-12-01", "2026-12-15", {}), null);
});

test("the race counts the same days left as the dashboard", () => {
  for (const [today, through] of [["2026-12-02", "2026-12-01"], ["2026-12-15", "2026-12-14"], ["2026-12-31", "2026-12-30"]]) {
    const run = race(modelThrough(through), ["A"], today);
    assert.equal(standing(run, run.last).daysLeft, target(`${today}T12:00:00`, { through }).remaining_days, today);
  }
});

/** 2 December: what Dec 1 earned, what today has so far, and the month's target (3.1 million unless said). */
const second = (first, today, monthly_target = 3_100_000) => withTodayLeft(
  { monthly_target, actual_commission: first + today, remaining: Math.max(monthly_target - first - today, 0), scope_days: 31, remaining_days: 29, required_per_remaining_day: 0, projected_month_end: 1, projected_achievement: 0 },
  "2026-12-01", "2026-12-02", today ? { A: today } : {});

test("the forecast takes the finished days, or everything with today as one more day when that is more", () => {
  // Both days the same: days of the month times a day, not twice that.
  assert.equal(second(100_000, 100_000).projected_month_end, 3_100_000);
  // Today without data, a file that ends yesterday included: the same figure.
  assert.equal(second(100_000, 0).projected_month_end, 3_100_000);
  // A sale of today is spread over two days, never counted as the pace of every day.
  assert.equal(second(100_000, 900_000).projected_month_end, 500_000 * 31);
  assert.deepEqual([second(100_000, 100_000).remaining_days, second(100_000, 100_000).required_per_remaining_day], [30, Math.round(2_900_000 / 30)]);
});

test("today's commission is split by account and ends with the range", () => {
  const lines = [["A", "2026-12-01", 10], ["A", "2026-12-02", 20], ["B", "2026-12-02", 30]].map(([account, day, actual_commission]) => ({ account, day, actual_commission, status: "pending" }));
  assert.deepEqual(unfinishedCommission(lines, ["A", "B"], "2026-12-02", "2026-12-01", "2026-12-31"), { A: 20, B: 30 });
  assert.deepEqual(unfinishedCommission(lines, ["A", "B"], "2026-12-02", "2026-12-01", "2026-12-01"), {});
  // A range that starts after today holds nothing of today's.
  assert.deepEqual(unfinishedCommission(lines, ["A", "B"], "2026-12-02", "2026-12-21", "2026-12-31"), {});
});

/** A target of 100,000 a day, read on `day`: `rate` on every finished day, then `today` so far. */
const on = (day, rate, today, month = 31) => {
  const [gone, date] = [day - 1, `2026-12-${String(day).padStart(2, "0")}`];
  const actual = rate * gone + today;
  return withTodayLeft(
    { monthly_target: 100_000 * month, actual_commission: actual, remaining: Math.max(100_000 * month - actual, 0), scope_days: month, remaining_days: 0, required_per_remaining_day: 0, projected_month_end: 1, projected_achievement: 0 },
    "2026-12-01", date, today ? { A: today } : {});
};

test("today counts as a full day when that is better than the finished ones", () => {
  // Nine days at 95,000 are slow; with 200,000 today, ten days hold 105,500 each and are not.
  assert.equal(on(10, 95_000, 0).projected_month_end, 95_000 * 31);
  assert.equal(on(10, 95_000, 200_000).projected_month_end, 105_500 * 31);
  assert.equal(monthBehind({ ...on(10, 95_000, 0), elapsed_days: 10 }, on(10, 95_000, 0).pace_achievement), true);
  assert.equal(monthBehind({ ...on(10, 95_000, 200_000), elapsed_days: 10 }, on(10, 95_000, 200_000).pace_achievement), false);
  // A worse today changes nothing until the day is over.
  assert.equal(on(10, 95_000, 1_000).projected_month_end, 95_000 * 31);
  // At midnight the better day is closed and says the same as before it.
  const [before, after] = [on(10, 95_000, 200_000), withTodayLeft({ ...on(10, 95_000, 200_000), projected_month_end: 1 }, "2026-12-01", "2026-12-11", {})];
  assert.equal(after.projected_month_end, before.projected_month_end);
});

test("a part of the month that has not started has no pace", () => {
  const found = withTodayLeft(
    { monthly_target: 1_100_000, actual_commission: 0, remaining: 1_100_000, scope_days: 11, remaining_days: 11, required_per_remaining_day: 0, projected_month_end: 0, projected_achievement: 0 },
    "2026-12-21", "2026-12-10", { A: 150_000 });
  assert.equal(found.pace_achievement, null);
  assert.equal(found.projected_month_end, null);
  assert.equal(monthBehind({ ...found, elapsed_days: 0 }, found.pace_achievement), false);
  const own = ownAccountPace([{ account: "A", monthly_target: 1_100_000, actual_commission: 0 }], 11, [], {}, found.finished_days);
  assert.equal(monthBehind({ ...found, elapsed_days: 0 }, own.achievement), false);
});

test("the forecast, the slow month and the video sentence never contradict each other", () => {
  for (const day of [2, 10, 27]) {
    for (const rate of [0, 50_000, 95_000, 99_999, 100_000, 150_000]) {
      for (const today of [0, 100_000, 200_000, 2_000_000, 4_000_000]) {
        const found = on(day, rate, today);
        const short = found.projected_month_end < found.monthly_target;
        const sentence = videoGap({ start: "2026-12-01", end: "2026-12-31", today: `2026-12-${String(day).padStart(2, "0")}`, target: found, rows: [], own: null, unimported: [], notFullyImported: [] });
        const behind = monthBehind({ ...found, elapsed_days: day }, found.pace_achievement);
        const at = `day ${day}: ${rate} a day then ${today}`;
        assert.deepEqual([behind, sentence !== null], [short, short], at);
        if (sentence) assert.equal(sentence.gap, found.monthly_target - found.projected_month_end, at);
        // The targets page's colour and an own target read the same share.
        const row = { account: "ALL", month: "2026-12-01", monthly_target: found.monthly_target, actual_commission: found.actual_commission, target_achievement: 0 };
        const [painted] = withPaceAchievement([row], today ? { A: today } : {}, `2026-12-${String(day).padStart(2, "0")}`);
        assert.equal(painted.pace_achievement, found.pace_achievement, at);
        const own = ownAccountPace([{ ...row, account: "A" }], found.remaining_days, [], { A: today }, found.finished_days);
        assert.equal(monthBehind({ ...found, elapsed_days: day }, own.achievement), short, at);
      }
    }
  }
});

test("targets of their own: each account's pace leaves out its own today", () => {
  const rows = [{ account: "A", monthly_target: 3_100_000, actual_commission: 200_000 }, { account: "B", monthly_target: 3_100_000, actual_commission: 5_100_000 }];
  const unfinished = { A: 100_000, B: 5_000_000 };
  const pace = ownAccountPace(rows.slice(0, 1), 30, [], unfinished, 1);
  assert.deepEqual([pace.achievement, pace.remaining, pace.perDay], [100_000 / 3_100_000, 2_900_000, Math.round(2_900_000 / 30)]);
  const found = { ...second(100_000, 0), unfinished_commission: unfinished };
  // A is on pace (100,000 a finished day) and B is over its target: nothing to say for either.
  const gap = (target, of) => videoGap({ start: "2026-12-01", end: "2026-12-31", today: "2026-12-02", target, rows: of, own: ["A", "B"], unimported: [], notFullyImported: [] });
  assert.equal(gap(found, rows), null);
  // A's one finished day was short; with today counted as a day it is on pace again.
  const rescued = [{ account: "A", monthly_target: 3_100_000, actual_commission: 290_000 }];
  assert.equal(gap({ ...found, unfinished_commission: { A: 200_000 } }, rescued), null);
});

test("a range that starts inside the month is coloured by its own finished days", () => {
  // 9 to 20 December seen on the 10th: nothing on the 9th, 180,000 today, so a pace of 90,000 against 100,000 a day.
  const row = { account: "A", month: "2026-12-01", monthly_target: 1_200_000, actual_commission: 180_000, target_achievement: 0.15 };
  const [found] = withPaceAchievement([row], { A: 180_000 }, "2026-12-10", "2026-12-09");
  assert.equal(found.pace_achievement, 90_000 / 1_200_000);
  assert.equal(monthBehind({ scope_days: 12, elapsed_days: 2, remaining_days: 11 }, found.pace_achievement), true);
});

test("the targets page colours the running month by finished days, account by account", () => {
  const row = (account, month, monthly_target, actual_commission) => ({ account, month, monthly_target, actual_commission, target_achievement: monthly_target ? actual_commission / monthly_target : null });
  const rows = [row("A", "2026-12-01", 1000, 200), row("B", "2026-12-01", 1000, 1200), row("ALL", "2026-12-01", 2000, 1400), row("A", "2026-11-01", 1000, 200), row("C", "2026-12-01", null, 5)];
  const found = withPaceAchievement(rows, { A: 50, B: 900, C: 5 }, "2026-12-02");
  assert.deepEqual(found.map((r) => r.pace_achievement), [0.15, 0.6, 0.35, 0.2, null]);
  assert.equal(found[0].target_achievement, 0.2);
});

