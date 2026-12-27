// The "Đường đua" page: the seller against their own past, and nobody else. Not part of the Python oracle. Like the
// other engine modules it reads no clock: `today` is the Vietnam date of the request.
import { MILESTONES, nextMilestone, reached } from "../milestones.ts";
import { importCoverage, importReach, type Span } from "./analytics.ts";
import { addDays, dayNumber, daysBetween, daysInMonth, fromDayNumber, median, type Line, type ReportModel } from "./report-model.ts";
import { videoKey } from "./sample-earnings.ts";
import { isLive, isVideo, postedAt } from "./video-life.ts";

// ---- what a month is worth ---------------------------------------------------------------------------

/** Order ages the keep rate is read from: younger orders are still undecided, older ones describe other products. */
const MATURE_DAYS = 45;
const HISTORY_DAYS = 180;
/** Fewer decided lines than this say too little about how much gets refused. */
export const MIN_DECIDED_LINES = 20;

/** Settled with every unit refunded and nothing paid: none of it was kept. */
export const refunded = (line: Line) => line.status === "settled" && line.units_sold > 0 && line.units_refunded >= line.units_sold && !line.final_received;

/** What a line counts for: expected to be kept when there is a keep rate, else its actual commission. */
export function worth(line: Line, keep: number | null) {
  if (keep === null) return line.actual_commission;
  if (refunded(line)) return 0;
  return line.status === "pending" ? line.actual_commission * keep : line.actual_commission;
}

/**
 * The share of estimated commission that survived refunds and refusals, among orders old enough to be decided;
 * null while the history is too short. Unlike the payout pace it ignores deductions: both sides of the race are
 * commission, not cash.
 */
export function keepRate(lines: readonly Line[], today: string): number | null {
  const oldest = addDays(today, -HISTORY_DAYS);
  const newest = addDays(today, -MATURE_DAYS);
  let decided = 0;
  let estimated = 0;
  let kept = 0;
  for (const line of lines) {
    if (line.day === null || line.day < oldest || line.day > newest) continue;
    if (line.status !== "settled" && line.status !== "ineligible") continue;
    decided++;
    estimated += line.estimated_commission;
    if (!line.ineligible && !refunded(line)) kept += line.estimated_commission;
  }
  return decided >= MIN_DECIDED_LINES && estimated > 0 ? kept / estimated : null;
}

// ---- the race ------------------------------------------------------------------------------------

export interface RaceMonth {
  /** "YYYY-MM". */
  month: string;
  /** Commission so far at the end of each day of the month (index 0 = day 1). */
  cumulative: number[];
  total: number;
  /** This month up to the cutoff, over the same accounts as this one; empty when there is no cutoff. */
  current: number[];
  /** Accounts in neither side of this comparison: no order in this month or in the current one. */
  leftOut: string[];
  /** One of those earned in this month up to the cutoff, or in the current one: the two sides are not all there was. */
  leftOutEarned: boolean;
  /** Days of the month with imported data, for the account that has the fewest. */
  importedDays: number;
  complete: boolean;
}

export interface Race {
  /** Today's month. */
  month: string;
  days: number;
  /** The last day of this month the race is run to, never today; null = nothing of this month to compare yet. */
  cutoff: string | null;
  /** The cutoff is yesterday, so what is left of the month starts today. */
  upToDate: boolean;
  /** `current[day - 1]` for every day up to the cutoff, over every account with orders this month. */
  current: number[];
  /** The last day with data in any account, before today. */
  dataUpTo: string | null;
  /** Accounts whose import covers no further than the cutoff while others go further. */
  holding: string[];
  /** Accounts with older data and none this month. */
  absent: string[];
  /** Days up to the cutoff that no import of an account covers. */
  gaps: { account: string; days: number }[];
  /** The month before this one; null = no account to compare. */
  last: RaceMonth | null;
  /** The month before this one that earned most; the earliest on a tie. */
  best: RaceMonth | null;
  /** Null = pending orders are counted in full. */
  keep: number | null;
  /** Commission of this month up to the cutoff that still waits for settlement, before `keep`. */
  pending: number;
  /** No order in the three whole days before the import that last brought recent ones. */
  gap: boolean;
}

const monthDays = (month: string) => daysInMonth(+month.slice(0, 4), +month.slice(5, 7));
const dayOfMonth = (month: string, day: number) => `${month}-${String(day).padStart(2, "0")}`;
const vietnamDay = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);

/** Days of first..last inside one of `spans`. */
function coveredDays(spans: readonly Span[], first: string, last: string) {
  let count = 0;
  for (let day = dayNumber(first), end = dayNumber(last); day <= end; day++) {
    const date = fromDayNumber(day);
    if (spans.some(([from, to]) => from <= date && date <= to)) count++;
  }
  return count;
}

/** `accounts` is the resolved (active) scope. */
export function race(model: ReportModel, accounts: readonly string[], today: string): Race {
  const scope = new Set(accounts);
  const lines = model.lines.filter((line) => scope.has(line.account));
  const keep = keepRate(lines, today);
  const month = today.slice(0, 7);
  const start = `${month}-01`;
  const yesterday = addDays(today, -1);

  const coverage = importCoverage(model, accounts, "2016-01-01", yesterday);
  const ends = [...coverage].flatMap(([account, spans]) => (spans.length ? [{ account, end: spans[spans.length - 1][1] }] : []));
  const dataUpTo = ends.reduce<string | null>((top, { end }) => (top === null || end > top ? end : top), null);

  const covered = importReach(model, coverage);
  const hasOrders = (account: string, of: string) => coverage.get(account)!.some(([from, to]) => from <= dayOfMonth(of, monthDays(of)) && to >= dayOfMonth(of, 1));

  const running = ends.map(({ account }) => account).filter((account) => hasOrders(account, month) && covered.get(account)!.reach >= start);
  // The account imported least far sets the day: past it, this month would be missing an account the ghost has.
  const cutoff = running.map((account) => covered.get(account)!.reach).sort()[0] ?? null;
  const holding = running.some((account) => covered.get(account)!.reach > cutoff!) ? running.filter((account) => covered.get(account)!.reach === cutoff) : [];
  const absent = cutoff === null ? [] : ends.map(({ account }) => account).filter((account) => !running.includes(account));
  const gaps = running.flatMap((account) => {
    const days = +cutoff!.slice(8) - coveredDays(covered.get(account)!.spans, start, cutoff!);
    return days ? [{ account, days }] : [];
  });

  const byDay = new Map<string, Map<string, number>>(ends.map(({ account }) => [account, new Map()]));
  let pending = 0;
  let newest: string | null = null;
  for (const line of lines) {
    if (line.day === null) continue;
    if (newest === null || line.day > newest) newest = line.day;
    const own = byDay.get(line.account);
    own?.set(line.day, (own.get(line.day) ?? 0) + worth(line, keep));
    if (line.status === "pending" && cutoff !== null && line.day >= start && line.day <= cutoff && running.includes(line.account)) pending += line.actual_commission;
  }

  const cumulate = (members: readonly string[], of: string, length: number) => {
    let sum = 0;
    return Array.from({ length }, (_, index) => (sum += members.reduce((total, account) => total + (byDay.get(account)!.get(dayOfMonth(of, index + 1)) ?? 0), 0)));
  };
  const soFar = (members: readonly string[]) => (cutoff === null ? [] : cumulate(members, month, +cutoff.slice(8)));

  const first = [...coverage.values()].flat().reduce<string | null>((low, [from]) => (low === null || from < low ? from : low), null);
  const past: RaceMonth[] = [];
  for (let of = first?.slice(0, 7) ?? month; of < month; of = addDays(dayOfMonth(of, monthDays(of)), 1).slice(0, 7)) {
    const length = monthDays(of);
    // Both sides of a comparison hold the same accounts, or a missing file wins or loses the race.
    const members = ends.map(({ account }) => account).filter((account) => hasOrders(account, of) && (cutoff === null || running.includes(account)));
    if (!members.length) continue;
    const cumulative = cumulate(members, of, length);
    const importedDays = Math.min(...members.map((account) => coveredDays(covered.get(account)!.spans, dayOfMonth(of, 1), dayOfMonth(of, length))));
    const leftOut = cutoff === null ? [] : ends.map(({ account }) => account).filter((account) => !members.includes(account));
    const earned = (account: string, of: string, days: number) => cumulate([account], of, days)[days - 1] > 0;
    past.push({
      month: of,
      cumulative,
      total: cumulative[length - 1],
      current: soFar(members),
      leftOut,
      leftOutEarned: leftOut.some((account) => earned(account, of, Math.min(+cutoff!.slice(8), length)) || earned(account, month, monthDays(month))),
      importedDays,
      complete: importedDays === length,
    });
  }

  const previous = addDays(start, -1).slice(0, 7);
  // A month with days missing can only be lower than the truth, so what it did earn still counts.
  const best = past.reduce<RaceMonth | null>((top, item) => (item.total > (top?.total ?? 0) ? item : top), null);

  // A file imported again changes no order, so it says nothing about how recent the data is.
  const since = newest === null ? "" : addDays(newest, -6);
  const fresh = lines.reduce((top, line) => (line.day !== null && line.day >= since && line.created_at > top ? line.created_at : top), "");

  return {
    month,
    days: monthDays(month),
    cutoff,
    upToDate: cutoff === yesterday,
    current: soFar(running),
    dataUpTo,
    holding,
    absent,
    gaps,
    last: past.find((item) => item.month === previous) ?? null,
    best,
    keep,
    pending,
    gap: newest !== null && daysBetween(newest, vietnamDay(Date.parse(`${fresh}Z`))) >= 4,
  };
}

export interface RaceStanding {
  /** Day of the month both sides are read at. */
  day: number;
  now: number;
  then: number;
  /** now - then: above zero = ahead. */
  diff: number;
  /** Days of this month after the cutoff. */
  daysLeft: number;
  /** What each of them needs to bring to finish level with the ghost's whole month; null = already there, no day left, or the data stops early. */
  perDay: number | null;
}

/** Both months read at the same day; a ghost month that is shorter is read at its end. */
export function standing(run: Race, ghost: RaceMonth): RaceStanding | null {
  const day = ghost.current.length;
  if (!day) return null;
  const now = ghost.current[day - 1];
  const then = ghost.cumulative[Math.min(day, ghost.cumulative.length) - 1];
  const daysLeft = run.days - day;
  return { day, now, then, diff: now - then, daysLeft, perDay: run.upToDate && daysLeft > 0 && ghost.total > now ? (ghost.total - now) / daysLeft : null };
}

// ---- what one video is worth ---------------------------------------------------------------------

export const WORTH_DAYS = 30;
export const MIN_WORTH_ITEMS = 10;

export interface ContentWorth {
  /** Videos (or LIVEs) with at least one order whose first 30 days are over and imported. */
  count: number;
  /** Median commission of those first 30 days; null under MIN_WORTH_ITEMS. */
  median: number | null;
}

export function contentWorth(model: ReportModel, accounts: readonly string[], today: string, kind: "video" | "live"): ContentWorth {
  const scope = new Set(accounts);
  const is = kind === "video" ? isVideo : isLive;
  const lines = model.lines.filter((line) => scope.has(line.account));
  const keep = keepRate(lines, today);
  const items = new Map<string, Line[]>();
  for (const line of lines) {
    if (!is(line)) continue;
    const key = videoKey(line.account, line.content_id!);
    const own = items.get(key);
    if (own) own.push(line);
    else items.set(key, [line]);
  }
  const coverage = importCoverage(model, accounts, "2016-01-01", today);
  const earned: number[] = [];
  for (const own of items.values()) {
    const posted = postedAt(own[0].content_id!, own)?.slice(0, 10);
    if (posted === undefined || daysBetween(posted, today) < WORTH_DAYS) continue;
    const through = addDays(posted, WORTH_DAYS - 1);
    if (!coverage.get(own[0].account)!.some(([from, to]) => from <= posted && through <= to)) continue;
    let sum = 0;
    for (const line of own) {
      if (line.day !== null && line.day <= through) sum += worth(line, keep);
    }
    earned.push(sum);
  }
  return { count: earned.length, median: earned.length >= MIN_WORTH_ITEMS ? median(earned) : null };
}

/** What `perWeek` more of them would have brought in a month (30 days), rounded to thousands; history, not a promise. */
export const extraPerMonth = (value: number, perWeek: number) => Math.round((value * perWeek * 30) / 7 / 1_000) * 1_000;

// ---- money while asleep --------------------------------------------------------------------------

export interface NightTally {
  orders: number;
  commission: number;
}

export interface Night {
  /** The morning the last imported night ended on. */
  morning: string;
  last: NightTally;
  /** Every night order placed in the month of `morning`. */
  month: NightTally;
}

/** Orders placed 23:00-06:00. An export without hours reads as midnight sharp, which is therefore never counted. */
export function nightOrders(model: ReportModel, accounts: readonly string[]): Night | null {
  const scope = new Set(accounts);
  const placed = new Map<string, { at: string; commission: number }>();
  let latest: string | null = null;
  for (const line of model.lines) {
    if (!scope.has(line.account) || line.order_date === null) continue;
    if (latest === null || line.order_date > latest) latest = line.order_date;
    const order = placed.get(line.order_key);
    if (!order) placed.set(line.order_key, { at: line.order_date, commission: line.actual_commission });
    else {
      order.commission += line.actual_commission;
      if (line.order_date < order.at) order.at = line.order_date;
    }
  }
  if (latest === null) return null;
  const morning = latest.slice(0, 10);
  const last = { orders: 0, commission: 0 };
  const month = { orders: 0, commission: 0 };
  const add = (tally: NightTally, commission: number) => {
    tally.orders++;
    tally.commission += commission;
  };
  for (const { at, commission } of placed.values()) {
    const time = at.slice(11);
    const late = time >= "23:00:00";
    if (!late && (time >= "06:00:00" || time === "00:00:00")) continue;
    const wakes = late ? addDays(at.slice(0, 10), 1) : at.slice(0, 10);
    if (wakes === morning) add(last, commission);
    if (wakes.startsWith(morning.slice(0, 7))) add(month, commission);
  }
  return last.orders || month.orders ? { morning, last, month } : null;
}

// ---- milestones ----------------------------------------------------------------------------------

export interface Milestones {
  total: number;
  /** Lowest first; `day` is the order day that took the total past it, null when only undated orders did. */
  passed: { amount: number; day: string | null }[];
  next: number | null;
}

export function milestones(model: ReportModel, accounts: readonly string[]): Milestones {
  const scope = new Set(accounts);
  const byDay = new Map<string, number>();
  let undated = 0;
  for (const line of model.lines) {
    if (!scope.has(line.account)) continue;
    if (line.day === null) undated += line.actual_commission;
    else byDay.set(line.day, (byDay.get(line.day) ?? 0) + line.actual_commission);
  }
  const passed: Milestones["passed"] = [];
  let total = 0;
  const pass = (day: string | null) => {
    while (passed.length < MILESTONES.length && reached(total, MILESTONES[passed.length])) passed.push({ amount: MILESTONES[passed.length], day });
  };
  for (const day of [...byDay.keys()].sort()) {
    total += byDay.get(day)!;
    pass(day);
  }
  total += undated;
  pass(null);
  return { total, passed, next: nextMilestone(total) };
}

// ---- the dream fund ------------------------------------------------------------------------------

/** Days of settled money the pace is read from. */
const PACE_DAYS = 30;
/** A date further off than this is not worth naming. */
const MAX_FULL_DAYS = 730;

export interface FundProgress {
  /** Money settled on or after the fund's start day. */
  saved: number;
  left: number;
  /** Money settled per day over the 30 days up to the latest settlement; null when there was none in the last 30. */
  perDay: number | null;
  /** The latest settlement day, where that pace ends. */
  paceTo: string | null;
  /** About when the jar is full at that pace; null = no pace, already full, or more than two years off. */
  fullOn: string | null;
}

export function fundProgress(model: ReportModel, accounts: readonly string[], fund: { price: number; since: string }, today: string): FundProgress {
  const scope = new Set(accounts);
  const paid = model.lines.flatMap((line) =>
    scope.has(line.account) && line.status === "settled" && line.final_received !== null && line.settlement_date !== null
      ? [{ day: line.settlement_date.slice(0, 10), money: line.final_received }]
      : []);
  let saved = 0;
  let paceTo: string | null = null;
  for (const { day, money } of paid) {
    if (day >= fund.since) saved += money;
    if (paceTo === null || day > paceTo) paceTo = day;
  }
  saved = Math.max(saved, 0);
  const left = Math.max(fund.price - saved, 0);
  let perDay: number | null = null;
  if (paceTo !== null && paceTo >= addDays(today, -PACE_DAYS)) {
    const from = addDays(paceTo, 1 - PACE_DAYS);
    const recent = paid.reduce((sum, { day, money }) => (day >= from ? sum + money : sum), 0);
    if (recent > 0) perDay = recent / PACE_DAYS;
  }
  const days = left > 0 && perDay !== null ? Math.ceil(left / perDay) : null;
  return { saved, left, perDay, paceTo, fullOn: days !== null && days <= MAX_FULL_DAYS ? addDays(fund.since > today ? fund.since : today, days) : null };
}

export interface Verdict {
  /** "passed" = past the whole ghost month, by `amount`; otherwise `amount` is the lead or the gap at the same day. */
  kind: "passed" | "level" | "ahead" | "behind";
  amount: number;
}

/** What the standing says in a word, for the page's headline and the home screen widget. */
export function verdict(ghost: RaceMonth, at: RaceStanding): Verdict {
  if (at.now > ghost.total && ghost.total > 0) return { kind: "passed", amount: at.now - ghost.total };
  if (Math.abs(at.diff) < 1_000) return { kind: "level", amount: 0 };
  return at.diff > 0 ? { kind: "ahead", amount: at.diff } : { kind: "behind", amount: -at.diff };
}

export type BestRace = Verdict & { month: string; cutoff: string };

/**
 * The race against the best month for a place with no room for the page's notes: null without a month to compare, when
 * an account that earned is not in the comparison, or when the missing days could turn the answer round. Missing days
 * only ever lower the side they are missing from.
 */
export function bestRace(run: Race): BestRace | null {
  const ghost = run.best;
  const at = ghost && standing(run, ghost);
  if (!at || ghost.leftOutEarned) return null;
  const said = verdict(ghost, at);
  if (said.kind !== "behind" && !ghost.complete) return null;
  if ((said.kind === "behind" || said.kind === "level") && run.gaps.some(({ account }) => !ghost.leftOut.includes(account))) return null;
  return { ...said, month: ghost.month, cutoff: run.cutoff! };
}
