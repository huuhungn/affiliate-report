// Phone notifications about sample deadlines, LIVE hours and the week, planned and scheduled on the device with no server. Runs under `node --test`.
import { androidNotifications } from "./android-native.ts";
import type { AccountItem } from "./api.ts";
import { amountsHidden } from "./hide-amounts.ts";
import { hourRange } from "./order-hours.ts";
import { byPriority, countdownText, latePostText, RED_DAYS, stillPostable, type SampleTask } from "./samples.ts";
import type { Recap } from "./weekly-recap.ts";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Vietnam has no daylight saving, so the offset is a constant whatever zone the device is in. */
const VIETNAM_OFFSET_MS = 7 * HOUR_MS;
export const REMINDER_HOUR = 9;
export const REMINDER_DAYS = 14;

const vietnamDay = (ms: number) => Math.floor((ms + VIETNAM_OFFSET_MS) / DAY_MS);
const morning = (day: number) => new Date(day * DAY_MS + REMINDER_HOUR * HOUR_MS - VIETNAM_OFFSET_MS);

/** `id` is the Vietnam calendar day, so the same morning always replaces itself. */
export type Digest = { id: number; at: Date; title: string; body: string };

/**
 * At most one notification a morning for the coming 14: the samples that are late but can still be posted, or due
 * within 3 calendar days of that morning. The words are true at that morning, not now.
 */
export function planDigests(tasks: readonly SampleTask[], now: Date): Digest[] {
  const today = vietnamDay(now.getTime());
  const first = morning(today) > now ? today : today + 1;
  const open = tasks.filter((task) => task.status !== "posted").sort(byPriority);
  const digests: Digest[] = [];
  for (let day = first; day < first + REMINDER_DAYS; day += 1) {
    const at = morning(day);
    const due = open.filter((task) => stillPostable(task, at) && vietnamDay(Date.parse(task.deadline_at)) - day <= RED_DAYS);
    if (!due.length) continue;
    const deadline = new Date(due[0].deadline_at);
    const left = deadline > at ? countdownText(deadline, at) : `${countdownText(deadline, at)} · ${latePostText(deadline, at)}`;
    digests.push({ id: day, at, title: `${due.length} hàng mẫu cần trả`, body: `Làm trước: ${due[0].product_name} · ${left}` });
  }
  return digests;
}

// ---- Android -------------------------------------------------------------------------------------

/** Per device, not per account: it is this phone that rings. */
const SWITCH_KEY = "affiliate-report.sample-reminders";
const CHANNEL = "sample-deadlines";
/** Reminders carry no tag. The LIVE countdown (LiveTimer.java) tags its notifications, and the cleanup leaves them alone. */
const LIVE_TIMER_TAG = "live-timer";
/** The sample plan's ids are Vietnam day numbers; it must leave every other notification of the app alone. */
const isSample = (id: number) => id < 100_000;

/** "1" on, "0" off, null never set or lost. */
function storedSwitch(key = SWITCH_KEY) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return "0"; // blocked storage: nothing was lost
  }
}

export const remindersOn = () => storedSwitch() === "1";

/** Turning on asks Android for the permission first; "denied" leaves the switch off. */
export async function setRemindersOn(on: boolean): Promise<"on" | "off" | "denied"> {
  const plugin = androidNotifications();
  if (!on || !plugin) {
    window.localStorage.setItem(SWITCH_KEY, "0");
    return "off";
  }
  if ((await plugin.requestPermissions()).display !== "granted") return "denied";
  await plugin.createChannel({ id: CHANNEL, name: "Hạn trả hàng mẫu", importance: 3 });
  window.localStorage.setItem(SWITCH_KEY, "1");
  applied = null; // the permission may have been taken back since this plan was last sent
  return "on";
}

let queue: Promise<unknown> = Promise.resolve();
/** The plan Android holds as this page last left it; null when unknown (just opened, or a call failed). */
let applied: string | null = null;
/** Set by sign-out, so a list still on screen cannot schedule again. */
let signedOut = false;

/** Between sign-out and the next session, for whatever else must not show the old account's data. */
export const isSignedOut = () => signedOut;

/** Cancels what this app scheduled and schedules the current plan; calls run one after another, the last one wins. */
export function syncReminders(tasks: readonly SampleTask[], now: Date): Promise<void> {
  const plugin = androidNotifications();
  if (!plugin) return Promise.resolve();
  const run = queue.catch(() => undefined).then(async () => {
    // A phone that lost power can lose what the WebView stored after that. Reminders Android still holds were never
    // switched off, so the switch comes back instead of the reminders going without a word.
    if (!applied && !signedOut && storedSwitch() === null && (await plugin.getPending()).notifications.some(({ id }) => isSample(id))) {
      window.localStorage.setItem(SWITCH_KEY, "1");
    }
    const on = !signedOut && remindersOn();
    const digests = on ? planDigests(tasks, now) : [];
    const plan = JSON.stringify([on, digests]);
    if (plan === applied) return;
    applied = null;
    // schedule() asks for a permission taken back in Android's settings; this runs every minute, so it must not ask.
    if (on && (await plugin.checkPermissions()).display !== "granted") return;
    // This morning's own: Android may deliver it some minutes after nine, and it can stay on screen while it is true.
    const day = vietnamDay(now.getTime());
    const today = on ? planDigests(tasks, new Date(morning(day).getTime() - 1)).find(({ id }) => id === day) : undefined;
    const pending = (await plugin.getPending()).notifications.filter(({ id }) => isSample(id) && (id !== today?.id || digests[0]?.id === id));
    if (pending.length) await plugin.cancel({ notifications: pending.map(({ id }) => ({ id })) });
    // Signed out, none stay: they name products and accounts. A running LIVE's countdown is the app's own to clear.
    const shown = (await plugin.getDeliveredNotifications()).notifications.filter(({ tag }) => tag !== LIVE_TIMER_TAG);
    const outdated = signedOut ? shown : shown.filter(({ id, title, body }) => isSample(id) && (id !== today?.id || title !== today.title || body !== today.body));
    if (outdated.length) await plugin.removeDeliveredNotifications({ notifications: outdated.map(({ id, tag }) => ({ id, tag })) });
    if (digests.length) {
      await plugin.schedule({
        notifications: digests.map(({ id, at, title, body }) => ({
          id,
          title,
          body,
          largeBody: body, // Android cuts `body` at one line, even in an expanded notification
          channelId: CHANNEL,
          smallIcon: "ic_stat_sample",
          // Inexact on purpose: a few minutes late is fine and needs no alarm permission.
          isExactNotification: false,
          schedule: { at: at.toISOString(), allowWhileIdle: true },
        })),
      });
    }
    applied = plan;
  });
  queue = run;
  return run;
}

// ---- LIVE reminders ------------------------------------------------------------------------------

/** One a day for each account the seller chose; `account` "" stands for all of them together. */
export type LiveReminder = { account: string; hour: number };

const LIVE_KEY = "affiliate-report.live-reminders";
const LIVE_CHANNEL = { id: "live-slots", name: "Nhắc giờ LIVE", importance: 3 } as const;
const LIVE_LEAD_MS = 15 * 60_000;
const LIVE_ID = 900_000_000;
const isLive = (id: number) => id >= LIVE_ID && id < LIVE_ID + 1_000;

/** Drops whatever is not a reminder: the list comes from storage or from what Android holds. */
const reminderList = (value: unknown): LiveReminder[] => (Array.isArray(value) ? value : []).filter((item): item is LiveReminder =>
  typeof item?.account === "string" && Number.isInteger(item.hour) && item.hour >= 0 && item.hour < 24);

/** null never set or lost. */
function storedLive(): LiveReminder[] | null {
  try {
    const raw = window.localStorage.getItem(LIVE_KEY);
    return raw === null ? null : reminderList(JSON.parse(raw));
  } catch {
    return []; // blocked or damaged storage
  }
}

const storeLive = (list: readonly LiveReminder[]) => window.localStorage.setItem(LIVE_KEY, JSON.stringify(list));

export const liveReminders = () => storedLive() ?? [];

/** `null` removes the account's reminder; an hour asks Android for the permission first, "denied" changes nothing. */
export async function setLiveReminder(account: string, hour: number | null): Promise<"on" | "off" | "denied"> {
  const plugin = androidNotifications();
  const list = liveReminders();
  if (hour === null || !plugin) {
    storeLive(list.filter((item) => item.account !== account));
    return "off";
  }
  if ((await plugin.requestPermissions()).display !== "granted") return "denied";
  const found = list.findIndex((item) => item.account === account);
  list[found < 0 ? list.length : found] = { account, hour };
  storeLive(list);
  liveApplied = null;
  return "on";
}

/** Where the reminders are kept for all of the user's phones; `hour` null is one that was switched off. */
type LiveCloud = {
  load: () => Promise<readonly { account: string; hour: number | null }[]>;
  /** Keeps those the cloud knows nothing about; an entry that is there wins. */
  add: (own: readonly LiveReminder[]) => Promise<void>;
};

let uploading = false;

/**
 * Takes over what the cloud holds, and sends up the reminders this phone set before they were kept there. The phone's
 * list stays as the copy to plan from without a connection.
 */
export async function pullLiveReminders(cloud: LiveCloud): Promise<LiveReminder[]> {
  const known = await cloud.load();
  if (signedOut) return [];
  const own = liveReminders().filter(({ account }) => !known.some((item) => item.account === account));
  // With nothing up there the list is left alone: one the WebView lost can still come back from Android.
  if (known.length) storeLive([...known.flatMap(({ account, hour }) => (hour === null ? [] : [{ account, hour }])), ...own]);
  if (own.length && !uploading) {
    // Not waited for: a dead connection must not hold up the schedule. They stay here and go up later.
    uploading = true;
    void cloud.add(own).catch(() => console.warn("This phone's LIVE reminders were not sent to the cloud.")).finally(() => { uploading = false; });
  }
  return liveReminders();
}

/**
 * A repeating notification per reminder, 15 minutes before its hour in Vietnam. An account that is archived or gone has
 * none; a renamed one rings under its new name.
 */
export function planLiveReminders(list: readonly LiveReminder[], accounts: readonly Pick<AccountItem, "code" | "display_name" | "active">[], now: Date) {
  return list.flatMap((reminder, index) => {
    const { account, hour } = reminder;
    const item = accounts.find((one) => one.code === account && one.active);
    if (account && !item) return [];
    // With one account left the page always names it, so an "all accounts" reminder could no longer be switched off.
    if (!account && accounts.filter((one) => one.active).length < 2) return [];
    let at = vietnamDay(now.getTime()) * DAY_MS + hour * HOUR_MS - LIVE_LEAD_MS - VIETNAM_OFFSET_MS;
    if (at <= now.getTime()) at += DAY_MS;
    // Android reads `on` in the phone's own zone, so the Vietnam moment is put on the phone's clock.
    const clock = new Date(at);
    return [{
      id: LIVE_ID + index,
      title: item ? `Sắp đến giờ LIVE: ${item.display_name.trim() || account}` : "Sắp đến giờ LIVE",
      body: `Chuẩn bị LIVE cho khung ${hourRange(hour)}.`,
      on: { hour: clock.getHours(), minute: clock.getMinutes() },
      extra: { account, hour },
    }];
  });
}

/** The live plan Android holds as this page last left it; null when unknown. */
let liveApplied: string | null = null;

/** Brings Android's LIVE reminders in line with the stored list; shares the queue of the sample plan. */
export function syncLiveReminders(accounts: readonly Pick<AccountItem, "code" | "display_name" | "active">[], now: Date): Promise<void> {
  const plugin = androidNotifications();
  if (!plugin) return Promise.resolve();
  const run = queue.catch(() => undefined).then(async () => {
    const held = async () => (await plugin.getPending()).notifications.filter(({ id }) => isLive(id)).sort((a, b) => a.id - b.id);
    // As the sample switch: a list the WebView lost comes back from what Android still holds.
    if (!signedOut && liveApplied === null && storedLive() === null) {
      const lost = reminderList((await held()).map(({ extra }) => extra));
      if (lost.length) storeLive(lost);
    }
    const planned = signedOut ? [] : planLiveReminders(liveReminders(), accounts, now);
    const plan = JSON.stringify(planned);
    if (plan === liveApplied) return;
    const before = liveApplied === null ? null : new Set((JSON.parse(liveApplied) as typeof planned).map((item) => JSON.stringify(item)));
    liveApplied = null;
    // Shown ones go before the cancel: the plugin keeps a record of one that is still on screen.
    const shown = (await plugin.getDeliveredNotifications()).notifications.filter(({ id, title, body }) =>
      isLive(id) && !planned.some((item) => item.id === id && item.title === title && item.body === body));
    if (shown.length) await plugin.removeDeliveredNotifications({ notifications: shown.map(({ id, tag }) => ({ id, tag })) });
    const pending = await held();
    const gone = pending.filter(({ id }) => !planned.some((item) => item.id === id));
    if (gone.length) await plugin.cancel({ notifications: gone.map(({ id }) => ({ id })) });
    // An inexact alarm (Android 12) can arrive late: sending one again within an hour of its time would move it to tomorrow.
    const dueNow = (hour: number) => (now.getTime() + VIETNAM_OFFSET_MS + LIVE_LEAD_MS - hour * HOUR_MS) % DAY_MS < HOUR_MS;
    const known = (item: (typeof planned)[number]) => before?.has(JSON.stringify(item));
    // Held back for now: Android's record of one can outlive its alarm (a force stop), so it is sent again once the hour is over.
    const wait = planned.filter((item) => !known(item) && dueNow(item.extra.hour)
      && pending.some(({ id, title, body }) => id === item.id && title === item.title && body === item.body));
    const send = planned.filter((item) => !known(item) && !wait.includes(item));
    if (send.length) {
      if ((await plugin.checkPermissions()).display !== "granted") return;
      // On time where Android already allows it (below 12, and 13 on). On Android 12 asking for it would open its settings.
      const isExactNotification = (await plugin.checkExactNotificationSetting()).exact_alarm === "granted";
      // Android drops what names a channel it does not have, and a reminder set on another phone never made one here.
      await plugin.createChannel(LIVE_CHANNEL);
      await plugin.schedule({
        notifications: send.map(({ id, title, body, on, extra }) => ({
          id,
          title,
          body,
          largeBody: body,
          extra,
          channelId: LIVE_CHANNEL.id,
          smallIcon: "ic_stat_sample",
          isExactNotification,
          schedule: { on, allowWhileIdle: true },
        })),
      });
    }
    liveApplied = JSON.stringify(planned.filter((item) => !wait.includes(item)));
  });
  queue = run;
  return run;
}

// ---- weekly recap --------------------------------------------------------------------------------

const RECAP_KEY = "affiliate-report.weekly-recap";
const RECAP_CHANNEL = "weekly-recap";
/**
 * This and the next number, far above the sample plan's day numbers and below the LIVE ids. The weeks take them in turn,
 * so scheduling next Sunday's leaves this week's on screen, or waiting for a late alarm.
 */
export const RECAP_ID = 800_000_000;
const isRecap = (id: number) => id === RECAP_ID || id === RECAP_ID + 1;
const recapId = (at: Date) => RECAP_ID + (Math.floor(vietnamDay(at.getTime()) / 7) % 2);
export const RECAP_HOUR = 20;

/** The next Sunday 20:00 in Vietnam after `now`. */
export function nextRecapAt(now: Date): Date {
  // Day 0 of the epoch was a Thursday: (day + 4) % 7 is 0 on a Sunday.
  const today = vietnamDay(now.getTime());
  const at = (today + (7 - ((today + 4) % 7)) % 7) * DAY_MS + RECAP_HOUR * HOUR_MS - VIETNAM_OFFSET_MS;
  return new Date(at > now.getTime() ? at : at + 7 * DAY_MS);
}

export const recapOn = () => storedSwitch(RECAP_KEY) === "1";

/** Turning on asks Android for the permission first; "denied" leaves the switch off. */
export async function setRecapOn(on: boolean): Promise<"on" | "off" | "denied"> {
  const plugin = androidNotifications();
  if (!on || !plugin) {
    window.localStorage.setItem(RECAP_KEY, "0");
    return "off";
  }
  if ((await plugin.requestPermissions()).display !== "granted") return "denied";
  await plugin.createChannel({ id: RECAP_CHANNEL, name: "Tổng kết tuần", importance: 3 });
  window.localStorage.setItem(RECAP_KEY, "1");
  recapApplied = null;
  return "on";
}

/** The recap plan Android holds as this page last left it; null when unknown. */
let recapApplied: string | null = null;

/**
 * Keeps next Sunday's recap in step: `write` gives the words for when they will be read, null when the data is not at
 * hand, which leaves a switched-on plan as it is. Shares the queue of the other plans.
 */
export function syncRecap(write: ((at: Date) => Recap | null) | null, now: Date): Promise<void> {
  const plugin = androidNotifications();
  if (!plugin) return Promise.resolve();
  const run = queue.catch(() => undefined).then(async () => {
    const pending = (await plugin.getPending()).notifications.filter(({ id }) => isRecap(id));
    // As the sample switch: one the WebView lost comes back while Android still holds its notification.
    if (recapApplied === null && !signedOut && storedSwitch(RECAP_KEY) === null && pending.length) {
      window.localStorage.setItem(RECAP_KEY, "1");
    }
    const on = !signedOut && recapOn();
    const shown = (await plugin.getDeliveredNotifications()).notifications.filter(({ id }) => isRecap(id));
    // Before anything can return: a switched-off recap goes, and so does one that names an amount that is hidden now.
    const unwanted = ({ body }: { body?: string }) => !on || (amountsHidden() && /\d\s*₫/.test(body ?? ""));
    const stale = shown.filter(unwanted);
    const gone = pending.filter(unwanted);
    if (stale.length) await plugin.removeDeliveredNotifications({ notifications: stale.map(({ id, tag }) => ({ id, tag })) });
    if (gone.length) await plugin.cancel({ notifications: gone.map(({ id }) => ({ id })) });
    if (stale.length || gone.length) recapApplied = null;
    if (on && !write) return;
    const at = nextRecapAt(now);
    const recap = on ? write!(at) : null;
    const plan = JSON.stringify([on, amountsHidden(), recap && [at, recap]]);
    if (plan === recapApplied) return;
    recapApplied = null;
    // A permission taken back must not be asked for again from a plan that runs by itself.
    if (recap && (await plugin.checkPermissions()).display !== "granted") return;
    const id = recapId(at);
    if (pending.some((item) => item.id === id && !gone.includes(item))) await plugin.cancel({ notifications: [{ id }] });
    if (recap) {
      const body = `${recap.good} ${recap.next}`;
      await plugin.schedule({
        notifications: [{
          id,
          title: "Tổng kết tuần của bạn",
          body,
          largeBody: body,
          channelId: RECAP_CHANNEL,
          smallIcon: "ic_stat_sample",
          isExactNotification: false,
          schedule: { at: at.toISOString(), allowWhileIdle: true },
        }],
      });
    }
    recapApplied = plan;
  });
  queue = run;
  return run;
}

/** Sign-out: nothing stays scheduled or on screen, and this phone forgets the LIVE reminders (the cloud keeps them). Never blocks the sign-out. */
export function cancelReminders() {
  signedOut = true;
  liveApplied = null;
  recapApplied = null;
  try {
    // An empty list, not a removed one, so nothing Android still records brings them back.
    if (androidNotifications()) storeLive([]);
  } catch {
    // blocked storage: there is nothing stored to forget
  }
  const now = new Date();
  return Promise.allSettled([syncLiveReminders([], now), syncReminders([], now), syncRecap(null, now)]).then(() => undefined);
}

export function resumeReminders() {
  signedOut = false;
}

/** A tap on a notification, the one that started the app included (Capacitor keeps it for the first listener). */
export function onReminderTap(open: (path: string) => void) {
  const handle = androidNotifications()?.addListener("localNotificationActionPerformed", (event) => {
    open(isRecap(event?.notification?.id ?? 0) ? "/race/#tong-ket" : "/samples");
  });
  return () => void handle?.remove();
}
