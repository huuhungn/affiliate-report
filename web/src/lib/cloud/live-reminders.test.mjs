import assert from "node:assert/strict";
import test from "node:test";

import { liveReminderWrite, missingLiveReminders, storedLiveReminders } from "./live-reminders.ts";

test("stored LIVE reminders: one for all accounts, one switched off, what is no hour is dropped", () => {
  assert.deepEqual(storedLiveReminders({ prefs: { live_reminders: { "SARAH.REIGN": 20, ALL: 9, B: null, C: 24, D: "8", E: 1.5 } } }), [
    { account: "", hour: 9 },
    { account: "B", hour: null },
    { account: "SARAH.REIGN", hour: 20 },
  ]);
  for (const settings of [{}, { prefs: {} }, { prefs: { live_reminders: [20] } }, { prefs: { live_reminders: "20" } }]) {
    assert.deepEqual(storedLiveReminders(settings), []);
  }
});

test("a phone's own list adds only what the cloud knows nothing about, and nothing once the data is erased", () => {
  const own = [{ account: "A", hour: 20 }, { account: "B", hour: 9 }, { account: "GONE", hour: 8 }, { account: "", hour: 7 }];
  const accounts = { A: {}, B: {} };
  assert.deepEqual(missingLiveReminders({ accounts, prefs: { live_reminders: { B: null } } }, own), [
    [["prefs", "live_reminders", "A"], 20],
    [["prefs", "live_reminders", "ALL"], 7],
  ]);
  assert.deepEqual(missingLiveReminders({}, own), []);
});

test("a LIVE reminder is written on its own path; an hour that does not exist is refused", () => {
  assert.deepEqual(liveReminderWrite("SARAH.REIGN", 20), [["prefs", "live_reminders", "SARAH.REIGN"], 20]);
  assert.deepEqual(liveReminderWrite("", null), [["prefs", "live_reminders", "ALL"], null]);
  for (const hour of [24, -1, 1.5, Number.NaN]) assert.throws(() => liveReminderWrite("A", hour), RangeError);
});
