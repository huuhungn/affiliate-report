import assert from "node:assert/strict";
import { test } from "node:test";
import { cancelReminders, onReminderTap, planDigests, REMINDER_DAYS, resumeReminders, setRemindersOn, syncReminders } from "./reminders.ts";

const sample = (id, deadline_at, extra = {}) => ({ id, account: "A", product_name: `Mẫu ${id}`, deadline_at, status: "todo", extended: false, video_url: null, note: null, posted_at: null, ...extra });
// 08:00 on 10 December 2026 in Vietnam.
const NOW = new Date("2026-12-10T01:00:00Z");
const times = (digests) => digests.map((digest) => digest.at.toISOString());

test("a morning is 09:00 in Vietnam whatever the device zone", () => {
  const zone = process.env.TZ;
  try {
    for (const name of ["UTC", "America/Los_Angeles", "Pacific/Kiritimati"]) {
      process.env.TZ = name;
      const [first] = planDigests([sample(1, "2026-12-10T10:00:00Z")], NOW);
      assert.equal(first.at.toISOString(), "2026-12-10T02:00:00.000Z", name);
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("today's morning is skipped once it has passed", () => {
  const [first] = planDigests([sample(1, "2026-12-11T10:00:00Z")], new Date("2026-12-10T02:00:00Z"));
  assert.equal(first.at.toISOString(), "2026-12-11T02:00:00.000Z");
});

test("due within 3 Vietnam calendar days of that morning, not of now", () => {
  // 00:30 on 20 December in Vietnam, still 19 December in UTC: the first morning is the 17th.
  const digests = planDigests([sample(1, "2026-12-19T17:30:00Z")], NOW);
  assert.equal(digests[0].at.toISOString(), "2026-12-17T02:00:00.000Z");
  assert.equal(digests[0].body, "Làm trước: Mẫu 1 · Còn 2 ngày 15 giờ");
});

test("the words are computed for the morning, the first sample is the nearest deadline and the title counts", () => {
  const [first] = planDigests([sample(2, "2026-12-12T02:00:00Z"), sample(1, "2026-12-10T07:00:00Z")], NOW);
  assert.equal(first.title, "2 hàng mẫu cần lên video");
  assert.equal(first.body, "Làm trước: Mẫu 1 · Còn 5 giờ 0 phút");
  const [late] = planDigests([sample(1, "2026-12-09T02:00:00Z")], NOW);
  assert.equal(late.body, "Làm trước: Mẫu 1 · Quá hạn 1 ngày 0 giờ · Còn 27 ngày 0 giờ để đăng bù");
});

test("the 28-day late window ends the reminders", () => {
  // Late since 14 November 09:30 VN: the window closes on 12 December at 09:30.
  const digests = planDigests([sample(1, "2026-11-14T02:30:00Z")], NOW);
  assert.deepEqual(times(digests), ["2026-12-10T02:00:00.000Z", "2026-12-11T02:00:00.000Z", "2026-12-12T02:00:00.000Z"]);
});

test("posted, deleted or nothing due means no reminder", () => {
  assert.deepEqual(planDigests([], NOW), []);
  assert.deepEqual(planDigests([sample(1, "2026-12-11T02:00:00Z", { status: "posted" })], NOW), []);
  assert.deepEqual(planDigests([sample(1, "2027-03-01T02:00:00Z")], NOW), []);
});

test("at most one a morning for 14 mornings, with an id that stays with the day", () => {
  const tasks = [sample(1, "2026-12-09T02:00:00Z"), sample(2, "2026-12-10T05:00:00Z")];
  const digests = planDigests(tasks, NOW);
  assert.equal(digests.length, REMINDER_DAYS);
  assert.equal(new Set(digests.map((digest) => digest.id)).size, REMINDER_DAYS);
  const tomorrow = planDigests(tasks, new Date(NOW.getTime() + 86_400_000));
  assert.equal(tomorrow[0].id, digests[1].id);
});

test("Android: each change cancels and schedules again; sign-out and switching off leave nothing", async () => {
  const calls = [];
  let pending = [];
  let tapped;
  const store = new Map();
  const plugin = {
    requestPermissions: async () => ({ display: "granted" }),
    createChannel: async () => {},
    getPending: async () => ({ notifications: pending }),
    cancel: async ({ notifications }) => { calls.push(`cancel ${notifications.length}`); pending = []; },
    schedule: async ({ notifications }) => {
      calls.push(`schedule ${notifications.length}`);
      assert.ok(notifications.every((item) => item.isExactNotification === false && !("every" in item.schedule)));
      pending = notifications.map(({ id }) => ({ id }));
    },
    removeAllDeliveredNotifications: async () => { calls.push("clear shade"); },
    addListener: (event, listener) => { tapped = listener; return { remove: () => { tapped = undefined; } }; },
  };
  globalThis.window = {
    AffiliateReportAndroid: {},
    Capacitor: { Plugins: { LocalNotifications: plugin } },
    localStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) },
  };
  try {
    const tasks = [sample(1, "2026-12-11T02:00:00Z")];
    assert.equal(await setRemindersOn(true), "on");
    await syncReminders(tasks, NOW);
    await syncReminders(tasks, NOW); // the same plan is not sent twice
    await syncReminders([...tasks, sample(2, "2026-12-11T03:00:00Z")], NOW);
    assert.deepEqual(calls.splice(0), ["schedule 14", "cancel 14", "schedule 14"]);
    await cancelReminders();
    await syncReminders(tasks, NOW); // a list still on screen after sign-out
    assert.deepEqual(calls.splice(0), ["cancel 14", "clear shade"]);
    resumeReminders();
    await syncReminders(tasks, NOW);
    assert.equal(await setRemindersOn(false), "off");
    await syncReminders(tasks, NOW);
    assert.deepEqual(calls.splice(0), ["schedule 14", "cancel 14", "clear shade"]);
    plugin.requestPermissions = async () => ({ display: "denied" });
    assert.equal(await setRemindersOn(true), "denied");
    let opened = 0;
    const stop = onReminderTap(() => { opened += 1; });
    tapped();
    stop();
    assert.equal(opened, 1);
    assert.equal(tapped, undefined);
  } finally {
    delete globalThis.window;
  }
});
