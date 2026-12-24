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
    digests.push({ id: day, at, title: `${due.length} hàng mẫu cần lên video`, body: `Làm trước: ${due[0].product_name} · ${left}` });
  }
  return digests;
}

// ---- Android -------------------------------------------------------------------------------------

/** Per device, not per account: it is this phone that rings. */
const SWITCH_KEY = "affiliate-report.sample-reminders";
const CHANNEL = "sample-deadlines";

export function remindersOn() {
  try {
    return window.localStorage.getItem(SWITCH_KEY) === "1";
  } catch {
    return false;
  }
}

/** Turning on asks Android for the permission first; "denied" leaves the switch off. */
export async function setRemindersOn(on: boolean): Promise<"on" | "off" | "denied"> {
  const plugin = androidNotifications();
  if (!on || !plugin) {
    window.localStorage.removeItem(SWITCH_KEY);
    return "off";
  }
  if ((await plugin.requestPermissions()).display !== "granted") return "denied";
  await plugin.createChannel({ id: CHANNEL, name: "Hạn đăng video mẫu", importance: 3 });
  window.localStorage.setItem(SWITCH_KEY, "1");
  applied = null; // the permission may have been taken back since this plan was last sent
  return "on";
}

let queue: Promise<unknown> = Promise.resolve();
/** The plan Android holds as this page last left it; null when unknown (just opened, or a call failed). */
let applied: string | null = null;
/** Set by sign-out, so a list still on screen cannot schedule again. */
let signedOut = false;

/** Cancels what this app scheduled and schedules the current plan; calls run one after another, the last one wins. */
export function syncReminders(tasks: readonly SampleTask[], now: Date): Promise<void> {
  const plugin = androidNotifications();
  if (!plugin) return Promise.resolve();
  const run = queue.catch(() => undefined).then(async () => {
    const on = !signedOut && remindersOn();
    const digests = on ? planDigests(tasks, now) : [];
    const plan = JSON.stringify([on, digests]);
    if (plan === applied) return;
    applied = null;
    const { notifications } = await plugin.getPending();
    if (notifications.length) await plugin.cancel({ notifications: notifications.map(({ id }) => ({ id })) });
    if (!on) await plugin.removeAllDeliveredNotifications(); // they name products, so none stay after sign-out
    if (digests.length) {
      await plugin.schedule({
        notifications: digests.map(({ id, at, title, body }) => ({
          id,
          title,
          body,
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
