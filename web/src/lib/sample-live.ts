// A LIVE running now, kept on this device: which samples are in its shopping bag, since when, and which were pinned.
// Zero-dependency: runs under `node --test`.
import { androidLiveTimer, androidNotifications } from "./android-native.ts";
import { LIVE_MIN_MINUTES } from "./samples.ts";

const NEEDED_MS = LIVE_MIN_MINUTES * 60_000;
export const LIVE_SESSION_KEY = "affiliate-report.sample-live";

/** `pinned_at`: when the pin was ticked here; null = not pinned yet. */
export type LiveItem = { added_at: number; pinned_at: number | null };
/** Samples by their sync key: the numeric ids only hold until the page reloads. */
export type LiveSession = { account: string; started_at: number; items: Record<string, LiveItem> };

/** Every sample goes into the bag as the LIVE starts; one added later gets its own time. */
export function startSession(account: string, keys: readonly string[], now = Date.now()): LiveSession {
  return { account, started_at: now, items: Object.fromEntries(keys.map((key) => [key, { added_at: now, pinned_at: null }])) };
}

/**
 * A deleted sample that is put back is a new record with a new sync key: it takes over the old one's place in the bag.
 * Null when the old key is not in this session.
 */
export function moveItem(session: LiveSession, from: string | undefined, to: string | undefined): LiveSession | null {
  const { [from ?? ""]: item, ...items } = session.items;
  return item && to ? { ...session, items: { ...items, [to]: item } } : null;
}

/**
 * When the sample met TikTok's criteria, for a LIVE seen until `end`; null while the time or the pin is missing. A
 * product can only be pinned during the LIVE, so a pin ticked after it counts from its end.
 */
export function metAt(item: LiveItem, end: number): number | null {
  const full = item.added_at + NEEDED_MS;
  return item.pinned_at !== null && full <= end ? Math.max(full, Math.min(item.pinned_at, end)) : null;
}

/** A pin taken off: what its time was, and when it was taken off. */
export type Unpinned = { pinned_at: number; off_at: number };

/** Ticks or unticks the pin. One unticked by mistake and put back within a minute keeps its time, which a return is saved with. */
export function togglePin(item: LiveItem, last: Unpinned | undefined, now = Date.now()): { item: LiveItem; unpinned?: Unpinned } {
  if (item.pinned_at !== null) return { item: { ...item, pinned_at: null }, unpinned: { pinned_at: item.pinned_at, off_at: now } };
  return { item: { ...item, pinned_at: last && now - last.off_at < 60_000 ? last.pinned_at : now } };
}

/** 0..1 of the minutes in the bag, and what is left of them. */
export function bagTime(item: LiveItem, now: number) {
  const elapsed = Math.max(0, now - item.added_at);
  return { progress: Math.min(1, elapsed / NEEDED_MS), leftMs: Math.max(0, NEEDED_MS - elapsed) };
}

/** "9:05", "1:02:03" */
export function clockText(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const parts = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60];
  const [first, ...rest] = parts[0] ? parts : parts.slice(1);
  return [first, ...rest.map((part) => String(part).padStart(2, "0"))].join(":");
}

const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Whatever is stored may be from another version or cut short: anything not a whole session is no session. */
export function parseSession(raw: string | null): LiveSession | null {
  try {
    const { account, started_at, items } = JSON.parse(raw ?? "null") as LiveSession;
    const whole = typeof account === "string" && isTime(started_at)
      && Object.values(items).every((item) => isTime(item.added_at) && (item.pinned_at === null || isTime(item.pinned_at)));
    return whole ? { account, started_at, items } : null;
  } catch {
    return null;
  }
}

export function storedSession(): LiveSession | null {
  try {
    return parseSession(window.localStorage.getItem(LIVE_SESSION_KEY));
  } catch {
    return null;
  }
}

/** Without storage the session still runs, until the page is left. */
export function storeSession(session: LiveSession | null) {
  try {
    if (session) window.localStorage.setItem(LIVE_SESSION_KEY, JSON.stringify(session));
    else window.localStorage.removeItem(LIVE_SESSION_KEY);
  } catch { /* private mode or a full disk */ }
  syncLiveTimer(session);
}

/**
 * What the Android app's countdown notification counts to: the moment the sample added last has had its minutes, so that
 * every one in the bag has. No names, it shows on the lock screen. "" ends it.
 */
export function liveTimerPayload(session: LiveSession | null, open: ReadonlySet<string> | null = openKeys) {
  // A sample returned or deleted on its own stays in the session, so that undoing it puts it back in the bag.
  const items = Object.entries(session?.items ?? {}).filter(([key]) => open?.has(key) ?? true).map(([, item]) => item);
  if (!items.length) return "";
  return JSON.stringify({
    at: Math.max(...items.map((item) => item.added_at)) + NEEDED_MS,
    minutes: LIVE_MIN_MINUTES,
    samples: items.length,
    unpinned: items.filter((item) => item.pinned_at === null).length,
  });
}

/** The sync keys of the samples still to return; null until the list is loaded. */
let openKeys: ReadonlySet<string> | null = null;
/** What the app was last told, so that a countdown the seller swiped away does not come back with the next page. */
let sentTimer: string | null = null;

export function setOpenSampleKeys(keys: ReadonlySet<string>) {
  openKeys = keys;
  syncLiveTimer(storedSession());
}

/** Keeps that notification in step. Outside the app, and in APKs without it, nothing happens. */
export function syncLiveTimer(session: LiveSession | null, again = false) {
  try {
    const payload = liveTimerPayload(session);
    if (payload === sentTimer && !again) return;
    androidLiveTimer()?.(payload);
    sentTimer = payload;
  } catch {
    // The app refused the call: the LIVE goes on.
  }
}

/** Asks for the notification permission as a LIVE starts, the one moment the question makes sense. */
export async function allowLiveTimer() {
  const plugin = androidLiveTimer() && androidNotifications();
  if (!plugin) return;
  try {
    // What was sent before the answer was dropped by Android, so it goes again.
    if ((await plugin.requestPermissions()).display === "granted") syncLiveTimer(storedSession(), true);
  } catch {
    // No notification; the LIVE goes on.
  }
}
