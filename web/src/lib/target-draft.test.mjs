import assert from "node:assert/strict";
import test from "node:test";
import { caretAfterGrouping, groupDigits, ordersForCommission, ownAccountTargets, parseDraft, targetPace } from "./target-draft.ts";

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
