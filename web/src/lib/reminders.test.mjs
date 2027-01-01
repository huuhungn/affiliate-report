import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { row } from "./engine/engine-testkit.mjs";
import { buildReportModel } from "./engine/report-model.ts";
import { setAmountsHidden } from "./hide-amounts.ts";
import { refreshRecap } from "./recap-sync.ts";
import { cancelReminders, liveReminders, nextRecapAt, onReminderTap, RECAP_ID, recapOn, planDigests, planLiveReminders, REMINDER_DAYS, resumeReminders, setLiveReminder, setRecapOn, setRemindersOn, syncLiveReminders, syncRecap, syncReminders } from "./reminders.ts";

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
  const phone = { pending: [], shown: [], tapped: undefined, allowed: "granted", exact: "granted" };
  const store = new Map();
  const without = (list, gone) => list.filter(({ id }) => !gone.some((item) => item.id === id));
  const plugin = {
    checkPermissions: async () => ({ display: phone.allowed }),
    checkExactNotificationSetting: async () => ({ exact_alarm: phone.exact }),
    requestPermissions: async () => ({ display: phone.allowed }),
    createChannel: async () => {},
    getPending: async () => ({ notifications: phone.pending.map(({ id, title, body, extra }) => ({ id, title, body, extra })) }),
    cancel: async ({ notifications }) => { calls.push(`cancel ${notifications.length}`); phone.pending = without(phone.pending, notifications); },
    schedule: async ({ notifications }) => {
      calls.push(`schedule ${notifications.length}`);
      assert.ok(notifications.every((item) => item.isExactNotification === (Boolean(item.schedule.on) && phone.exact === "granted") && !("every" in item.schedule)));
      assert.ok(notifications.every((item) => item.largeBody === item.body), "the whole sentence can be read");
      phone.pending = [...without(phone.pending, notifications), ...notifications];
      phone.shown = without(phone.shown, notifications); // Android takes a shown one off when its id is scheduled again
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
    phone.shown = [{ ...phone.pending[0], tag: undefined }, { id: 900_000_000, title: "LIVE", body: "" }];
    await syncReminders(tasks, NOW);
    assert.deepEqual(calls.splice(0), ["schedule 14", "cancel 14", "remove 1"]);
    assert.deepEqual(phone.shown.map(({ id }) => id), [900_000_000]);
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

const SHOPS = [{ code: "A", display_name: "Shop A", active: true }, { code: "B", display_name: "Shop B", active: true }];
const LIVE_KEY = "affiliate-report.live-reminders";
const ids = (list) => list.map(({ id }) => id).sort((a, b) => a - b);
const clock = (at) => ({ hour: new Date(at).getHours(), minute: new Date(at).getMinutes() });

test("a LIVE reminder rings 15 minutes before its hour in Vietnam, on the phone's own clock", () => {
  const zone = process.env.TZ;
  try {
    for (const name of ["Asia/Ho_Chi_Minh", "UTC", "America/Los_Angeles", "Asia/Kathmandu"]) {
      process.env.TZ = name;
      const [evening, midnight] = planLiveReminders([{ account: "A", hour: 20 }, { account: "", hour: 0 }], SHOPS, NOW);
      assert.deepEqual(evening.on, clock("2026-12-10T12:45:00Z"), name); // 19:45 in Vietnam
      assert.deepEqual(midnight.on, clock("2026-12-10T16:45:00Z"), name); // 23:45 the evening before 00:00
      assert.equal(evening.title, "Sắp đến giờ LIVE: Shop A");
      assert.equal(evening.body, "Chuẩn bị LIVE cho khung 20:00–20:59.");
      assert.equal(midnight.title, "Sắp đến giờ LIVE");
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("an archived or unknown account has no LIVE reminder, a renamed one rings under its new name", () => {
  const list = [{ account: "A", hour: 20 }, { account: "B", hour: 9 }, { account: "gone", hour: 8 }];
  const plan = planLiveReminders(list, [{ ...SHOPS[0], display_name: "Tên mới" }, { ...SHOPS[1], active: false }], NOW);
  assert.deepEqual(plan.map(({ title }) => title), ["Sắp đến giờ LIVE: Tên mới"]);
  assert.deepEqual(planLiveReminders([{ account: "", hour: 20 }], [SHOPS[0]], NOW), [], "one account: the page cannot show this one");
});

test("Android: one repeating LIVE reminder per account, apart from the sample plan", async () => {
  const { calls, phone } = fakePhone();
  try {
    const tasks = [sample(1, "2026-12-11T02:00:00Z")];
    resumeReminders();
    await setRemindersOn(true);
    await syncReminders(tasks, NOW);
    assert.equal(await setLiveReminder("A", 20), "on");
    assert.equal(await setLiveReminder("B", 9), "on");
    await syncLiveReminders(SHOPS, NOW);
    await syncLiveReminders(SHOPS, new Date(NOW.getTime() + 60_000)); // the same plan is not sent twice
    assert.deepEqual(calls.splice(0), ["schedule 14", "schedule 2"]);
    const live = phone.pending.filter(({ id }) => id >= 900_000_000);
    assert.ok(live.every((item) => item.schedule.on && item.schedule.allowWhileIdle && !item.schedule.at));
    assert.ok(live.every((item) => item.isExactNotification), "on time where Android allows it");

    // Neither plan cancels the other's notifications, pending or shown.
    phone.shown = [{ ...live[0], tag: undefined }];
    await syncReminders([...tasks, sample(2, "2026-12-11T03:00:00Z")], NOW);
    assert.deepEqual(calls.splice(0), ["cancel 14", "schedule 14"]);
    assert.equal(phone.pending.length, 16);
    assert.equal(phone.shown.length, 1);

    assert.equal(await setLiveReminder("B", null), "off");
    await syncLiveReminders(SHOPS, NOW);
    assert.deepEqual(calls.splice(0), ["cancel 1"]);
    assert.equal(phone.pending.length, 15);
    await syncLiveReminders([{ ...SHOPS[0], active: false }], NOW); // archived
    assert.deepEqual(calls.splice(0), ["remove 1", "cancel 1"]);
    assert.equal(phone.pending.length, 14);
  } finally {
    delete globalThis.window;
  }
});

test("Android: a LIVE reminder whose record outlived its alarm is armed again once its hour is over", async () => {
  const { calls, phone } = fakePhone();
  try {
    const app = await import("./reminders.ts?forcestop");
    await app.setLiveReminder("A", 20); // rings at 19:45 in Vietnam
    await app.syncLiveReminders(SHOPS, NOW);
    const next = await import("./reminders.ts?afterforcestop");
    calls.length = 0;
    await next.syncLiveReminders(SHOPS, new Date("2026-12-10T12:50:00Z")); // 19:50: a late one may still be on its way
    await next.syncLiveReminders(SHOPS, new Date("2026-12-10T12:51:00Z"));
    assert.deepEqual(calls, []);
    await next.syncLiveReminders(SHOPS, new Date("2026-12-10T13:46:00Z"));
    await next.syncLiveReminders(SHOPS, new Date("2026-12-10T13:47:00Z"));
    assert.deepEqual(calls, ["schedule 1"]);
    assert.equal(phone.pending.length, 1);
  } finally {
    delete globalThis.window;
  }
});

test("Android 12: a LIVE reminder never opens the exact alarm settings", async () => {
  const { phone } = fakePhone();
  try {
    phone.exact = "denied";
    const app = await import("./reminders.ts?android12");
    await app.setLiveReminder("A", 20);
    await app.syncLiveReminders(SHOPS, NOW);
    assert.deepEqual(phone.pending.map((item) => item.isExactNotification), [false]);
  } finally {
    delete globalThis.window;
  }
});

test("Android: LIVE reminders do not bring the sample switch back", async () => {
  const { phone } = fakePhone();
  try {
    const app = await import("./reminders.ts?liveonly");
    await app.setLiveReminder("A", 20);
    await app.syncLiveReminders(SHOPS, NOW);
    await app.syncReminders([sample(1, "2026-12-11T02:00:00Z")], NOW);
    assert.equal(app.remindersOn(), false);
    assert.deepEqual(ids(phone.pending), [900_000_000]);
  } finally {
    delete globalThis.window;
  }
});

test("Android: a permission refused sets no LIVE reminder, one taken back is not asked for again", async () => {
  const { calls, phone } = fakePhone();
  try {
    const app = await import("./reminders.ts?livedenied");
    phone.allowed = "denied";
    assert.equal(await app.setLiveReminder("A", 20), "denied");
    assert.deepEqual(app.liveReminders(), []);
    phone.allowed = "granted";
    await app.setLiveReminder("A", 20);
    phone.allowed = "denied";
    await app.syncLiveReminders(SHOPS, NOW);
    assert.deepEqual(calls, []);
    phone.allowed = "granted";
    await app.syncLiveReminders(SHOPS, NOW);
    assert.deepEqual(calls, ["schedule 1"]);
  } finally {
    delete globalThis.window;
  }
});

test("Android: a LIVE list the WebView lost comes back; one still on its way is not moved to tomorrow", async () => {
  const { calls, phone } = fakePhone();
  try {
    const before = await import("./reminders.ts?livebefore");
    await before.setLiveReminder("A", 20);
    await before.syncLiveReminders(SHOPS, NOW);
    window.localStorage.removeItem(LIVE_KEY); // the power went out
    calls.length = 0;
    const after = await import("./reminders.ts?liveafter");
    // 19:50 in Vietnam: the 19:45 alarm is inexact and may still be on its way.
    await after.syncLiveReminders(SHOPS, new Date("2026-12-10T12:50:00Z"));
    assert.deepEqual(after.liveReminders(), [{ account: "A", hour: 20 }]);
    assert.deepEqual(calls, []);
    assert.equal(phone.pending.length, 1);
    const later = await import("./reminders.ts?livelater");
    await later.syncLiveReminders(SHOPS, new Date("2026-12-10T14:00:00Z"));
    assert.deepEqual(calls, ["schedule 1"]);
  } finally {
    delete globalThis.window;
  }
});

test("Android: sign-out and an ended session remove the LIVE reminders for good", async () => {
  const { phone } = fakePhone();
  try {
    resumeReminders();
    await setLiveReminder("A", 20);
    await syncLiveReminders(SHOPS, NOW);
    const held = phone.pending[0];
    phone.shown = [{ ...held, tag: undefined }];
    await cancelReminders();
    assert.deepEqual([phone.pending, phone.shown, liveReminders()], [[], [], []]);
    await syncLiveReminders(SHOPS, NOW); // a page still open after sign-out
    assert.equal(phone.pending.length, 0);
    // Android may keep a record of one that was on screen: the next session must not take it back.
    phone.pending = [held];
    const next = await import("./reminders.ts?livenext");
    await next.syncLiveReminders(SHOPS, NOW);
    assert.deepEqual([phone.pending, next.liveReminders()], [[], []]);
  } finally {
    resumeReminders();
    delete globalThis.window;
  }
});

test("Android: LIVE reminders follow the cloud, and the ones set before they were kept there go up once", async () => {
  const { calls, phone } = fakePhone();
  const kept = new Map();
  const cloud = {
    load: async () => [...kept].map(([account, hour]) => ({ account, hour })),
    add: async (own) => { for (const { account, hour } of own) { calls.push(`add ${account} ${hour}`); kept.set(account, hour); } },
  };
  try {
    const app = await import("./reminders.ts?livecloud");
    await app.setLiveReminder("A", 20);
    await app.setLiveReminder("B", 9);
    kept.set("B", 7); // already set on another phone
    assert.deepEqual(await app.pullLiveReminders(cloud), [{ account: "B", hour: 7 }, { account: "A", hour: 20 }]);
    await app.pullLiveReminders(cloud);
    assert.deepEqual(calls.splice(0), ["add A 20"]);
    await app.syncLiveReminders(SHOPS, NOW);
    assert.equal(phone.pending.length, 2);

    kept.set("A", null).set("B", 8); // switched off and moved on the other phone
    assert.deepEqual(await app.pullLiveReminders(cloud), [{ account: "B", hour: 8 }]);
    await app.syncLiveReminders(SHOPS, NOW);
    assert.deepEqual(phone.pending.map((item) => item.extra), [{ account: "B", hour: 8 }]);
    assert.deepEqual(calls.splice(0), ["schedule 2", "cancel 1", "schedule 1"]);

    // Signed out while the answer was on its way: this phone must not ring for that user again.
    const late = app.pullLiveReminders({ ...cloud, load: async () => { await app.cancelReminders(); return [{ account: "B", hour: 8 }]; } });
    assert.deepEqual([await late, app.liveReminders(), phone.pending], [[], [], []]);
    app.resumeReminders();
    assert.deepEqual(await app.pullLiveReminders(cloud), [{ account: "B", hour: 8 }]); // back with the next sign-in
  } finally {
    delete globalThis.window;
  }
});

test("Android: LIVE reminders that cannot go up yet stay on the phone and are offered again", async () => {
  fakePhone();
  let asked = 0;
  const cloud = { load: async () => [{ account: "B", hour: 7 }], add: async () => { asked += 1; throw new Error("offline"); } };
  try {
    const app = await import("./reminders.ts?liveoffline");
    await app.setLiveReminder("A", 20);
    for (const times of [1, 2]) {
      assert.deepEqual(await app.pullLiveReminders(cloud), [{ account: "B", hour: 7 }, { account: "A", hour: 20 }]);
      assert.equal(asked, times);
    }
  } finally {
    delete globalThis.window;
  }
});

test("Android: an empty cloud leaves a lost LIVE list to what Android still holds", async () => {
  fakePhone();
  const cloud = { load: async () => [], add: async () => assert.fail("nothing to send") };
  try {
    const before = await import("./reminders.ts?cloudbefore");
    await before.setLiveReminder("A", 20);
    await before.syncLiveReminders(SHOPS, NOW);
    window.localStorage.removeItem(LIVE_KEY);
    const after = await import("./reminders.ts?cloudafter");
    await after.pullLiveReminders(cloud);
    await after.syncLiveReminders(SHOPS, NOW);
    assert.deepEqual(after.liveReminders(), [{ account: "A", hour: 20 }]);
  } finally {
    delete globalThis.window;
  }
});

test("Android: an upload that never answers holds up no LIVE reminder and is not sent a second time", async () => {
  const { phone } = fakePhone();
  let sent = 0;
  const cloud = { load: async () => [], add: () => { sent += 1; return new Promise(() => {}); } };
  try {
    const app = await import("./reminders.ts?livestuck");
    await app.setLiveReminder("A", 20);
    for (const _ of [1, 2]) assert.deepEqual(await app.pullLiveReminders(cloud), [{ account: "A", hour: 20 }]);
    await app.syncLiveReminders(SHOPS, NOW);
    assert.equal(sent, 1);
    assert.equal(phone.pending.length, 1);
  } finally {
    delete globalThis.window;
  }
});

test("Android: the phone a LIVE reminder comes to has its notification channel before the first one is set", async () => {
  const { phone } = fakePhone();
  const plugin = window.Capacitor.Plugins.LocalNotifications;
  const order = [];
  const { schedule } = plugin;
  plugin.createChannel = async ({ id }) => { order.push(id); };
  plugin.schedule = async (plan) => { order.push("schedule"); await schedule(plan); };
  try {
    const app = await import("./reminders.ts?livechannel");
    await app.pullLiveReminders({ load: async () => [{ account: "A", hour: 20 }], add: async () => assert.fail("nothing to send") });
    await app.syncLiveReminders(SHOPS, NOW);
    assert.deepEqual(order, ["live-slots", "schedule"]);
    assert.equal(phone.pending[0].channelId, "live-slots");
  } finally {
    delete globalThis.window;
  }
});

// ---- weekly recap --------------------------------------------------------------------------------

test("the recap rings the next Sunday at 20:00 in Vietnam, across the new year too", () => {
  const at = (now) => nextRecapAt(new Date(`${now}+07:00`)).toISOString();
  assert.equal(at("2026-12-27T19:59:00"), "2026-12-27T13:00:00.000Z");
  assert.equal(at("2026-12-27T20:01:00"), "2027-01-03T13:00:00.000Z");
  assert.equal(at("2026-12-28T00:00:00"), "2027-01-03T13:00:00.000Z");
});

const isRecap = (id) => id === RECAP_ID || id === RECAP_ID + 1;
const write = (good) => (at) => ({ good, next: `Đọc lúc ${at.toISOString()}.` });

test("Android: one recap is pending, replaced only on a change, and the other reminders are left alone", async () => {
  const { calls, phone } = fakePhone();
  try {
    resumeReminders();
    await setRemindersOn(true);
    await syncReminders([sample(1, "2026-12-11T02:00:00Z")], NOW);
    await setLiveReminder("A", 20);
    await syncLiveReminders(SHOPS, NOW);
    const others = phone.pending.length;
    calls.splice(0);
    await syncRecap(write("Một."), NOW); // off by default
    assert.equal(phone.pending.length, others);
    assert.equal(await setRecapOn(true), "on");
    await syncRecap(write("Một."), NOW);
    await syncRecap(write("Một."), NOW);
    await syncRecap(null, NOW); // data not at hand: the plan stays
    await syncRecap(write("Hai."), NOW);
    assert.deepEqual(calls.splice(0), ["schedule 1", "cancel 1", "schedule 1"]);
    const mine = phone.pending.filter(({ id }) => isRecap(id));
    assert.deepEqual([mine.length, mine[0].body, mine[0].schedule.at, phone.pending.length], [1, "Hai. Đọc lúc 2026-12-13T13:00:00.000Z.", "2026-12-13T13:00:00.000Z", others + 1]);
    const first = mine[0];
    // The sample and LIVE plans do not take it for theirs.
    await syncReminders([], NOW);
    await syncLiveReminders([], NOW);
    assert.deepEqual(phone.pending.map(({ id }) => id), [first.id]);
    // Sunday 20:03, the inexact alarm not rung yet: next week's goes beside it, under the other id.
    await syncRecap(write("Ba."), new Date("2026-12-13T13:03:00Z"));
    assert.deepEqual(phone.pending.map((item) => item.schedule.at), ["2026-12-13T13:00:00.000Z", "2026-12-20T13:00:00.000Z"]);
    const second = phone.pending[1];
    assert.ok(isRecap(second.id) && second.id !== first.id);
    // Delivered, and the app not opened for two days: this week's stays in the tray while next Sunday's is written.
    phone.pending = [second];
    phone.shown = [{ ...first, tag: undefined }];
    await syncRecap(write("Bốn."), new Date("2026-12-15T01:00:00Z"));
    assert.deepEqual([phone.shown.map(({ id }) => id), phone.pending.map(({ id }) => id)], [[first.id], [second.id]]);
    // The week after takes the first id again.
    await syncRecap(write("Năm."), new Date("2026-12-20T13:03:00Z"));
    assert.deepEqual(phone.pending.map(({ id }) => id), [second.id, first.id]);
    // Signing out takes both.
    phone.shown = [{ ...second, tag: undefined }];
    await cancelReminders();
    assert.deepEqual([phone.pending, phone.shown], [[], []]);
  } finally {
    await cancelReminders();
    resumeReminders();
    delete globalThis.window;
  }
});

test("Android: sign-out, switching off and a permission taken back leave no recap", async () => {
  const { calls, phone } = fakePhone();
  try {
    resumeReminders();
    await setRecapOn(true);
    await syncRecap(write("Một."), NOW);
    phone.shown = [{ ...phone.pending[0], tag: undefined }];
    await cancelReminders();
    await syncRecap(write("Một."), NOW); // a page still open after sign-out
    assert.deepEqual([phone.pending, phone.shown], [[], []]);
    resumeReminders();
    await syncRecap(write("Một."), NOW);
    assert.equal(await setRecapOn(false), "off");
    await syncRecap(null, NOW);
    assert.deepEqual(phone.pending, []);
    await setRecapOn(true);
    phone.allowed = "denied";
    calls.splice(0);
    await syncRecap(write("Một."), NOW);
    assert.deepEqual(calls, []);
    assert.equal(await setRecapOn(true), "denied");
    let opened = "";
    const stop = onReminderTap((path) => { opened = path; });
    for (const id of [RECAP_ID, RECAP_ID + 1]) {
      opened = "";
      phone.tapped({ notification: { id } });
      assert.equal(opened, "/race/#tong-ket");
    }
    phone.tapped({ notification: { id: 20_000 } });
    assert.equal(opened, "/samples");
    stop();
  } finally {
    delete globalThis.window;
  }
});

test("Android: a recap switch the phone lost comes back while its notification is still held", async () => {
  const { phone } = fakePhone();
  try {
    phone.pending = [{ id: RECAP_ID, title: "t", body: "b", schedule: {} }];
    const lost = await import("./reminders.ts?recaplost");
    await lost.syncRecap(null, NOW);
    assert.deepEqual([lost.recapOn(), phone.pending.length, recapOn()], [true, 1, true]);
  } finally {
    delete globalThis.window;
  }
});

const AMOUNTS = write("Hoa hồng tăng 5.000\u00a0₫.");
const carried = (phone) => [...phone.pending, ...phone.shown].filter(({ body }) => /\d\s*₫/.test(body));

test("Android: hiding the amounts takes a planned or shown recap with one off at once, whatever happens next", async () => {
  const { phone } = fakePhone();
  const late = new Date("2026-12-13T13:03:00Z");
  try {
    resumeReminders();
    await setRecapOn(true);
    // Sunday 20:03, before the inexact alarm rang.
    await syncRecap(AMOUNTS, NOW);
    setAmountsHidden(true);
    await syncRecap(write("Hoa hồng tăng ••• ₫."), late);
    assert.deepEqual(carried(phone), []);
    // Permission taken back: the old plan must not come back with the permission.
    setAmountsHidden(false);
    await syncRecap(AMOUNTS, NOW);
    phone.allowed = "denied";
    setAmountsHidden(true);
    await syncRecap(write("Hoa hồng tăng ••• ₫."), NOW);
    assert.deepEqual(carried(phone), []);
    phone.allowed = "granted";
    // The report cannot be loaded (here: the cloud module does not resolve under node).
    setAmountsHidden(false);
    await syncRecap(AMOUNTS, NOW);
    phone.shown = [{ ...phone.pending[0], tag: undefined }];
    setAmountsHidden(true);
    await assert.rejects(refreshRecap([], NOW));
    assert.deepEqual(carried(phone), []);
  } finally {
    setAmountsHidden(false);
    await cancelReminders();
    resumeReminders();
    delete globalThis.window;
  }
});

test("Android: a shown recap with no amount stays when the amounts are hidden", async () => {
  const { phone } = fakePhone();
  try {
    resumeReminders();
    await setRecapOn(true);
    await syncRecap(write("Chuỗi 5 ngày."), NOW);
    phone.shown = [{ ...phone.pending[0], tag: undefined }];
    phone.pending = [];
    setAmountsHidden(true);
    await syncRecap(null, NOW);
    await syncRecap(write("Chuỗi 5 ngày."), new Date("2026-12-14T01:00:00Z"));
    assert.equal(phone.shown.length, 1);
  } finally {
    setAmountsHidden(false);
    await cancelReminders();
    resumeReminders();
    delete globalThis.window;
  }
});

test("Android: hiding the amounts takes the planned recap off while the samples never loaded", async () => {
  const { phone } = fakePhone();
  try {
    resumeReminders();
    await setRecapOn(true);
    await syncRecap(AMOUNTS, NOW);
    setAmountsHidden(true);
    await refreshRecap(null, NOW);
    assert.deepEqual(carried(phone), []);
  } finally {
    setAmountsHidden(false);
    await cancelReminders();
    resumeReminders();
    delete globalThis.window;
  }
});

test("Android: a report that loads past Sunday 20:00 plans next week, so this one cannot ring twice", async () => {
  const { phone } = fakePhone();
  const before = new Date("2026-12-13T12:59:59Z");
  const settings = { accounts: { A: { displayName: "A", displayOrder: 0, active: true } } };
  const sold = row("A|O-1|S-1", 0, { order_date: "2026-12-08 12:00:00", status: "settled", estimated_commission: 1000 });
  const model = buildReportModel({ batches: [{ id: "b", order: 1, rows: [sold] }] }, [{ id: "b", account: "A", filename: "x.xlsx", order: before.getTime(), date_order: "dmy" }], settings);
  try {
    resumeReminders();
    await setRecapOn(true);
    mock.timers.enable({ apis: ["Date"], now: before });
    await refreshRecap([], new Date(), async () => {
      mock.timers.setTime(Date.parse("2026-12-13T13:00:30Z"));
      return model;
    });
    assert.deepEqual(phone.pending.map((item) => item.schedule.at), ["2026-12-20T13:00:00.000Z"]);
  } finally {
    mock.timers.reset();
    await cancelReminders();
    resumeReminders();
    delete globalThis.window;
  }
});
