import assert from "node:assert/strict";
import test from "node:test";

import { MIN_ACTIVE_DAYS, streakModel } from "./streaks.ts";

const row = (period, orders, actual_commission = orders == null ? null : orders * 1000) => ({ period, orders, actual_commission });

test("no rows, one order day or only unknown days is an empty state with the count it found", () => {
  assert.deepEqual(streakModel([]), { status: "empty", activeDays: 0 });
  assert.deepEqual(streakModel([row("2026-03-01", 3)]), { status: "empty", activeDays: 1 });
  // A covered day without orders and a never-imported day are not order days.
  assert.deepEqual(streakModel([row("2026-03-01", 3), row("2026-03-02", 0), row("2026-03-03", null)]), { status: "empty", activeDays: 1 });
  assert.equal(MIN_ACTIVE_DAYS, 2);
});

test("month trends have no day to count and stay empty", () => {
  assert.equal(streakModel([row("2026-03", 5), row("2026-04", 6)]).status, "empty");
});

test("two days without orders end a streak and the longest run wins over the current one", () => {
  const model = streakModel([
    row("2026-03-01", 1), row("2026-03-02", 1), row("2026-03-03", 1), row("2026-03-04", 0), row("2026-03-05", 0),
    row("2026-03-06", 2), row("2026-03-07", 2),
  ]);
  assert.equal(model.status, "ready");
  assert.deepEqual(model.longestStreak, { length: 3, start: "2026-03-01", end: "2026-03-03" });
  assert.deepEqual(model.currentStreak, { length: 2, start: "2026-03-06", end: "2026-03-07" });
});

test("one day without orders in 7 is a rest day: it keeps the streak and is not counted in it", () => {
  const model = streakModel([row("2026-03-01", 1), row("2026-03-02", 0), row("2026-03-03", 1), row("2026-03-04", 1)]);
  assert.deepEqual(model.currentStreak, { length: 3, start: "2026-03-01", end: "2026-03-04" });
  // Still alive while the rest day is the latest day.
  const resting = streakModel([row("2026-03-01", 1), row("2026-03-02", 1), row("2026-03-03", 0)]);
  assert.deepEqual(resting.currentStreak, { length: 2, start: "2026-03-01", end: "2026-03-02" });
});

test("a second rest day ends the streak inside the same 7 days and is allowed from the 8th", () => {
  const days = (rests) => Array.from({ length: 12 }, (_, i) => row(`2026-03-${String(i + 1).padStart(2, "0")}`, rests.includes(i + 1) ? 0 : 1));
  // Rest days 2 and 8 are 6 days apart: both inside March 2-8, so the streak goes on from March 3.
  assert.deepEqual(streakModel(days([2, 8])).currentStreak, { length: 9, start: "2026-03-03", end: "2026-03-12" });
  // Rest days 2 and 9 are 7 days apart: no 7 days hold both.
  assert.deepEqual(streakModel(days([2, 9])).currentStreak, { length: 10, start: "2026-03-01", end: "2026-03-12" });
});

test("a second rest day restarts the streak after the previous one, so older data never shortens it", () => {
  const rows = [..."x-xxx-xxxxxxxxxxxxxx"].map((mark, at) => row(`2026-03-${String(at + 1).padStart(2, "0")}`, mark === "x" ? 1 : 0));
  assert.deepEqual(streakModel(rows).currentStreak, { length: 17, start: "2026-03-03", end: "2026-03-20" });
  assert.deepEqual(streakModel(rows.slice(2)).currentStreak, streakModel(rows).currentStreak);
});

test("a never-imported day is not a rest day", () => {
  for (const unknown of [[row("2026-03-03", null)], []]) {
    const model = streakModel([row("2026-03-01", 1), row("2026-03-02", 1), ...unknown, row("2026-03-04", 1)]);
    assert.deepEqual(model.currentStreak, { length: 1, start: "2026-03-04", end: "2026-03-04" });
  }
});

test("sparse rows skip empty days, so a missing calendar day also ends a streak", () => {
  const model = streakModel([row("2026-03-01", 1), row("2026-03-02", 1), row("2026-03-04", 1)]);
  assert.deepEqual(model.longestStreak, { length: 2, start: "2026-03-01", end: "2026-03-02" });
  assert.deepEqual(model.currentStreak, { length: 1, start: "2026-03-04", end: "2026-03-04" });
});

test("a never-imported day ends a streak but trailing unknown days do not move the latest day", () => {
  const model = streakModel([
    row("2026-03-01", 1), row("2026-03-02", null), row("2026-03-03", 1), row("2026-03-04", 1),
    row("2026-03-05", null), row("2026-03-06", null),
  ]);
  assert.equal(model.latestDay, "2026-03-04");
  assert.deepEqual(model.longestStreak, { length: 2, start: "2026-03-03", end: "2026-03-04" });
  assert.deepEqual(model.currentStreak, { length: 2, start: "2026-03-03", end: "2026-03-04" });
});

test("a streak that ended before the latest day is not current", () => {
  const model = streakModel([row("2026-03-01", 1), row("2026-03-02", 1), row("2026-03-03", 1), row("2026-03-04", 0), row("2026-03-05", 0)]);
  assert.equal(model.latestDay, "2026-03-05");
  assert.equal(model.currentStreak, null);
  assert.equal(model.longestStreak.length, 3);
});

test("streaks cross month and year boundaries and ignore row order", () => {
  const model = streakModel([row("2027-01-01", 1), row("2026-12-31", 1), row("2026-12-30", 1), row("2027-03-01", 1)]);
  assert.deepEqual(model.longestStreak, { length: 3, start: "2026-12-30", end: "2027-01-01" });
  assert.deepEqual(model.currentStreak, { length: 1, start: "2027-03-01", end: "2027-03-01" });
});

test("equal longest streaks report the earliest run", () => {
  const model = streakModel([row("2026-03-01", 1), row("2026-03-02", 1), row("2026-03-04", 1), row("2026-03-05", 1)]);
  assert.equal(model.longestStreak.start, "2026-03-01");
});

test("ties for a record go to the earliest day, so only a strictly better latest day is new", () => {
  const tied = streakModel([row("2026-03-01", 5), row("2026-03-02", 2), row("2026-03-03", 5)]);
  assert.deepEqual(tied.bestOrdersDay, { value: 5, period: "2026-03-01", isNew: false });
  assert.deepEqual(tied.bestCommissionDay, { value: 5000, period: "2026-03-01", isNew: false });

  const beaten = streakModel([row("2026-03-01", 5), row("2026-03-02", 2), row("2026-03-03", 6)]);
  assert.deepEqual(beaten.bestOrdersDay, { value: 6, period: "2026-03-03", isNew: true });
  assert.deepEqual(beaten.bestCommissionDay, { value: 6000, period: "2026-03-03", isNew: true });
});

test("the best commission day and the best orders day can differ", () => {
  const model = streakModel([row("2026-03-01", 9, 1000), row("2026-03-02", 2, 90_000), row("2026-03-03", 1, 500)]);
  assert.deepEqual(model.bestOrdersDay, { value: 9, period: "2026-03-01", isNew: false });
  assert.deepEqual(model.bestCommissionDay, { value: 90_000, period: "2026-03-02", isNew: false });
});

test("a day record needs a value above zero and ignores a commission that is null", () => {
  const model = streakModel([row("2026-03-01", 1, 0), row("2026-03-02", 1, null)]);
  assert.equal(model.bestCommissionDay, null);
  assert.equal(model.bestCommissionMonth, null);
  assert.equal(model.bestOrdersDay.value, 1);
});

test("month totals add the days of each calendar month across a month boundary", () => {
  const model = streakModel([
    row("2026-01-30", 1, 100), row("2026-01-31", 1, 100),
    row("2026-02-01", 1, 150), row("2026-02-02", 1, 60), row("2026-02-03", 1, 1),
  ]);
  // January 200 vs February 211, but the range starts on January 30: beating a cut month is not a record.
  assert.deepEqual(model.bestCommissionMonth, { value: 211, period: "2026-02", isNew: false });

  const fullJanuary = streakModel([
    ...Array.from({ length: 31 }, (_, i) => row(`2026-01-${String(i + 1).padStart(2, "0")}`, 1, i === 0 ? 100 : 0)),
    row("2026-02-01", 1, 150), row("2026-02-02", 1, 60), row("2026-02-03", 1, 1),
  ]);
  assert.deepEqual(fullJanuary.bestCommissionMonth, { value: 211, period: "2026-02", isNew: true });

  const earlier = streakModel([
    row("2026-01-30", 1, 300), row("2026-01-31", 1, 300),
    row("2026-02-01", 1, 150), row("2026-02-02", 1, 60),
  ]);
  assert.deepEqual(earlier.bestCommissionMonth, { value: 600, period: "2026-01", isNew: false });
});

test("a month record needs an earlier month and months with equal totals go to the earliest", () => {
  const single = streakModel([row("2026-03-01", 1, 100), row("2026-03-02", 1, 100)]);
  assert.deepEqual(single.bestCommissionMonth, { value: 200, period: "2026-03", isNew: false });

  const tied = streakModel([row("2026-02-01", 1, 200), row("2026-03-01", 1, 100), row("2026-03-02", 1, 100)]);
  assert.deepEqual(tied.bestCommissionMonth, { value: 200, period: "2026-02", isNew: false });
});

test("the latest day is new only when a day record is held by it, and it is not after unknown trailing days", () => {
  const model = streakModel([row("2026-03-01", 1), row("2026-03-02", 4), row("2026-03-03", null)]);
  assert.equal(model.latestDay, "2026-03-02");
  assert.equal(model.bestOrdersDay.isNew, true);

  const lowLatest = streakModel([row("2026-03-01", 4), row("2026-03-02", 1)]);
  assert.equal(lowLatest.bestOrdersDay.isNew, false);
});

test("a missing or partial comparison day suppresses the monthly record badge", () => {
  const january = Array.from({ length: 31 }, (_, i) => ({ ...row(`2026-01-${String(i + 1).padStart(2, "0")}`, 1, 1), coverage: "covered" }));
  const february = row("2026-02-01", 1, 100);
  assert.equal(streakModel([...january, february]).bestCommissionMonth.isNew, true);
  assert.equal(streakModel([...january.slice(1), february]).bestCommissionMonth.isNew, false);
  january[10].coverage = "partial";
  assert.equal(streakModel([...january, february]).bestCommissionMonth.isNew, false);
});
