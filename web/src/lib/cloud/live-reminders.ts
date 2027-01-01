// The daily LIVE reminders, kept in `meta/settings` as `prefs.live_reminders.<account>` = the hour (0-23), or null once it
// is switched off: a phone that set one before they were kept here must see that it was removed, not that it is new.
// Plain data, so it runs under `node --test`.
import { liveReminderPath, type Path } from "./field-paths.ts";
import type { SettingsDoc } from "./settings-model.ts";

/** `account` "" is all accounts; `hour` null is a reminder switched off. */
export interface CloudLiveReminder {
  account: string;
  hour: number | null;
}

/** Firestore takes no empty field name. No account can have this code (normalizeCode); the targets use it the same way. */
const ALL = "ALL";

const isHour = (hour: unknown): hour is number => Number.isInteger(hour) && (hour as number) >= 0 && (hour as number) < 24;

/** In the order of the account codes, whatever device asks; an entry that is no hour is dropped. */
export function storedLiveReminders(settings: SettingsDoc): CloudLiveReminder[] {
  const map = settings.prefs?.live_reminders;
  if (!map || typeof map !== "object" || Array.isArray(map)) return [];
  return Object.entries(map as Record<string, unknown>)
    .flatMap(([key, hour]) => (hour === null || isHour(hour) ? [{ account: key === ALL ? "" : key, hour }] : []))
    .sort((a, b) => (a.account < b.account ? -1 : 1));
}

/**
 * The reminders of a phone's own list that `settings` says nothing about, as writes. None for an account that is gone,
 * nor for a user without accounts: after the data was erased, an open phone must not start it again.
 */
export function missingLiveReminders(settings: SettingsDoc, own: readonly { account: string; hour: number }[]) {
  const accounts = settings.accounts ?? {};
  if (!Object.keys(accounts).length) return [];
  const known = new Set(storedLiveReminders(settings).map(({ account }) => account));
  return own.filter(({ account }) => !known.has(account) && (!account || Object.hasOwn(accounts, account))).map(({ account, hour }) => liveReminderWrite(account, hour));
}

export function liveReminderWrite(account: string, hour: number | null): [Path, number | null] {
  if (hour !== null && !isHour(hour)) throw new RangeError("hour");
  return [liveReminderPath(account || ALL), hour];
}
