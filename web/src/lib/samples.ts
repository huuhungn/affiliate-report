// Zero-dependency: runs under `node --test` (AGENTS.md, format.ts). The API stores deadlines; this file turns them
// into colors, countdowns and day groups against the device clock, so the page stays current without refetching.

export type SampleStatus = "todo" | "filmed" | "posted";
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
/** A sample video counts once it stays up this many days. */
export const KEEP_LIVE_DAYS = 3;

export const STATUS_LABELS: Record<SampleStatus, string> = { todo: "Chưa quay", filmed: "Đã quay", posted: "Đã đăng" };
export const URGENCY_LABELS: Record<SampleUrgency, string> = {
  overdue: "Quá hạn",
  urgent: `Còn ≤ ${RED_DAYS} ngày`,
  soon: `Còn ${RED_DAYS + 1}–${AMBER_DAYS} ngày`,
  later: `Còn > ${AMBER_DAYS} ngày`,
  done: "Đã đăng",
};

const DAY_MS = 86_400_000;
const WEEKDAYS = ["Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];

const pad = (value: number) => String(value).padStart(2, "0");

/** Local calendar day as a whole number, so differences ignore the hour and daylight-saving shifts. */
function dayNumber(date: Date) {
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
}

export function calendarDaysLeft(deadline: Date, now: Date) {
  return dayNumber(deadline) - dayNumber(now);
}

export function sampleUrgency(task: Pick<SampleTask, "status" | "deadline_at">, now: Date): SampleUrgency {
  if (task.status === "posted") return "done";
  const deadline = new Date(task.deadline_at);
  if (deadline.getTime() <= now.getTime()) return "overdue";
  const days = calendarDaysLeft(deadline, now);
  if (days <= RED_DAYS) return "urgent";
  if (days <= AMBER_DAYS) return "soon";
  return "later";
}

/** "Còn 2 ngày 5 giờ", "Còn 3 giờ 12 phút", "Quá hạn 40 phút". */
export function countdownText(deadline: Date, now: Date) {
  const diff = deadline.getTime() - now.getTime();
  const minutes = Math.floor(Math.abs(diff) / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  const span = days > 0 ? `${days} ngày ${hours} giờ` : hours > 0 ? `${hours} giờ ${rest} phút` : minutes > 0 ? `${minutes} phút` : "dưới 1 phút";
  return diff > 0 ? `Còn ${span}` : `Quá hạn ${span}`;
}

export function dayKey(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function shortDate(date: Date) {
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}`;
}

export function timeOfDay(date: Date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function dayHeading(date: Date, now: Date) {
  const days = calendarDaysLeft(date, now);
  const name = days === 0 ? "Hôm nay" : days === 1 ? "Ngày mai" : WEEKDAYS[date.getDay()];
  return `${name} · ${shortDate(date)}`;
}

export type SampleGroup = { key: string; heading: string; urgency: SampleUrgency; items: SampleTask[] };

/** Open samples by deadline: everything overdue in one group first, then one group per local day. */
export function groupOpenSamples(tasks: readonly SampleTask[], now: Date): SampleGroup[] {
  const open = tasks
    .filter((task) => task.status !== "posted")
    .sort((a, b) => Date.parse(a.deadline_at) - Date.parse(b.deadline_at) || a.id - b.id);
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
 * videos due by then over the days left including today. Overdue ones count as due today.
 */
export function requiredDailyPace(tasks: readonly SampleTask[], now: Date) {
  const days = tasks
    .filter((task) => task.status !== "posted")
    .map((task) => Math.max(0, calendarDaysLeft(new Date(task.deadline_at), now)))
    .sort((a, b) => a - b);
  let pace = 0;
  days.forEach((left, index) => { pace = Math.max(pace, (index + 1) / (left + 1)); });
  return Math.ceil(pace);
}

/** Posted samples and how many were marked posted by their deadline. */
export function onTimeStats(tasks: readonly SampleTask[]) {
  const posted = tasks.filter((task) => task.status === "posted" && task.posted_at);
  const onTime = posted.filter((task) => Date.parse(task.posted_at as string) <= Date.parse(task.deadline_at)).length;
  return { posted: posted.length, onTime };
}

export function keepLiveUntil(postedAt: string) {
  return new Date(Date.parse(postedAt) + KEEP_LIVE_DAYS * DAY_MS);
}

/** Values for <input type="date"> and <input type="time"> in the device's zone. */
export function localInputs(date: Date) {
  return { date: dayKey(date), time: timeOfDay(date) };
}

/** Builds the ISO deadline the API expects from the two inputs, read in the device's zone; null when incomplete. */
export function deadlineFromInputs(dateValue: string, timeValue: string) {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue);
  const time = /^(\d{2}):(\d{2})$/.exec(timeValue);
  if (!day || !time) return null;
  const date = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]), Number(time[1]), Number(time[2]));
  return Number.isNaN(date.getTime()) || date.getDate() !== Number(day[3]) ? null : date.toISOString();
}

/** The date input value `days` days after `from` (deadline presets). */
export function datePlusDays(from: Date, days: number) {
  return dayKey(new Date(from.getFullYear(), from.getMonth(), from.getDate() + days));
}

/** Splits pasted text into product names: one per line, blank lines dropped. */
export function productNamesFromText(text: string) {
  return text.split(/\r?\n/).map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
}
