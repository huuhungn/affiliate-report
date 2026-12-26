import assert from "node:assert/strict";
import test from "node:test";
import { latestSellingDay, todayTitle } from "./today-card.ts";

test("the card is of the morning until noon in Vietnam", () => {
  assert.equal(todayTitle(Date.parse("2026-12-26T11:59:00+07:00")), "Sáng nay");
  assert.equal(todayTitle(Date.parse("2026-12-26T12:00:00+07:00")), "Hôm nay");
  assert.equal(todayTitle(Date.parse("2026-12-26T00:00:00+07:00")), "Sáng nay");
});

test("the last day with orders is the newest among the accounts, and only its sales count", () => {
  const account = (code, day, dayCommission, monthCommission = dayCommission) => ({ code, name: code, day, dayCommission, monthCommission });
  const accounts = [
    account("A", "2026-12-25", 100),
    account("B", "2026-12-25", 20),
    // Imported less far: its older day is not added to the newer one.
    account("C", "2026-12-20", 7),
    // Never sold: widgetCommission dates it today, which must not become the last day.
    account("NEW", "2026-12-26", 0),
    account("OTHER", "2026-12-26", 900),
  ];
  assert.deepEqual(latestSellingDay(accounts, ["A", "B", "C", "NEW"]), { day: "2026-12-25", commission: 120 });
  assert.deepEqual(latestSellingDay(accounts, ["C"]), { day: "2026-12-20", commission: 7 });
  assert.equal(latestSellingDay(accounts, ["NEW"]), null);
  assert.equal(latestSellingDay([], ["A"]), null);
});
