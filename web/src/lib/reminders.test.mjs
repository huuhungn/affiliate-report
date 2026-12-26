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
  assert.equal(first.title, "2 hàng mẫu cần trả");
  assert.equal(first.body, "Làm trước: Mẫu 1 · Còn 5 giờ 0 phút");
  const [late] = planDigests([sample(1, "2026-12-09T02:00:00Z")], NOW);
  assert.equal(late.body, "Làm trước: Mẫu 1 · Quá hạn 1 ngày 0 giờ · Còn 27 ngày 0 giờ để trả bù");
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

/** The plugin over a phone that only remembers; `phone.pending` and `phone.shown` are what Android holds. */
function fakePhone() {
  const calls = [];
  const phone = { pending: [], shown: [], tapped: undefined, allowed: "granted" };
  const store = new Map();
  const without = (list, gone) => list.filter(({ id }) => !gone.some((item) => item.id === id));
  const plugin = {
    checkPermissions: async () => ({ display: phone.allowed }),
    requestPermissions: async () => ({ display: phone.allowed }),
    createChannel: async () => {},
    getPending: async () => ({ notifications: phone.pending.map(({ id }) => ({ id })) }),
    cancel: async ({ notifications }) => { calls.push(`cancel ${notifications.length}`); phone.pending = without(phone.pending, notifications); },
    schedule: async ({ notifications }) => {
      calls.push(`schedule ${notifications.length}`);
      assert.ok(notifications.every((item) => item.isExactNotification === false && !("every" in item.schedule)));
      assert.ok(notifications.every((item) => item.largeBody === item.body), "the whole sentence can be read");
      phone.pending = [...without(phone.pending, notifications), ...notifications];
    },
    getDeliveredNotifications: async () => ({ notifications: phone.shown }),
    removeDeliveredNotifications: async ({ notifications }) => { calls.push(`remove ${notifications.length}`); phone.shown = without(phone.shown, notifications); },
    addListener: (event, listener) => { phone.tapped = listener; return { remove: () => { phone.tapped = undefined; } }; },
  };
  globalThis.window = {
    AffiliateReportAndroid: {},
    Capacitor: { Plugins: { LocalNotifications: plugin } },
    localStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) },
  };
  return { calls, phone };
}

test("Android: each change cancels and schedules again; sign-out and switching off leave nothing", async () => {
  const { calls, phone } = fakePhone();
  try {
    const tasks = [sample(1, "2026-12-11T02:00:00Z")];
    assert.equal(await setRemindersOn(true), "on");
    await syncReminders(tasks, NOW);
    await syncReminders(tasks, NOW); // the same plan is not sent twice
    await syncReminders([...tasks, sample(2, "2026-12-11T03:00:00Z")], NOW);
    assert.deepEqual(calls.splice(0), ["schedule 14", "cancel 14", "schedule 14"]);
    await cancelReminders();
    await syncReminders(tasks, NOW); // a list still on screen after sign-out
    assert.deepEqual(calls.splice(0), ["cancel 14"]);
    resumeReminders();
    await syncReminders(tasks, NOW);
    assert.equal(await setRemindersOn(false), "off");
    await syncReminders(tasks, NOW);
    assert.deepEqual(calls.splice(0), ["schedule 14", "cancel 14"]);
    phone.allowed = "denied";
    assert.equal(await setRemindersOn(true), "denied");
    let opened = 0;
    const stop = onReminderTap(() => { opened += 1; });
    phone.tapped();
    stop();
    assert.equal(opened, 1);
    assert.equal(phone.tapped, undefined);
  } finally {
    delete globalThis.window;
  }
});

test("Android: a permission taken back is not asked for again by the background refresh", async () => {
  const { calls, phone } = fakePhone();
  try {
    const tasks = [sample(1, "2026-12-11T02:00:00Z")];
    assert.equal(await setRemindersOn(true), "on");
    phone.allowed = "denied";
    for (let minute = 0; minute < 3; minute++) await syncReminders(tasks, NOW);
    assert.deepEqual(calls, []);
    phone.allowed = "granted";
    await syncReminders(tasks, NOW);
    assert.deepEqual(calls, ["schedule 14"]);
  } finally {
    delete globalThis.window;
  }
});

test("Android: this morning's reminder survives nine o'clock and goes once its sample is posted", async () => {
  const { phone } = fakePhone();
  try {
    const tasks = [sample(1, "2026-12-11T02:00:00Z")];
    const nine = new Date("2026-12-10T02:00:00Z");
    assert.equal(await setRemindersOn(true), "on");
    await syncReminders(tasks, NOW);
    const late = phone.pending[0];
    await syncReminders(tasks, nine); // Android has not delivered it yet
    assert.ok(phone.pending.some(({ id }) => id === late.id));
    phone.pending = phone.pending.filter(({ id }) => id !== late.id);
    phone.shown = [{ ...late, tag: undefined }, { id: late.id - 1, title: "yesterday", body: "" }];
    await syncReminders([...tasks, sample(2, "2026-12-20T02:00:00Z")], nine); // still true, yesterday's is not
    assert.deepEqual(phone.shown.map(({ id }) => id), [late.id]);
    await syncReminders([{ ...tasks[0], status: "posted" }], nine);
    assert.deepEqual([phone.shown, phone.pending], [[], []]);
  } finally {
    delete globalThis.window;
  }
});

test("Android: a switch the WebView lost comes back while Android holds reminders; one switched off stays off", async () => {
  const { phone } = fakePhone();
  const key = "affiliate-report.sample-reminders";
  const tasks = [sample(1, "2026-12-11T02:00:00Z")];
  try {
    const before = await import("./reminders.ts?before");
    await before.setRemindersOn(true);
    await before.syncReminders(tasks, NOW);
    window.localStorage.removeItem(key); // the power went out
    const ended = await import("./reminders.ts?ended"); // and the session was over at the next start
    const held = phone.pending;
    await ended.cancelReminders();
    assert.equal(ended.remindersOn(), false, "the next account does not find it switched on");
    assert.equal(phone.pending.length, 0);
    phone.pending = held;
    const after = await import("./reminders.ts?after");
    await after.syncReminders(tasks, NOW);
    assert.equal(after.remindersOn(), true);
    assert.equal(phone.pending.length, 14);

    await after.setRemindersOn(false);
    const again = await import("./reminders.ts?again"); // closed before the cancel went through
    await again.syncReminders(tasks, NOW);
    assert.equal(again.remindersOn(), false);
    assert.equal(phone.pending.length, 0);

    window.localStorage.removeItem(key);
    const fresh = await import("./reminders.ts?fresh"); // never switched on
    await fresh.syncReminders(tasks, NOW);
    assert.equal(fresh.remindersOn(), false);
    assert.equal(phone.pending.length, 0);
  } finally {
    delete globalThis.window;
  }
});

test("Android: the LIVE countdown's notifications survive the reminders' cleanup, switched on or off", async () => {
  const { phone } = fakePhone();
  try {
    const live = { id: 1, tag: "live-timer", title: "Đang LIVE", body: "" };
    phone.shown = [live, { id: 20000, title: "yesterday", body: "" }];
    await setRemindersOn(true);
    await syncReminders([sample(1, "2026-12-11T02:00:00Z")], NOW);
    assert.deepEqual(phone.shown, [live]);
    await cancelReminders();
    assert.deepEqual([phone.shown, phone.pending], [[live], []]);
    resumeReminders();
  } finally {
    delete globalThis.window;
  }
});
