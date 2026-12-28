import assert from "node:assert/strict";
import test from "node:test";
import { cardLastDay, commissionRow, commissionTone, latestSellingDay, slowPaceAlert, todayPace, todayTitle } from "./today-card.ts";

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
  assert.deepEqual(latestSellingDay(accounts, ["A", "B", "C", "NEW"]), { day: "2026-12-25", commission: 120, accounts: 2, of: 3 });
  assert.deepEqual(latestSellingDay(accounts, ["C"]), { day: "2026-12-20", commission: 7, accounts: 1, of: 1 });
  // An account that stopped selling weeks ago (often an archived one) is not waited for.
  assert.deepEqual(latestSellingDay([...accounts, account("OLD", "2026-12-10", 5)], ["A", "B", "OLD"]), { day: "2026-12-25", commission: 120, accounts: 2, of: 2 });
  assert.equal(latestSellingDay([...accounts, account("SLOW", "2026-12-11", 5)], ["A", "B", "SLOW"]).of, 3);
  assert.equal(latestSellingDay(accounts, ["NEW"]), null);
  assert.equal(latestSellingDay([], ["A"]), null);
});

const last = { day: "2026-12-25", commission: 2_500_000, accounts: 2, of: 2 };
const pace = { perDay: 1_000_000, own: null, behind: false };
const tone = (change = {}, paced = {}) => commissionTone({ ...last, ...change }, { ...pace, ...paced }, "2026-12-26");

test("a good day is not green while the month is behind its pace", () => {
  assert.equal(tone(), "success");
  assert.equal(tone({ commission: 999_999 }), "warning");
  assert.equal(tone({}, { behind: true }), "warning");
  assert.equal(commissionTone(null, { ...pace, behind: true }, "2026-12-26"), "warning");
  assert.equal(commissionTone(null, pace, "2026-12-26"), "neutral");
  assert.equal(commissionTone(last, null, "2026-12-26"), "neutral");
  // Nothing left to earn this month: no day falls short any more.
  assert.equal(tone({ commission: 0 }, { perDay: 0 }), "success");
});

test("a day that only some of the accounts have is not judged against what all of them need", () => {
  assert.equal(tone({ commission: 999_999, accounts: 1 }), "neutral");
  assert.equal(tone({ accounts: 1 }), "neutral");
});

test("today is not over, so it is not judged yet", () => {
  assert.equal(tone({ day: "2026-12-26", commission: 1 }), "neutral");
  assert.equal(tone({ day: "2026-12-26" }), "neutral");
});

test("there is a daily need to show only with a target, in a month that has days left", () => {
  assert.deepEqual(todayPace(5, 3, true, null, false), { perDay: 5, own: null, behind: false });
  assert.deepEqual(todayPace(5, 3, false, ["A"], true), { perDay: 5, own: ["A"], behind: true });
  // A target of 0 is no target: it must not read as reached.
  assert.equal(todayPace(0, 3, false, null, false), null);
  assert.equal(todayPace(5, 0, true, null, false), null);
  assert.equal(todayPace(null, 3, true, null, false), null);
});

test("the daily need is said even when no day can be read", () => {
  const behind = commissionRow(null, { ...pace, behind: true }, "2026-12-26", false);
  assert.equal(behind.tone, "warning");
  assert.match(behind.value, /^Cần 1\.000\.000\s₫\/ngày$/);
  assert.equal(behind.note, "Tháng đang chậm");
  assert.equal(behind.day, null);
  // Not while the figures are still being read, and not without a daily need.
  assert.equal(commissionRow(null, pace, "2026-12-26", true), null);
  assert.equal(commissionRow(null, null, "2026-12-26", false), null);
});

test("the line says how many accounts have the day, and that the month is behind", () => {
  assert.match(commissionRow({ ...last, accounts: 1 }, pace, "2026-12-26", false).note, / · 1\/2 tài khoản$/);
  assert.match(commissionRow(last, { ...pace, behind: true }, "2026-12-26", false).note, /^Tháng đang chậm · cần 1\.000\.000\s₫\/ngày$/);
});

test("a day of the month before is not held against this month's need", () => {
  const december = { ...last, day: "2026-12-31", commission: 1 };
  assert.equal(commissionTone(december, pace, "2027-01-02"), "neutral");
  assert.match(commissionRow(december, pace, "2027-01-02", false).note, /^Cần 1\.000\.000\s₫\/ngày$/);
  assert.match(commissionRow({ ...december, commission: 9_000_000 }, pace, "2027-01-02", false).note, /^Cần /);
});

test("a last day of the month before does not call this month slow, even with a target behind", () => {
  const december = { ...last, day: "2026-12-31" };
  const slow = { ...pace, behind: true };
  assert.equal(commissionTone(december, slow, "2027-01-04"), "neutral");
  assert.match(commissionRow(december, slow, "2027-01-04", false).note, /^Cần 1\.000\.000\s₫\/ngày$/);
});

test("the slow-month alert is dropped only where the card's line says the month is slow", () => {
  const card = { perDay: 500, own: null, behind: true };
  const last = { day: "2026-12-26", commission: 100, accounts: 1, of: 1 };
  const alert = (changes) => {
    const { behind, pace, day, pending } = { behind: true, pace: card, day: last, pending: false, ...changes };
    return slowPaceAlert(behind, 500, pace, day, "2026-12-27", pending);
  };
  assert.equal(alert({}), null);
  assert.equal(alert({ day: null }), null);
  // No card, or a card whose last day with orders is of the month before: it does not call the month slow.
  assert.equal(alert({ pace: null }), 500);
  assert.equal(alert({ day: { ...last, day: "2026-11-30" } }), 500);
  assert.match(commissionRow({ ...last, day: "2026-11-30" }, card, "2026-12-27", false).note, /^Cần 500/);
  assert.equal(alert({ behind: false }), null);
  // Still loading: wait for the card instead of showing a line that vanishes.
  assert.equal(alert({ day: null, pending: true }), null);
});

test("the card's money is of every account in scope; the daily need is judged on those with a target and says so", () => {
  const account = (code, dayCommission) => ({ code, day: "2026-12-26", dayCommission, monthCommission: 9_000_000 });
  const recent = { accounts: [account("A", 600_000), account("B", 300_000), account("C", 500_000)] };
  const own = { perDay: 1_000_000, own: ["A", "B"], behind: false };
  const shown = cardLastDay(recent, own, [], ["A", "B", "C"]);
  const row = commissionRow(shown, own, "2026-12-27", false);
  assert.match(row.value, /^1\.400\.000\s₫ ngày 26\/12$/);
  // All three together pass the need, the two it is about do not.
  assert.equal(row.tone, "warning");
  assert.match(row.note, /^2 tài khoản có mục tiêu được 900\.000\s₫, cần 1\.000\.000\s₫\/ngày$/);
  // The same money in both: no need to say it twice.
  assert.match(commissionRow(cardLastDay(recent, own, ["A", "B"], []), own, "2026-12-27", false).note, /^Cần 1\.000\.000\s₫\/ngày cho 2 tài khoản có mục tiêu$/);
  // No file of theirs for the day the card shows: nothing to judge.
  const stale = { accounts: [{ ...account("A", 1), day: "2026-12-25" }, account("C", 500_000)] };
  const one = { ...own, own: ["A"] };
  assert.equal(commissionRow(cardLastDay(stale, one, [], ["A", "C"]), one, "2026-12-27", false).tone, "neutral");
});
