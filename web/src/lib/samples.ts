// Zero-dependency: runs under `node --test` (AGENTS.md, format.ts). The API stores deadlines; this file turns them
// into colors, countdowns, priorities and day groups against the device clock, so the page stays current without
// refetching.

import { searchMatcher } from "./text-search.ts";

export type SampleStatus = "todo" | "posted";
export type SampleUrgency = "overdue" | "urgent" | "soon" | "later" | "done";

export type SampleTask = {
  id: number;
  account: string;
  product_name: string;
  deadline_at: string;
  status: SampleStatus;
  extended: boolean;
  video_url: string | null;
  note: string | null;
  posted_at: string | null;
};

/** Red from 3 calendar days left (today counts as 0), amber from 5. */
export const RED_DAYS = 3;
export const AMBER_DAYS = 5;
/** TikTok Shop's usual single extension of a sample deadline. */
export const EXTENSION_DAYS = 7;
/** TikTok wants the content within this many days of the delivery (Free Sample guide). */
export const SAMPLE_DAYS = 14;
/** A sample video counts once it stays up this many days after it was posted. */
export const KEEP_LIVE_DAYS = 3;
/** A LIVE counts at once when the product was in its bag for this long and pinned at least once (Manage Samples guide). */
export const LIVE_MIN_MINUTES = 10;
/**
 * The link of a sample returned, or meant to be returned, on LIVE. A stored sample has no field for the way it is
 * returned and firestore.rules takes no new one; this link says it on every device, in backups and to older versions.
 */
export const LIVE_URL = "https://www.tiktok.com/live";
/** TikTok still counts a sample whose video goes up within this many days after the deadline (Free Sample guide). */
export const LATE_POST_DAYS = 28;
/** TikTok may stop an account from requesting samples once it has this many with none fulfilled. */
export const RESTRICT_MIN_SAMPLES = 5;

/**
 * When a video or a LIVE can have returned this sample: from its delivery, by TikTok's usual days, to the end of late
 * posting. A sample of the same product returned without a full link took a video too: which one is unknown, so all up
 * to the minute it was posted are left to it (`video_after_ms`). A LIVE can return several products, but not the next
 * sample of the same one: `live_after_ms` leaves it to the sample already returned with it.
 */
export function returnWindow(task: SampleTask, all: readonly SampleTask[]) {
  const deadline = Date.parse(task.deadline_at);
  const returned = samplesNamed(all, task.product_name, [task.account]).filter((other) => other.status === "posted" && other.posted_at);
  const after = (others: SampleTask[]) => Math.max(0, ...others.map((other) => Date.parse(other.posted_at!) + 60_000));
  return {
    from_ms: deadline - (SAMPLE_DAYS + (task.extended ? EXTENSION_DAYS : 0)) * DAY_MS,
    to_ms: deadline + LATE_POST_DAYS * DAY_MS,
    video_after_ms: after(returned.filter((other) => !viaLive(other) && !videoContentId(other.video_url))),
    live_after_ms: after(returned.filter(viaLive)),
  };
}

export type SampleStage = "open" | "keeping" | "met";
export const STAGE_LABELS: Record<SampleStage, string> = { open: "Chưa trả", keeping: "Đang giữ video", met: "Đã đáp ứng tiêu chí" };
export const URGENCY_LABELS: Record<SampleUrgency, string> = {
  overdue: "Quá hạn",
  urgent: `Còn ≤ ${RED_DAYS} ngày`,
  soon: `Còn ${RED_DAYS + 1}–${AMBER_DAYS} ngày`,
  later: `Còn > ${AMBER_DAYS} ngày`,
  done: "Đã trả",
};

const DAY_MS = 86_400_000;
export const WEEKDAYS = ["Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];

const pad = (value: number) => String(value).padStart(2, "0");

/** Local calendar day as a whole number, so differences ignore the hour and daylight-saving shifts. */
function dayNumber(date: Date) {
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
}

export function calendarDaysLeft(deadline: Date, now: Date) {
  return dayNumber(deadline) - dayNumber(now);
}

/** The color band a deadline falls in, by calendar days from today; used for samples and for calendar days alike. */
export function deadlineUrgency(deadline: Date, now: Date): Exclude<SampleUrgency, "done"> {
  if (deadline.getTime() <= now.getTime()) return "overdue";
  const days = calendarDaysLeft(deadline, now);
  if (days <= RED_DAYS) return "urgent";
  if (days <= AMBER_DAYS) return "soon";
  return "later";
}

export function sampleUrgency(task: Pick<SampleTask, "status" | "deadline_at">, now: Date): SampleUrgency {
  return task.status === "posted" ? "done" : deadlineUrgency(new Date(task.deadline_at), now);
}

/** "5 giờ 12 phút", "2 ngày 3 giờ": a span without the "Còn"/"Quá hạn" prefix. */
export function spanText(ms: number) {
  const minutes = Math.floor(Math.abs(ms) / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days} ngày ${hours} giờ`;
  if (hours > 0) return `${hours} giờ ${minutes % 60} phút`;
  return minutes > 0 ? `${minutes} phút` : "dưới 1 phút";
}

/** "Còn 2 ngày 5 giờ", "Còn 3 giờ 12 phút", "Quá hạn 40 phút". */
export function countdownText(deadline: Date, now: Date) {
  const diff = deadline.getTime() - now.getTime();
  return diff > 0 ? `Còn ${spanText(diff)}` : `Quá hạn ${spanText(diff)}`;
}

export function dayKey(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function parseDayKey(value: string) {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!day) return null;
  const date = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
  return date.getDate() === Number(day[3]) ? date : null;
}

export function shortDate(date: Date) {
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}`;
}

export function longDate(date: Date) {
  return `${WEEKDAYS[date.getDay()]}, ${shortDate(date)}/${date.getFullYear()}`;
}

export function timeOfDay(date: Date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function dayHeading(date: Date, now: Date) {
  const days = calendarDaysLeft(date, now);
  const name = days === 0 ? "Hôm nay" : days === 1 ? "Ngày mai" : WEEKDAYS[date.getDay()];
  return `${name} · ${shortDate(date)}`;
}

/** Nearest deadline first; ties keep the order they were added in. */
export function byPriority(a: SampleTask, b: SampleTask) {
  return Date.parse(a.deadline_at) - Date.parse(b.deadline_at) || a.id - b.id;
}

export type SampleGroup = { key: string; heading: string; urgency: SampleUrgency; items: SampleTask[] };

/** Open samples by deadline: everything overdue in one group first, then one group per local day. */
export function groupOpenSamples(tasks: readonly SampleTask[], now: Date): SampleGroup[] {
  const open = tasks.filter((task) => task.status !== "posted").sort(byPriority);
  const groups: SampleGroup[] = [];
  for (const task of open) {
    const deadline = new Date(task.deadline_at);
    const urgency = sampleUrgency(task, now);
    const key = urgency === "overdue" ? "overdue" : dayKey(deadline);
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      group = { key, heading: urgency === "overdue" ? "Quá hạn" : dayHeading(deadline, now), urgency, items: [] };
      groups.push(group);
    }
    group.items.push(task);
  }
  return groups;
}

export function urgencyCounts(tasks: readonly SampleTask[], now: Date) {
  const counts: Record<SampleUrgency, number> = { overdue: 0, urgent: 0, soon: 0, later: 0, done: 0 };
  for (const task of tasks) counts[sampleUrgency(task, now)] += 1;
  return counts;
}

/**
 * Fewest videos a day that still meets every open deadline, finishing in deadline order: for each deadline, the
 * videos due by then over the days left including today. Overdue ones count as due today; one LIVE returns many
 * samples, so those waiting for a LIVE need no video.
 */
export function requiredDailyPace(tasks: readonly SampleTask[], now: Date) {
  const days = tasks
    .filter((task) => task.status !== "posted" && !viaLive(task))
    .map((task) => Math.max(0, calendarDaysLeft(new Date(task.deadline_at), now)))
    .sort((a, b) => a - b);
  let pace = 0;
  days.forEach((left, index) => { pace = Math.max(pace, (index + 1) / (left + 1)); });
  return Math.ceil(pace);
}

/** Open, and either not yet due or still inside TikTok's 28-day late-posting window: worth a reminder. */
export function stillPostable(task: Pick<SampleTask, "status" | "deadline_at">, now: Date) {
  return task.status !== "posted" && Date.parse(task.deadline_at) + LATE_POST_DAYS * DAY_MS > now.getTime();
}

/** "Còn 25 ngày 3 giờ để trả bù" for an overdue sample, until TikTok's late-posting window closes. */
export function latePostText(deadline: Date, now: Date) {
  const left = deadline.getTime() + LATE_POST_DAYS * DAY_MS - now.getTime();
  return left > 0 ? `Còn ${spanText(left)} để trả bù` : "Hết hạn trả bù";
}

/** Positive when the video went up after the deadline. */
export function lateByMs(task: Pick<SampleTask, "deadline_at" | "posted_at">) {
  return task.posted_at ? Date.parse(task.posted_at) - Date.parse(task.deadline_at) : 0;
}

/** Posted samples and how many went up by their deadline. */
export function onTimeStats(tasks: readonly SampleTask[]) {
  const posted = tasks.filter((task) => task.status === "posted" && task.posted_at);
  const onTime = posted.filter((task) => lateByMs(task) <= 0).length;
  return { posted: posted.length, onTime };
}

export function keepLiveUntil(postedAt: string) {
  return new Date(Date.parse(postedAt) + KEEP_LIVE_DAYS * DAY_MS);
}

export type KeepState = { keeping: boolean; progress: number; day: number; until: Date; leftMs: number };

/** Where a posted video is in the 3 days it must stay up: progress 0..1, and day 1..3 while that runs. */
export function keepState(postedAt: string, now: Date): KeepState {
  const start = Date.parse(postedAt);
  const until = keepLiveUntil(postedAt);
  const elapsed = Math.max(0, now.getTime() - start);
  const progress = Math.min(1, elapsed / (KEEP_LIVE_DAYS * DAY_MS));
  return {
    keeping: progress < 1,
    progress,
    day: Math.min(KEEP_LIVE_DAYS, Math.floor(elapsed / DAY_MS) + 1),
    until,
    leftMs: Math.max(0, until.getTime() - now.getTime()),
  };
}

/** Returned on LIVE, or still open and meant for one. */
export function viaLive(task: Pick<SampleTask, "video_url">) {
  return /^https?:\/\/(?:[\w-]+\.)*tiktok\.com\/(?:@[^/?#]+\/)?live(?:[/?#]|$)/i.test(task.video_url ?? "");
}

/** TikTok's "criteria met" comes at once after a LIVE, and for a video only after its 3 days up. */
export function sampleStage(task: Pick<SampleTask, "status" | "posted_at" | "video_url">, now: Date): SampleStage {
  if (task.status !== "posted") return "open";
  return task.posted_at && !viaLive(task) && keepState(task.posted_at, now).keeping ? "keeping" : "met";
}

export type AccountPriority = {
  account: string;
  overdue: number;
  urgent: number;
  soon: number;
  later: number;
  open: number;
  posted: number;
  /** Enough samples, none posted and one already late: TikTok may block new sample requests. */
  atRisk: boolean;
  next: SampleTask | null;
};

/**
 * Accounts with open samples, the one most at risk first: one TikTok may block from new samples, then overdue, then
 * red, then amber, then nearest deadline.
 */
export function accountPriorities(tasks: readonly SampleTask[], now: Date): AccountPriority[] {
  const byAccount = new Map<string, AccountPriority>();
  const posted = new Map<string, number>();
  for (const task of tasks) {
    const urgency = sampleUrgency(task, now);
    if (urgency === "done") {
      posted.set(task.account, (posted.get(task.account) ?? 0) + 1);
      continue;
    }
    let entry = byAccount.get(task.account);
    if (!entry) {
      entry = { account: task.account, overdue: 0, urgent: 0, soon: 0, later: 0, open: 0, posted: 0, atRisk: false, next: null };
      byAccount.set(task.account, entry);
    }
    entry[urgency] += 1;
    entry.open += 1;
    if (!entry.next || byPriority(task, entry.next) < 0) entry.next = task;
  }
  for (const entry of byAccount.values()) {
    entry.posted = posted.get(entry.account) ?? 0;
    entry.atRisk = entry.posted === 0 && entry.overdue > 0 && entry.open >= RESTRICT_MIN_SAMPLES;
  }
  return [...byAccount.values()].sort((a, b) => Number(b.atRisk) - Number(a.atRisk) || b.overdue - a.overdue
    || b.urgent - a.urgent || b.soon - a.soon
    || (a.next && b.next ? byPriority(a.next, b.next) : 0) || a.account.localeCompare(b.account));
}

/** Open samples due on each local day ("2026-12-31" → 3), so the date picker shows how busy a day already is. */
export function openCountByDay(tasks: readonly SampleTask[], exceptId?: number) {
  const counts = new Map<string, number>();
  for (const task of tasks) {
    if (task.status === "posted" || task.id === exceptId) continue;
    const key = dayKey(new Date(task.deadline_at));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Six Monday-first weeks covering the month, as local dates. */
export function monthGrid(year: number, month: number) {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, index) => new Date(year, month, 1 - lead + index));
}

/** Values for the date and time fields in the device's zone. */
export function localInputs(date: Date) {
  return { date: dayKey(date), time: timeOfDay(date) };
}

/** Builds the ISO time the API expects from the two fields, read in the device's zone; null when incomplete. */
export function deadlineFromInputs(dateValue: string, timeValue: string) {
  const day = parseDayKey(dateValue);
  const time = /^(\d{2}):(\d{2})$/.exec(timeValue);
  if (!day || !time || Number(time[1]) > 23 || Number(time[2]) > 59) return null;
  day.setHours(Number(time[1]), Number(time[2]));
  return day.toISOString();
}

/** Splits pasted text into product names: one per line, blank lines dropped. */
export function productNamesFromText(text: string) {
  return text.split(/\r?\n/).map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
}

export const productNameKey = (name: string) => name.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

/** The pasted text without the lines naming the product of `key`; every other line stays as typed. */
export const textWithoutName = (text: string, key: string) => text.split("\n").filter((line) => productNameKey(line) !== key).join("\n");

/** The samples page's search box, over the product name and the note. */
export function matchesSearch(task: Pick<SampleTask, "product_name" | "note">, query: string) {
  return searchMatcher(query)(`${task.product_name} ${task.note ?? ""}`);
}

/** Samples of a product, by its whole name: samples are typed by hand and carry no product id, and a near match may be another product. */
export function samplesNamed(tasks: readonly SampleTask[], productName: string, accounts: readonly string[]) {
  const key = productNameKey(productName);
  return tasks.filter((task) => productNameKey(task.product_name) === key && (!accounts.length || accounts.includes(task.account))).sort(byPriority);
}

/** A link that opens a video by the content id of the order export, without knowing its channel; "" for any other text. */
export function tiktokVideoUrl(contentId: string): string {
  return /^\d+$/.test(contentId) ? `https://www.tiktok.com/@_/video/${contentId}` : "";
}

/** The content id in a full TikTok link, as the order export names it; null for a short link, which does not carry it. */
export function videoContentId(url: string | null): string | null {
  return url?.match(/^https?:\/\/(?:[\w-]+\.)*tiktok\.com\/[^?#]*\/(?:video|photo)\/(\d+)/i)?.[1] ?? null;
}
