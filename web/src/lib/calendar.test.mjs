import assert from "node:assert/strict";
import test from "node:test";

import { addDays, calendarStart, commissionCalendar, moveDay, quantileLevel, weekdayIndex, weeksThatFit } from "./calendar.ts";

const row = (period, actual_commission, orders = actual_commission == null ? null : actual_commission ? 1 : 0, coverage = "covered") => ({ period, actual_commission, orders, coverage });
const days = (calendar) => calendar.weeks.flat().filter(Boolean);

test("weeks start on Monday, days outside start..today are not drawn", () => {
  assert.equal(weekdayIndex("2026-03-09"), 0);
  assert.equal(weekdayIndex("2026-03-08"), 6);
  // Thursday to the Tuesday after next.
  const calendar = commissionCalendar([], "2026-03-05", "2026-03-17");
  assert.deepEqual(calendar.weeks.map((week) => week.map((day) => day?.date.slice(8) ?? "-").join(" ")), [
    "- - - 05 06 07 08",
    "09 10 11 12 13 14 15",
    "16 17 - - - - -",
  ]);
});

test("a single day is one column", () => {
  const calendar = commissionCalendar([row("2026-03-11", 500)], "2026-03-11", "2026-03-11");
  assert.equal(calendar.weeks.length, 1);
  assert.deepEqual(days(calendar), [{ date: "2026-03-11", level: 5, commission: 500, orders: 1, partial: false }]);
});

test("a range crosses the year boundary and keeps the leap day", () => {
  const calendar = commissionCalendar([row("2028-02-29", 10)], "2027-12-30", "2028-03-01");
  const dates = days(calendar).map((day) => day.date);
  assert.equal(dates.length, 2 + 31 + 29 + 1);
  assert.equal(new Set(dates).size, dates.length);
  assert.ok(dates.includes("2027-12-31") && dates.includes("2028-01-01") && dates.includes("2028-02-29"));
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});

test("never imported is not zero, and gaps and today without rows are counted apart", () => {
  const calendar = commissionCalendar(
    [row("2026-03-01", 100), row("2026-03-02", 0), row("2026-03-03", null), row("2026-03-05", 0, 0, "partial")],
    "2026-03-01",
    "2026-03-06",
  );
  assert.deepEqual(days(calendar).map((day) => day.level), [5, 0, null, null, 0, null]);
  assert.equal(days(calendar)[4].partial, true);
  assert.deepEqual(calendar.totals, { commission: 100, orders: 1, orderDays: 1, notImported: 2 });
});

test("an all-zero year has only zero steps", () => {
  const rows = Array.from({ length: 365 }, (_, index) => row(addDays("2026-01-01", index), 0));
  const calendar = commissionCalendar(rows, "2026-01-01", "2026-12-31");
  assert.equal(days(calendar).length, 365);
  assert.ok(days(calendar).every((day) => day.level === 0));
  assert.deepEqual(calendar.totals, { commission: 0, orders: 0, orderDays: 0, notImported: 0 });
});

test("quantile steps spread ordinary days although one record day dwarfs them", () => {
  const level = quantileLevel([10, 20, 30, 40, 1_000_000, 0, 0]);
  assert.deepEqual([0, 10, 20, 30, 40, 1_000_000].map(level), [0, 1, 2, 3, 4, 5]);
  // Equal values share the step, and the highest value is always the top one.
  assert.equal(quantileLevel([7, 7, 7])(7), 5);
  assert.equal(quantileLevel([1, 2])(2), 5);
});

test("arrows move by day and week and stay inside the range", () => {
  const range = ["2026-03-05", "2026-03-20"];
  assert.equal(moveDay("2026-03-10", "ArrowUp", ...range), "2026-03-09");
  assert.equal(moveDay("2026-03-10", "ArrowDown", ...range), "2026-03-11");
  assert.equal(moveDay("2026-03-12", "ArrowLeft", ...range), "2026-03-05");
  assert.equal(moveDay("2026-03-10", "ArrowLeft", ...range), "2026-03-10");
  assert.equal(moveDay("2026-03-10", "ArrowRight", ...range), "2026-03-17");
  assert.equal(moveDay("2026-03-20", "ArrowDown", ...range), "2026-03-20");
  assert.equal(moveDay("2026-03-10", "Home", ...range), "2026-03-05");
  assert.equal(moveDay("2026-03-10", "End", ...range), "2026-03-20");
  assert.equal(moveDay("2026-03-10", "a", ...range), null);
});

test("only as many week columns as fit, at least one", () => {
  assert.equal(weeksThatFit(1000, 53, 14, 3), 53);
  assert.equal(weeksThatFit(235, 53, 14, 3), 14);
  assert.equal(weeksThatFit(5, 53, 14, 3), 1);
});

test("the calendar starts at the first imported month, never later than half a year nor earlier than the loaded year", () => {
  const row = (period, actual_commission) => ({ period, orders: 1, actual_commission });
  assert.equal(calendarStart([row("2026-02-10", null), row("2026-04-15", 5)], "2026-01-01", "2026-07-01"), "2026-04-01");
  assert.equal(calendarStart([row("2026-11-03", 5)], "2026-01-01", "2026-07-01"), "2026-07-01");
  assert.equal(calendarStart([row("2025-12-31", 5)], "2026-01-01", "2026-07-01"), "2026-01-01");
  assert.equal(calendarStart([], "2026-01-01", "2026-07-01"), "2026-07-01");
});
