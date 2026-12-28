import assert from "node:assert/strict";
import test from "node:test";
import { caretAfterGrouping, groupDigits, ordersForCommission, ordersPerDayNeeded, ownAccountPace, ownAccountTargets, ownForecast, parseDraft, targetPace, videoGap, videosNeeded } from "./target-draft.ts";
import { vietnamToday } from "./format.ts";

test("groups digits, drops everything else", () => {
  assert.equal(groupDigits("9000000"), "9.000.000");
  assert.equal(groupDigits("1.500.0005 đ"), "15.000.005");
  // The first digit of 1.000.000 deleted, then a 2 typed in its place.
  assert.equal(groupDigits(".000.000"), "000.000");
  assert.equal(groupDigits("2000.000"), "2.000.000");
  assert.equal(parseDraft("000.012"), 12);
  assert.equal(groupDigits("0"), "0");
  assert.equal(groupDigits("abc"), "");
  assert.equal(parseDraft("9.000.000"), 9_000_000);
  assert.equal(parseDraft(""), null);
});

test("the caret stays behind the digit just typed", () => {
  // "1.500" with a 9 typed after the 1: "19.500", the caret goes behind the 9.
  assert.equal(caretAfterGrouping("19.500", 2, groupDigits("19.500")), 2);
  // Typing at the end adds a separator before the caret.
  assert.equal(caretAfterGrouping("1500", 4, "1.500"), 5);
});

test("counts the accounts with their own KPI and sums them, leaving the shared row out", () => {
  const rows = [
    { account: "ALL", monthly_target: 9 },
    { account: "A", monthly_target: 31_000_000 },
    { account: "B", monthly_target: null },
    { account: "C", monthly_target: 0 },
    { account: "D", monthly_target: 15_500_000 },
  ];
  assert.deepEqual(ownAccountTargets(rows), { count: 2, total: 46_500_000 });
  assert.deepEqual(ownAccountTargets([]), { count: 0, total: 0 });
});

test("pace without a common target counts only the accounts that have one, on both sides", () => {
  const rows = [
    { account: "A", monthly_target: 31_000_000, actual_commission: 20_000_000 },
    { account: "B", monthly_target: 9_300_000, actual_commission: null },
    // No target: its sales must not count towards the others' targets.
    { account: "C", monthly_target: null, actual_commission: 90_000_000 },
    { account: "ALL", monthly_target: null, actual_commission: 110_000_000 },
  ];
  assert.deepEqual(ownAccountPace(rows, 5), { accounts: ["A", "B"], remaining: 20_300_000, perDay: 4_060_000, achievement: 20_000_000 / 40_300_000 });
  // A month with no day left has a shortfall and no daily pace.
  assert.deepEqual(ownAccountPace(rows, 0), { accounts: ["A", "B"], remaining: 20_300_000, perDay: null, achievement: 20_000_000 / 40_300_000 });
  // An account ahead of its target does not hide what another one still lacks.
  const uneven = [{ account: "A", monthly_target: 10, actual_commission: 30 }, { account: "B", monthly_target: 20, actual_commission: 1 }];
  assert.equal(ownAccountPace(uneven, 1).remaining, 19);
  assert.equal(ownAccountPace(uneven, 1).achievement, 11 / 30);
  assert.equal(ownAccountPace([uneven[0]], 5).remaining, 0);
  assert.equal(ownAccountPace([uneven[0]], 5).achievement, 1);
  assert.equal(ownAccountPace([rows[2], rows[3]], 5), null);
});

test("pace: running, finished and future ranges", () => {
  const december = (today) => targetPace("2026-12-01", "2026-12-31", today);
  // Today is not over: it is one of the days left and no part of the pace. First, middle and last day.
  assert.deepEqual(december("2026-12-01"), { elapsed: 0, remainingDays: 31 });
  assert.deepEqual(december("2026-12-24"), { elapsed: 23 / 31, remainingDays: 8 });
  assert.deepEqual(december("2026-12-31"), { elapsed: 30 / 31, remainingDays: 1 });
  // Either side of midnight in Vietnam.
  assert.equal(december(vietnamToday(Date.parse("2026-12-26T23:59:00+07:00"))).remainingDays, 6);
  assert.equal(december(vietnamToday(Date.parse("2026-12-27T00:01:00+07:00"))).remainingDays, 5);
  // A past and a future month.
  assert.deepEqual(targetPace("2026-11-01", "2026-11-30", "2026-12-24"), { elapsed: 1, remainingDays: 0 });
  assert.deepEqual(targetPace("2027-01-01", "2027-01-31", "2026-12-24"), { elapsed: 0, remainingDays: 31 });
});

test("the orders still needed follow the average order of the period, rounded up", () => {
  assert.equal(ordersForCommission(100_000, 2_000_000, 100), 5);
  assert.equal(ordersForCommission(100_001, 2_000_000, 100), 6);
  // Nothing left to earn, no target, too few orders or no commission yet: no number instead of a wild one.
  for (const [amount, commission, orders] of [[0, 1, 100], [null, 1, 100], [undefined, 1, 100], [100, 50_000, 19], [100, 0, 100]]) {
    assert.equal(ordersForCommission(amount, commission, orders), null);
  }
});

test("orders per day use the commission per order of the accounts the amount is about", () => {
  const summary = { actual_commission: 10_000_000, orders: 100 };
  const breakdown = [{ account: "A", actual_commission: 1_000_000, orders: 50 }, { account: "C", actual_commission: 9_000_000, orders: 50 }];
  assert.equal(ordersPerDayNeeded(100_000, summary, breakdown, null), 1);
  assert.equal(ordersPerDayNeeded(100_000, summary, breakdown, ["A"]), 5);
  // Too few orders on those accounts to say, whatever the others have.
  assert.equal(ordersPerDayNeeded(100_000, summary, breakdown, ["B"]), null);
});

// 27 December: 26 finished days, 5 days left with today, a forecast of 3100 (engine/days-left.ts) against 4000.
const month = {
  start: "2026-12-01", end: "2026-12-31", today: "2026-12-27", rows: [], own: null, unimported: [], notFullyImported: [],
  target: { monthly_target: 4000, projected_month_end: 3100, remaining_days: 5, scope_days: 31, finished_days: 26, unfinished_commission: {} },
};
const gapOf = (changes, target = {}) => videoGap({ ...month, ...changes, target: { ...month.target, ...target } });

test("the video gap is what the forecast misses, with the days left passed on", () => {
  assert.deepEqual(gapOf({}), { gap: 900, accounts: null, days: 5 });
  assert.equal(gapOf({}, { remaining_days: 9 }).days, 9);
  assert.equal(gapOf({}, { monthly_target: 3100 }), null);
});

test("only the whole running month, with a forecast and three days left", () => {
  for (const view of [{ start: "2026-12-02" }, { end: "2026-12-30" }, { start: "2026-11-01", end: "2026-11-30" }, { today: "2027-01-03" }]) assert.equal(gapOf(view), null, JSON.stringify(view));
  assert.equal(gapOf({}, { remaining_days: 2 }), null);
  assert.equal(gapOf({}, { remaining_days: 3 }).days, 3);
  // Day 1, or nothing imported for the month: no forecast. No target at all.
  assert.equal(gapOf({}, { projected_month_end: null }), null);
  assert.equal(gapOf({}, { monthly_target: null }), null);
  assert.equal(videoGap({ ...month, target: null }), null);
});

test("with targets of their own only the accounts that miss theirs are counted", () => {
  const rows = [
    { account: "A", monthly_target: 3100, actual_commission: 1300 },
    // Far over its own target: it covers none of A's gap and lends no video to the median.
    { account: "B", monthly_target: 100, actual_commission: 900 },
    { account: "NEVER", monthly_target: 3100, actual_commission: 0 },
    { account: "C", monthly_target: null, actual_commission: 0 },
  ];
  assert.deepEqual(gapOf({ rows, own: ["A", "B", "NEVER"], unimported: ["NEVER"] }), { gap: 3100 - (1300 * 31) / 26, accounts: ["A"], days: 5 });
  // A sale of today does not lift the pace past what a full day more would, and still counts as earned.
  assert.equal(gapOf({ rows, own: ["A"] }, { unfinished_commission: { A: 260 } }).gap, 3100 - (1300 / 27) * 31);
  assert.equal(gapOf({ rows, own: ["B"] }), null);
});

test("days without an import are not days without sales", () => {
  assert.equal(gapOf({ notFullyImported: ["A"] }), null);
  // An account that never had a file has no days to miss under a common target.
  assert.equal(gapOf({ unimported: ["NEW"] }).gap, 900);
  const rows = [{ account: "A", monthly_target: 3100, actual_commission: 100 }, { account: "B", monthly_target: 3100, actual_commission: 1300 }];
  assert.deepEqual(gapOf({ rows, own: ["A", "B"], notFullyImported: ["A"] }).accounts, ["B"]);
  assert.equal(gapOf({ rows, own: ["A"], notFullyImported: ["A"] }), null);
});

test("videos needed round up, and are not said without a gap, a worth, or days to post them in", () => {
  assert.equal(videosNeeded(400, 100, 4), 4);
  assert.equal(videosNeeded(401, 100, 4), 5);
  for (const [gap, median] of [[400, 0], [400, null], [0, 100]]) assert.equal(videosNeeded(gap, median, 4), null);
  // Fifty a week: 28 in four days, not 29.
  assert.equal(videosNeeded(2800, 100, 4), 28);
  assert.equal(videosNeeded(2900, 100, 4), null);
});

test("the month's forecast beside the targets of some accounts is of those accounts only", () => {
  const rows = [{ account: "A", actual_commission: 2600 }, { account: "B", actual_commission: null }, { account: "C", actual_commission: 90_000 }];
  assert.equal(ownForecast(rows, ["A", "B"], { finished_days: 26, scope_days: 31, unfinished_commission: {} }), 3100);
});
