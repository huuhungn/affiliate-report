import assert from "node:assert/strict";
import test from "node:test";
import { caretAfterGrouping, groupDigits, ordersForCommission, ordersPerDayNeeded, ownAccountPace, ownAccountTargets, parseDraft, targetPace, projectedGap, videosNeeded } from "./target-draft.ts";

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
  assert.deepEqual(targetPace("2026-12-01", "2026-12-31", "2026-12-24"), { elapsed: 24 / 31, remainingDays: 7 });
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

test("the gap is what the month misses at its pace so far; with own targets, account by account", () => {
  const target = { monthly_target: 1000, projected_month_end: 600, remaining_days: 10, elapsed_days: 20, scope_days: 30 };
  assert.equal(projectedGap(target, [], null), 400);
  assert.equal(projectedGap({ ...target, projected_month_end: 1200 }, [], null), 0);
  const rows = [
    { account: "A", monthly_target: 600, actual_commission: 200 },
    // Far over its own target: that covers none of A's gap.
    { account: "B", monthly_target: 100, actual_commission: 900 },
    { account: "C", monthly_target: null, actual_commission: 0 },
  ];
  assert.equal(projectedGap({ ...target, monthly_target: null }, rows, ["A", "B"]), 300);
  // No forecast (nothing imported, another month) or no day left: nothing to say.
  for (const none of [null, undefined, { ...target, projected_month_end: null }, { ...target, remaining_days: 0 }]) assert.equal(projectedGap(none, rows, null), 0);
});

test("videos needed round up, and nothing is said without a gap or a video worth above zero", () => {
  assert.equal(videosNeeded(400, 100), 4);
  assert.equal(videosNeeded(401, 100), 5);
  for (const [gap, median] of [[400, 0], [400, null], [0, 100]]) assert.equal(videosNeeded(gap, median), null);
});
