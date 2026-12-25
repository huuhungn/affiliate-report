// How long the videos keep earning and when the good ones were posted. Not part of the Python oracle.
import { bangkokToday, importCoverage } from "./analytics.ts";
import { addDays, compareText, dayNumber, filterLines, instant, median, weekday, type Line, type ReportModel } from "./report-model.ts";
import { bestSlot, type BestSlot, type PostedVideo } from "./posting-time.ts";
import { scope, type Request } from "./reports.ts";
import { videoKey } from "./sample-earnings.ts";
import { videoPostedAt } from "./video-date.ts";

const VN_OFFSET_MS = 7 * 3_600_000;
/** Whole days since the posting day at which each window starts: days 1-7, days 8-30, after day 30. */
const LIFE_WINDOWS = [0, 7, 30] as const;
const LIFE_DAYS = LIFE_WINDOWS[2];
/** The life of a video is measured over the same days for every video: an open end would only say how old the videos are. */
const LIFE_HORIZON = 60;
/** Fewer videos than this say more about one lucky video than about the hour it was posted. */
const MIN_VIDEOS = 3;

export type LifeShares = [number, number, number];

export interface VideoLifeRow {
  account: string;
  content_id: string;
  /** Vietnam time, "YYYY-MM-DDTHH:MM:SS"; null = the id does not tell. */
  posted_at: string | null;
  /** Whole days from the posting day to today. */
  age_days: number | null;
  /** Of the viewed range. */
  orders: number;
  actual_commission: number;
  /**
   * Of the video's whole imported commission, whatever the viewed range; null = not known (no posting day, `gap`, or
   * nothing earned). A window that no imported day reaches is null, not 0.
   */
  shares: (number | null)[] | null;
  /** Some of its first days were never imported, so the early windows are unknown, not zero. */
  gap: boolean;
}

export interface PostingSlot {
  videos: number;
  /** Median over its videos of the commission of their first 30 days; null = fewer than MIN_VIDEOS. */
  actual_commission: number | null;
}

export interface VideoLife {
  /** Videos that earned in the viewed range, most commission first. */
  top: VideoLifeRow[];
  period: { videos: number; /** Part of the commission that came after day 30, among videos with a known posting day. */ late_share: number | null };
  /** The first LIFE_HORIZON days of every video of the accounts that has them behind it and imported, whatever the viewed range and status. */
  life: { videos: number; shares: LifeShares | null; median_order_age_days: number | null };
  /** Videos kept out of `life`, each counted under one reason. */
  left_out: { young: number; gap: number; undated: number };
  /** Of the videos whose first 30 days are over and imported. Monday first. */
  weekdays: PostingSlot[];
  /** 0-6, 6-12, 12-18 and 18-24 o'clock. */
  dayparts: PostingSlot[];
  /** The part of the day (index of `dayparts`) that earned more beyond chance; null = the videos do not show one. */
  best_daypart: BestSlot | null;
}

export const isVideo = (line: Pick<Line, "content_id" | "content_type">) => line.content_id !== null && line.content_type?.toLowerCase() === "video";

// The export's label for a LIVE was never seen in a real file; a pre-LIVE label names a promotion video.
export const isLive = (line: Pick<Line, "content_id" | "content_type">) => {
  if (line.content_id === null) return false;
  const type = line.content_type?.normalize("NFC").toLowerCase() ?? "";
  return /(?<![\p{L}\p{N}])(live|livestream|trực tiếp)(?![\p{L}\p{N}])/u.test(type) && !/pre[-_ ]?live|trước live/.test(type);
};

/** Order dates are Vietnam time as the export wrote them. */
export const orderMs = (orderDate: string | null) => (orderDate === null ? -Infinity : instant(orderDate) - VN_OFFSET_MS);
const vietnamTime = (ms: number) => new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 19);

/** The posting time of a video as Vietnam time, checked against its latest order. */
export function postedAt(contentId: string, lines: readonly Pick<Line, "order_date">[]): string | null {
  let latest: string | null = null;
  for (const { order_date } of lines) if (order_date !== null && (latest === null || order_date > latest)) latest = order_date;
  const ms = videoPostedAt(contentId, orderMs(latest));
  return ms === null ? null : vietnamTime(ms);
}

const sharesOf = (sums: LifeShares): LifeShares | null => {
  const total = sums[0] + sums[1] + sums[2];
  return total > 0 ? [sums[0] / total, sums[1] / total, sums[2] / total] : null;
};

/** `nowMs` is the request time; its Vietnam date is "today". */
export function videoLife(model: ReportModel, request: Request, nowMs: number, top = 6): VideoLife {
  const { query } = scope(model, request);
  const accounts = query.accounts!;
  const today = bangkokToday(nowMs);
  const covered = importCoverage(model, accounts, "2016-01-01", today);

  const videos = new Map<string, Line[]>();
  for (const line of filterLines(model.lines, { accounts })) {
    if (!isVideo(line)) continue;
    const key = videoKey(line.account, line.content_id!);
    const lines = videos.get(key);
    if (lines) lines.push(line);
    else videos.set(key, [line]);
  }

  const rows: VideoLifeRow[] = [];
  const left_out = { young: 0, gap: 0, undated: 0 };
  const life: LifeShares = [0, 0, 0];
  const orderAges: number[] = [];
  const weekdays = Array.from({ length: 7 }, (): number[] => []);
  const dayparts = Array.from({ length: 4 }, (): number[] => []);
  const posted: PostedVideo[] = [];
  let lifeVideos = 0;
  let datedCommission = 0;
  let lateCommission = 0;

  for (const lines of videos.values()) {
    const { account } = lines[0];
    const content_id = lines[0].content_id!;
    const posted_at = postedAt(content_id, lines);
    const postedDay = posted_at?.slice(0, 10);
    const firstDay = postedDay === undefined ? 0 : dayNumber(postedDay);
    // An order cannot precede its video: one that seems to (another clock) counts on the first day.
    const ageOf = (line: Line) => Math.max(dayNumber(line.day!) - firstDay, 0);

    const age_days = postedDay === undefined ? null : dayNumber(today) - firstDay;
    const spans = covered.get(account) ?? [];
    const span = postedDay === undefined ? undefined : spans.find(([first, last]) => first <= postedDay && postedDay <= last);
    /** Its first `days` days are over and imported. */
    const known = (days: number) => span !== undefined && age_days! >= days && span[1] >= addDays(postedDay!, days - 1);
    // A young video is known up to the latest import; an older one needs all of its first 30 days.
    const gap = postedDay !== undefined && !known(LIFE_DAYS) && (!span || age_days! >= LIFE_DAYS || span !== spans[spans.length - 1]);

    const sums: LifeShares = [0, 0, 0];
    const horizon: LifeShares = [0, 0, 0];
    const ages = new Map<number, number>();
    if (postedDay !== undefined) {
      for (const line of lines) {
        if (line.day === null) continue;
        const age = ageOf(line);
        const window = age < LIFE_WINDOWS[1] ? 0 : age < LIFE_DAYS ? 1 : 2;
        sums[window] += line.actual_commission;
        if (age >= LIFE_HORIZON) continue;
        horizon[window] += line.actual_commission;
        ages.set(line.order_no, Math.min(ages.get(line.order_no) ?? age, age));
      }
    }

    if (age_days === null) left_out.undated++;
    else if (age_days < LIFE_HORIZON) left_out.young++;
    else if (!known(LIFE_HORIZON)) left_out.gap++;
    else {
      lifeVideos++;
      horizon.forEach((sum, index) => { life[index] += sum; });
      for (const age of ages.values()) orderAges.push(age);
    }
    if (known(LIFE_DAYS)) {
      const earned = sums[0] + sums[1];
      const slot = Math.floor(+posted_at!.slice(11, 13) / 6);
      weekdays[weekday(postedDay!)].push(earned);
      dayparts[slot].push(earned);
      posted.push({ slot, posted_at: posted_at!, earned });
    }

    const viewed = filterLines(lines, query);
    const actual_commission = viewed.reduce((sum, line) => sum + line.actual_commission, 0);
    if (actual_commission <= 0) continue;
    if (postedDay !== undefined) {
      datedCommission += actual_commission;
      for (const line of viewed) if (line.day !== null && ageOf(line) >= LIFE_DAYS) lateCommission += line.actual_commission;
    }
    const lastAge = spans.length ? dayNumber(spans[spans.length - 1][1]) - firstDay : -1;
    const shares = gap ? null : sharesOf(sums)?.map((share, index) => (lastAge < LIFE_WINDOWS[index] ? null : share)) ?? null;
    rows.push({ account, content_id, posted_at, age_days, orders: new Set(viewed.map((line) => line.order_no)).size, actual_commission, shares, gap });
  }

  const slotsOf = (list: number[][]) => list.map((sums): PostingSlot => ({ videos: sums.length, actual_commission: sums.length < MIN_VIDEOS ? null : median(sums) }));
  return {
    top: rows.sort((a, b) => b.actual_commission - a.actual_commission || b.orders - a.orders || compareText(a.content_id, b.content_id) || compareText(a.account, b.account)).slice(0, top),
    period: { videos: rows.length, late_share: datedCommission > 0 ? lateCommission / datedCommission : null },
    life: { videos: lifeVideos, shares: sharesOf(life), median_order_age_days: orderAges.length ? median(orderAges) : null },
    left_out,
    weekdays: slotsOf(weekdays),
    dayparts: slotsOf(dayparts),
    best_daypart: bestSlot(posted),
  };
}

/** What each content id of the content list is and when it was made, by id. */
export function contentDates(model: ReportModel, ids: readonly string[]): Record<string, { content_type: string | null; posted_at: string | null }> {
  const found = new Map<string, Line[]>(ids.map((id) => [id, []]));
  for (const line of model.lines) if (line.content_id !== null) found.get(line.content_id)?.push(line);
  return Object.fromEntries([...found].map(([id, lines]) => [id, { content_type: lines[0]?.content_type ?? null, posted_at: postedAt(id, lines) }]));
}
