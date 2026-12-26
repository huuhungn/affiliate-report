// Phone notifications about sample deadlines, planned and scheduled on the device with no server. Runs under `node --test`.
import { androidNotifications } from "./android-native.ts";
import { byPriority, countdownText, latePostText, RED_DAYS, stillPostable, type SampleTask } from "./samples.ts";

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
/** Reminders carry no tag. The LIVE countdown (LiveTimer.java) tags its notifications, and this cleanup leaves them alone. */
const LIVE_TIMER_TAG = "live-timer";

/** "1" on, "0" off, null never set or lost. */
function storedSwitch() {
  try {
    return window.localStorage.getItem(SWITCH_KEY);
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
    if (!applied && !signedOut && storedSwitch() === null && (await plugin.getPending()).notifications.length) {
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
    const pending = (await plugin.getPending()).notifications.filter(({ id }) => id !== today?.id || digests[0]?.id === id);
    if (pending.length) await plugin.cancel({ notifications: pending.map(({ id }) => ({ id })) });
    // Switched off or signed out, `today` is undefined: they name products, so none stay.
    const shown = (await plugin.getDeliveredNotifications()).notifications;
    const outdated = shown.filter(({ id, tag, title, body }) => tag !== LIVE_TIMER_TAG && (id !== today?.id || title !== today.title || body !== today.body));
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

/** Sign-out: nothing stays scheduled or on screen. Never blocks the sign-out. */
export function cancelReminders() {
  signedOut = true;
  return syncReminders([], new Date()).catch(() => undefined);
}

export function resumeReminders() {
  signedOut = false;
}

/** A tap on a notification, the one that started the app included (Capacitor keeps it for the first listener). */
export function onReminderTap(open: () => void) {
  const handle = androidNotifications()?.addListener("localNotificationActionPerformed", open);
  return () => void handle?.remove();
}
