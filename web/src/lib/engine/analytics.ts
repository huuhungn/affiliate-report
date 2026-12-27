// reports.analytics, reports.order_hours and the import coverage behind them, as pure functions of a ReportModel.
// "Today" is a parameter (the endpoint read it in Asia/Bangkok): see bangkokToday. Nothing here reads the clock.
import { scope, monthlyKpiRows, type Request } from "./reports.ts";
import {
  ReportError,
  actuals,
  activeAccountCodes,
  addDays,
  compareText,
  dailyTargetResolver,
  dayNumber,
  daysBetween,
  fromDayNumber,
  instant,
  isoformat,
  filterLines,
  median,
  pyRound,
  safeRate,
  utcIsoformat,
  weekday,
  type Line,
  type Query,
  type ReportModel,
} from "./report-model.ts";

export type Span = [string, string];

/** The date of `nowMs` in Asia/Bangkok, where the legacy endpoint read "today". Bangkok is a fixed UTC+7 with no DST, so this is plain arithmetic. */
export function bangkokToday(nowMs: number): string {
  return new Date(nowMs + 7 * 3_600_000).toISOString().slice(0, 10);
}

function push<K, V>(groups: Map<K, V[]>, key: K, value: V) {
  const group = groups.get(key);
  if (group) group.push(value);
  else groups.set(key, [value]);
}

const min = (a: string, b: string) => (a < b ? a : b);
const max = (a: string, b: string) => (a > b ? a : b);

// ---- Import coverage -----------------------------------------------------------------------------

/**
 * reports.import_coverage: the days each account has imported data for, as merged (first, last) spans clipped to
 * start..end. A batch covers every day from its first to its last order date, quiet days included; every requested
 * account is a key and one without coverage maps to [].
 *
 * shortcut: an estimate, since the export's requested date range is not stored; one outlier order date widens its batch's span.
 */
export function importCoverage(model: ReportModel, accounts: readonly string[], start: string, end: string): Map<string, Span[]> {
  const coverage = new Map<string, Span[]>(accounts.map((account) => [account, []]));
  if (!coverage.size || start > end) return coverage;
  const spans = model
    .spans()
    .filter((span) => coverage.has(span.account) && span.first <= end && span.last >= start)
    .map((span): [string, string, string] => [span.account, max(span.first, start), min(span.last, end)])
    .sort((a, b) => compareText(a[0], b[0]) || compareText(a[1], b[1]) || compareText(a[2], b[2]));
  for (const [account, lo, hi] of spans) {
    const merged = coverage.get(account)!;
    const last = merged[merged.length - 1];
    if (last && lo <= addDays(last[1], 1)) last[1] = max(last[1], hi);
    else merged.push([lo, hi]);
  }
  return coverage;
}

/**
 * `coverage` with each account stretched to the day before its latest import, orders or not, though never past the data
 * of every account in it: a quiet account with a fresh file is not a missing one. Accounts without a span are left out.
 */
export function importReach(model: ReportModel, coverage: ReadonlyMap<string, Span[]>) {
  const ends = [...coverage].flatMap(([account, spans]) => (spans.length ? [{ account, spans, end: spans[spans.length - 1][1] }] : []));
  const dataUpTo = ends.reduce((top, { end }) => max(top, end), "");
  const imported = new Map<string, number>();
  for (const batch of model.batches) imported.set(batch.account, Math.max(imported.get(batch.account) ?? 0, batch.order));
  return new Map(ends.map(({ account, spans, end }) => {
    const reach = min(addDays(bangkokToday(imported.get(account)!), -1), dataUpTo);
    return [account, { reach, spans: reach > end ? [...spans, [addDays(end, 1), reach] as Span] : spans }];
  }));
}

function coverageGaps(spans: readonly Span[], start: string, end: string): Span[] {
  const gaps: Span[] = [];
  let cursor = start;
  for (const [lo, hi] of spans) {
    if (lo > cursor) gaps.push([cursor, addDays(lo, -1)]);
    cursor = max(cursor, addDays(hi, 1));
  }
  if (cursor <= end) gaps.push([cursor, end]);
  return gaps;
}

// ---- Summary, trend, breakdowns ------------------------------------------------------------------

export interface Summary {
  orders: number;
  order_lines: number;
  gross_gmv: number;
  actual_gmv: number;
  initial_commission: number;
  actual_commission: number;
  final_received: number;
  units_sold: number;
  units_refunded: number;
  effective_commission_rate: number | null;
  refund_rate: number | null;
  ineligible_rate: number | null;
  final_received_variance: number;
  latest_order_date: string | null;
}

// Orders are counted with a stamp per order number instead of a Set per group: each group takes a fresh token.
let stamp = new Int32Array(4096);
let token = 0;

/** How many distinct orders `lines` hold; with `only`, counting just the lines it accepts. */
function countOrders(lines: readonly Line[], only?: (line: Line) => boolean): number {
  token++;
  let count = 0;
  for (const line of lines) {
    if (only && !only(line)) continue;
    const no = line.order_no;
    if (no >= stamp.length) {
      const grown = new Int32Array(Math.max(no + 1, stamp.length * 2));
      grown.set(stamp);
      stamp = grown;
    }
    if (stamp[no] !== token) {
      stamp[no] = token;
      count++;
    }
  }
  return count;
}

const isIneligible = (line: Line) => line.ineligible;

function sums(lines: readonly Line[]) {
  let gross = 0, actualGmv = 0, initial = 0, actualCommission = 0, received = 0, sold = 0, refunded = 0, ineligible = 0;
  let latest: string | null = null;
  for (const line of lines) {
    const a = line;
    gross += line.gmv;
    actualGmv += a.actual_gmv;
    initial += line.estimated_commission;
    actualCommission += a.actual_commission;
    received += a.received;
    sold += line.units_sold;
    refunded += line.units_refunded;
    if (a.ineligible) ineligible++;
    if (line.order_date !== null && (latest === null || line.order_date > latest)) latest = line.order_date;
  }
  return { gross, actualGmv, initial, actualCommission, received, sold, refunded, ineligible, latest, orders: countOrders(lines) };
}

function toSummary(total: ReturnType<typeof sums>, lines: number): Summary {
  return {
    orders: total.orders,
    order_lines: lines,
    gross_gmv: total.gross,
    actual_gmv: total.actualGmv,
    initial_commission: total.initial,
    actual_commission: total.actualCommission,
    final_received: total.received,
    units_sold: total.sold,
    units_refunded: total.refunded,
    effective_commission_rate: safeRate(total.actualCommission, total.actualGmv),
    refund_rate: safeRate(total.refunded, total.sold),
    ineligible_rate: safeRate(total.ineligible, lines),
    final_received_variance: total.received - total.actualCommission,
    latest_order_date: isoformat(total.latest),
  };
}

export const summary = (lines: readonly Line[]): Summary => toSummary(sums(lines), lines.length);

const TREND_VALUES = ["orders", "order_lines", "gross_gmv", "actual_gmv", "actual_commission", "final_received"] as const;
export const DENSE_TREND_MAX_DAYS = 366;

export type TrendRow = { period: string } & Record<(typeof TREND_VALUES)[number], number | null> & {
  coverage?: "covered" | "partial" | "not_imported" | "open";
  missing_accounts?: string[];
  daily_target?: number | null;
  target_met?: boolean | null;
  target_shortfall?: number | null;
};

export function trendRows(lines: readonly Line[], groupBy: string): TrendRow[] {
  const periods = new Map<string, Line[]>();
  for (const line of lines) {
    const when = line.day;
    if (when === null) continue;
    push(periods, groupBy === "month" ? when.slice(0, 7) : groupBy === "week" ? addDays(when, -weekday(when)) : when, line);
  }
  return [...periods]
    .sort(([a], [b]) => compareText(a, b))
    .map(([period, group]) => {
      const total = summary(group);
      return {
        period,
        orders: total.orders,
        order_lines: total.order_lines,
        gross_gmv: total.gross_gmv,
        actual_gmv: total.actual_gmv,
        actual_commission: total.actual_commission,
        final_received: total.final_received,
      };
    });
}

/**
 * reports._dense_day_trend: every day of start..end before today with its import coverage, then the real rows from today
 * on as "open". covered: every counted account's imports cover the day (a day without orders is a real 0); not_imported:
 * none do, its values are null, never 0; partial: some do, missing_accounts names the others.
 */
function denseDayTrend(sparse: readonly TrendRow[], start: string, end: string, today: string, spans: Map<string, Span[]>, counted: readonly string[]): TrendRow[] {
  const byDay = new Map(sparse.map((row) => [row.period, row]));
  const last = min(end, addDays(today, -1));
  const covered = new Map<string, Set<string>>(counted.map((account) => [account, new Set()]));
  for (const account of counted) {
    for (const [lo, hi] of spans.get(account) ?? []) {
      for (let n = dayNumber(max(lo, start)); n <= dayNumber(min(hi, last)); n++) covered.get(account)!.add(fromDayNumber(n));
    }
  }
  const trend: TrendRow[] = [];
  for (let n = dayNumber(start); n <= dayNumber(last); n++) {
    const period = fromDayNumber(n);
    const missing = counted.filter((account) => !covered.get(account)!.has(period));
    const state = missing.length === counted.length ? "not_imported" : missing.length ? "partial" : "covered";
    const values = byDay.get(period);
    trend.push({
      period,
      coverage: state,
      missing_accounts: missing,
      ...(Object.fromEntries(TREND_VALUES.map((key) => [key, values ? values[key] : state === "not_imported" ? null : 0])) as Record<(typeof TREND_VALUES)[number], number | null>),
    });
  }
  for (const row of sparse) if (row.period >= today) trend.push({ ...row, coverage: "open", missing_accounts: [] });
  return trend;
}

/** reports._with_daily_targets: each dense row with the scope's daily target, whether the day met it and by how much it fell short. */
function withDailyTargets(trend: readonly TrendRow[], target: (account: string, month: string) => number | null, neverImported: readonly string[]): TrendRow[] {
  return trend.map((row) => {
    const daily_target = target("ALL", row.period.slice(0, 7));
    const judged = row.coverage === "covered" && Boolean(daily_target) && !neverImported.length;
    const met = judged ? row.actual_commission! >= daily_target! : null;
    return { ...row, daily_target, target_met: met, target_shortfall: met === false ? daily_target! - row.actual_commission! : null };
  });
}

export interface BreakdownRow {
  orders: number;
  order_lines: number;
  gross_gmv: number;
  initial_commission: number;
  actual_gmv: number;
  actual_commission: number;
  order_share: number;
  gmv_share: number | null;
  commission_share: number | null;
  share: number | null;
  status?: string;
  account?: string;
}

const label = (value: string | null) => (value === null || value === "" ? "unknown" : value);

/** reports._breakdown: one row per value of `column`, most commission first (ties keep the value order). */
function breakdown(lines: readonly Line[], column: "status" | "account"): BreakdownRow[] {
  const groups = new Map<string, Line[]>();
  for (const line of lines) push(groups, label(line[column]), line);
  const totalOrders = Math.max(countOrders(lines), 1);
  const rows = [...groups]
    .sort(([a], [b]) => compareText(a, b))
    .map(([value, group]) => ({ value, total: summary(group) }));
  const totalGmv = rows.reduce((sum, { total }) => sum + total.actual_gmv, 0);
  const totalCommission = rows.reduce((sum, { total }) => sum + total.actual_commission, 0);
  return rows
    .sort((a, b) => b.total.actual_commission - a.total.actual_commission)
    .map(({ value, total }) => ({
      [column]: value,
      orders: total.orders,
      order_lines: total.order_lines,
      gross_gmv: total.gross_gmv,
      initial_commission: total.initial_commission,
      actual_gmv: total.actual_gmv,
      actual_commission: total.actual_commission,
      order_share: total.orders / totalOrders,
      gmv_share: safeRate(total.actual_gmv, totalGmv),
      commission_share: safeRate(total.actual_commission, totalCommission),
      share: safeRate(total.actual_commission, totalCommission),
    }));
}

export interface DimensionRow {
  id: string;
  label: string;
  orders: number;
  order_lines: number;
  units_sold: number;
  units_refunded: number;
  gross_gmv: number;
  actual_gmv: number;
  actual_commission: number;
  ineligible_rate: number | null;
  cancelled_orders: number;
  cancellation_rate: number | null;
}

/**
 * reports._dimension: the top products, shops or contents by actual commission, then actual GMV. parser.py gave each name
 * of a product or shop its own row; `byId` (the app) keeps one per id, under the name of its latest order, as movers does.
 */
function dimension(lines: readonly Line[], kind: "product" | "shop" | "content", top: number, byId = false): DimensionRow[] {
  const [idColumn, labelColumn] = (kind === "product" ? ["product_id", "product_name"] : kind === "shop" ? ["shop_id", "shop_name"] : ["content_id", "content_type"]) as [
    "product_id" | "shop_id" | "content_id",
    "product_name" | "shop_name" | "content_type",
  ];
  // id -> label -> lines: two lookups per line instead of a joined key string.
  const groups = new Map<string, Map<string, { id: string; label: string; named: string; lines: Line[] }>>();
  for (const line of lines) {
    const id = label(line[idColumn]);
    const name = label(line[labelColumn]);
    let named = groups.get(id);
    if (!named) groups.set(id, (named = new Map()));
    // Lines without an id cannot be told apart, so their names still separate them.
    const joined = byId && kind !== "content" && id !== "unknown";
    let group = named.get(joined ? "" : name);
    if (!group) named.set(joined ? "" : name, (group = { id, label: name, named: "", lines: [] }));
    if (joined && line[labelColumn] && (line.day ?? "") >= group.named) {
      group.label = name;
      group.named = line.day ?? "";
    }
    group.lines.push(line);
  }
  return [...groups.values()]
    .flatMap((named) => [...named.values()])
    .sort((a, b) => compareText(a.id, b.id) || compareText(a.label, b.label))
    .map((group) => {
      const sum = sums(group.lines);
      const total = toSummary(sum, group.lines.length);
      const ineligibleRows = sum.ineligible;
      const cancelled = ineligibleRows ? countOrders(group.lines, isIneligible) : 0;
      return {
        id: group.id,
        label: kind === "content" ? group.id : group.label,
        orders: total.orders,
        order_lines: total.order_lines,
        units_sold: total.units_sold,
        units_refunded: total.units_refunded,
        gross_gmv: total.gross_gmv,
        actual_gmv: total.actual_gmv,
        actual_commission: total.actual_commission,
        ineligible_rate: safeRate(ineligibleRows, total.order_lines),
        cancelled_orders: cancelled,
        cancellation_rate: safeRate(cancelled, total.orders),
      };
    })
    .sort((a, b) => b.actual_commission - a.actual_commission || b.actual_gmv - a.actual_gmv)
    .slice(0, top);
}

function settlement(lines: readonly Line[], today: string) {
  if (!lines.length) return { median_lag_days: null, settled_lines: 0, pending_lines: 0, pending_aging: [] };
  const lags: number[] = [];
  const buckets = { "0-7": 0, "8-14": 0, "15-30": 0, "31+": 0, unknown: 0 };
  let settled = 0;
  let pending = 0;
  for (const line of lines) {
    if (line.status === "settled") {
      settled++;
      if (line.order_date !== null && line.settlement_date !== null) {
        const lag = Math.floor((instant(line.settlement_date) - instant(line.order_date)) / 86_400_000);
        if (lag >= 0) lags.push(lag);
      }
    }
    if (line.status === "pending") {
      pending++;
      if (line.order_date === null) buckets.unknown++;
      else {
        const age = Math.max(daysBetween(line.order_date.slice(0, 10), today), 0);
        buckets[age <= 7 ? "0-7" : age <= 14 ? "8-14" : age <= 30 ? "15-30" : "31+"]++;
      }
    }
  }
  return {
    median_lag_days: lags.length ? median(lags) : null,
    settled_lines: settled,
    pending_lines: pending,
    pending_aging: Object.entries(buckets).map(([bucket, count]) => ({ bucket, count })),
  };
}

// ---- Coverage blocks -----------------------------------------------------------------------------

export interface RangeCoverage {
  account: string;
  not_imported: { start: string; end: string }[];
  final: boolean;
}

/** reports._scope_coverage: the scope accounts that imported a file, their import coverage and those spans plus their order days. */
function scopeCoverage(model: ReportModel, current: readonly Line[], accounts: readonly string[], start: string, last: string) {
  const imported = new Set(model.batches.map((batch) => batch.account));
  // Accounts that never imported a file are named once instead of making every day partial.
  const counted = accounts.filter((account) => imported.has(account));
  const spans = importCoverage(model, counted, start, last);
  const covered = new Map([...spans].map(([account, list]) => [account, list.map((span): Span => [...span])]));
  // A day with a real row of an account is covered for it, even if its raw rows are gone.
  const orderDays = new Map<string, Set<string>>();
  for (const line of current) {
    const when = line.day;
    if (when === null) continue;
    let days = orderDays.get(line.account);
    if (!days) orderDays.set(line.account, (days = new Set()));
    if (!days.has(when)) {
      days.add(when);
      push(covered, line.account, [when, when]);
    }
  }
  return { counted, spans, covered };
}

/** reports._range_coverage: per counted account the days of start..end its imports do not cover, and whether the range is final. */
function rangeCoverage(current: readonly Line[], counted: readonly string[], covered: Map<string, Span[]>, start: string, end: string, today: string): RangeCoverage[] {
  const last = min(end, addDays(today, -1));
  const unsettled = new Set(current.filter((line) => line.status === "pending" || line.status === "unknown").map((line) => line.account));
  return counted.map((account) => {
    const spans = (covered.get(account) ?? []).filter((span) => span[0] <= last).sort((a, b) => compareText(a[0], b[0]) || compareText(a[1], b[1]));
    const gaps = coverageGaps(spans, start, last);
    return {
      account,
      not_imported: gaps.map(([lo, hi]) => ({ start: lo, end: hi })),
      final: end < today && !gaps.length && !unsettled.has(account),
    };
  });
}

function accountFreshness(model: ReportModel, accounts: readonly string[] | null | undefined) {
  const scopeAccounts = accounts ?? activeAccountCodes(model.settings);
  const lastImport = new Map<string, number>();
  for (const batch of model.batches) lastImport.set(batch.account, Math.max(lastImport.get(batch.account) ?? -Infinity, Math.floor(batch.order / 1000) * 1000));
  const latestOrder = new Map<string, string>();
  for (const line of model.lines) if (line.order_date !== null && line.order_date > (latestOrder.get(line.account) ?? "")) latestOrder.set(line.account, line.order_date);
  return scopeAccounts.map((account) => ({
    account,
    last_import_at: utcIsoformat(lastImport.get(account) ?? null),
    latest_order_date: latestOrder.get(account)?.slice(0, 10) ?? null,
  }));
}

function dataQuality(model: ReportModel, lines: readonly Line[], accounts: readonly string[] | null | undefined, range: RangeCoverage[] | null) {
  const batches = model.batches.filter((batch) => !accounts || accounts.includes(batch.account));
  const sum = (key: "inserted" | "updated" | "unchanged" | "rejected") => batches.reduce((total, batch) => total + batch.stats[key], 0);
  let latest: number | null = null;
  for (const batch of batches) latest = Math.max(latest ?? -Infinity, Math.floor(batch.order / 1000) * 1000);
  const quality = {
    unknown_status_rows: 0, non_vnd_rows: 0, missing_order_date_rows: 0, missing_settlement_date_rows: 0,
    settled_missing_settlement_rows: 0, negative_settlement_lag_rows: 0,
  };
  for (const line of lines) {
    if (line.status === "unknown") quality.unknown_status_rows++;
    const currency = (line.currency ?? "").toUpperCase();
    if (currency !== "" && currency !== "VND") quality.non_vnd_rows++;
    if (line.order_date === null) quality.missing_order_date_rows++;
    if (line.settlement_date === null) {
      quality.missing_settlement_date_rows++;
      if (line.status === "settled") quality.settled_missing_settlement_rows++;
    }
    if (line.order_date !== null && line.settlement_date !== null && instant(line.settlement_date) < instant(line.order_date)) quality.negative_settlement_lag_rows++;
  }
  return {
    ...quality,
    import_batches: batches.length,
    import_inserted: sum("inserted"),
    import_updated: sum("updated"),
    import_unchanged: sum("unchanged"),
    import_rejected: sum("rejected"),
    latest_import_at: utcIsoformat(latest),
    account_freshness: accountFreshness(model, accounts),
    range_coverage: range,
  };
}

/** reports._target_snapshot: the month's target against the actual commission, only for one month and no status filter. */
function targetSnapshot(model: ReportModel, query: Query, explicit: boolean, actualCommission: number, today: string) {
  const { start, end } = query;
  if (query.statuses?.length || !start || !end || start.slice(0, 7) !== end.slice(0, 7)) return null;
  const rows = monthlyKpiRows(model, query, explicit);
  const total = rows.find((row) => row.account === "ALL" && row.month === `${start.slice(0, 7)}-01`);
  if (!total) return null;
  const target = total.monthly_target;
  const remaining = target === null ? null : Math.max(target - actualCommission, 0);
  const currentMonth = today.slice(0, 7) === start.slice(0, 7);
  const elapsedEnd = min(today, end);
  const elapsedDays = elapsedEnd >= start ? Math.max(daysBetween(start, elapsedEnd) + 1, 0) : 0;
  const scopeDays = daysBetween(start, end) + 1;
  const projected = currentMonth && elapsedDays ? pyRound((actualCommission / elapsedDays) * scopeDays) : null;
  // Today counts as elapsed, so every other day of the range is left, the first one too when it is after today.
  const remainingDays = currentMonth ? scopeDays - elapsedDays : 0;
  return {
    monthly_target: target,
    actual_commission: actualCommission,
    remaining,
    achievement: total.target_achievement,
    elapsed_days: elapsedDays,
    scope_days: scopeDays,
    remaining_days: remainingDays,
    required_per_remaining_day: remaining === null || remainingDays === 0 ? null : pyRound(remaining / remainingDays),
    projected_month_end: projected,
    projected_achievement: projected === null || !target ? null : projected / target,
  };
}

// ---- analytics -----------------------------------------------------------------------------------

export interface AnalyticsRequest extends Request {
  group_by?: string;
  top?: number;
  /** Compare with a range that is as far along (see likeForLikeRange). Off = the Python endpoint's rule: as many days, right before. */
  like_for_like?: boolean;
}

const inDays = (lines: readonly Line[], start: string, end: string) =>
  lines.filter((line) => {
    const when = line.day;
    return when !== null && when >= start && when <= end;
  });

/** The last day of a range that is compared: its end, or for one still running the last day with orders. */
const reachedDay = (start: string, end: string, today: string, latestDay: string | null) =>
  start > today || today > end ? end : latestDay !== null && latestDay >= start ? min(latestDay, today) : today;

/**
 * The range a period is fairly compared with. A period still running counts only the days that have orders so far, or
 * day 10 of a month would always look like a collapse next to 30 full days. A calendar month is set against the month
 * before (its same first days while running); any other range against as many days right before it.
 */
export function likeForLikeRange(start: string, end: string, today: string, latestDay: string | null): Span {
  const running = start <= today && today <= end;
  const reached = reachedDay(start, end, today, latestDay);
  const days = daysBetween(start, reached) + 1;
  const monthEnd = addDays(start, -1);
  if (start.endsWith("-01") && start.slice(0, 7) === end.slice(0, 7) && (running || addDays(end, 1).endsWith("-01"))) {
    const monthStart = `${monthEnd.slice(0, 7)}-01`;
    return [monthStart, running ? min(addDays(monthStart, days - 1), monthEnd) : monthEnd];
  }
  return [addDays(start, -days), monthEnd];
}

/** GET /api/v1/analytics; `nowMs` is the request time, whose Bangkok date is "today" (as the endpoint read it). */
export function analytics(model: ReportModel, request: AnalyticsRequest, nowMs: number) {
  const today = bangkokToday(nowMs);
  const { group_by: groupBy = "day", top = 20 } = request;
  if (!["day", "week", "month"].includes(groupBy)) throw new ReportError(422, "group_by must be day, week or month");
  if (!Number.isInteger(top) || top < 1 || top > 100) throw new ReportError(422, "top must be between 1 and 100");
  const { query: full, explicit } = scope(model, request);
  const { start, end, accounts, statuses } = full;
  if (start && end && start > end) throw new ReportError(422, "start must not be after end");
  const query: Query = { accounts, start, end, statuses };

  let previousPeriod = null;
  // What of the viewed range has no file yet; `all` = nothing at all (a new month before its first file).
  let viewedGap: { all: boolean; accounts: string[]; empty: string[] } | undefined;
  let scopeAccounts: string[] = [];
  let current: Line[];
  // The lines of the range whatever their status: they tell which days have data.
  let dated: Line[] = [];
  if (start && end) {
    // One filter pass covers this period and the one before, then each is cut by day.
    // (31: a whole February is compared with all of January.)
    const duration = daysBetween(start, end) + 1;
    const rows = filterLines(model.lines, { ...query, start: addDays(start, -Math.max(duration, 31)) });
    current = inDays(rows, start, end);
    // A day's real rows prove it was imported whatever their status, and a pending line stays pending under a status filter.
    dated = statuses?.length ? filterLines(model.lines, { accounts, start, end }) : current;
    const latestDay = dated.reduce<string | null>((day, line) => (line.day !== null && (day === null || line.day > day) ? line.day : day), null);
    const [previousStart, previousEnd] = request.like_for_like
      ? likeForLikeRange(start, end, today, latestDay)
      : [addDays(start, -duration), addDays(start, -1)];
    scopeAccounts = [...(accounts ?? activeAccountCodes(model.settings))];
    // A previous range that was never imported is "no comparison", not zero, and one only partly imported says which days are missing.
    // An account that never imported a file adds nothing to either side, so it must not take the comparison from the others.
    const imported = new Set(model.spans().map((span) => span.account));
    const compared = request.like_for_like ? scopeAccounts.filter((account) => imported.has(account)) : scopeAccounts;
    const coverage = importCoverage(model, compared, previousStart, previousEnd);
    const hasDays = (spans: Map<string, Span[]>) => [...spans.values()].some((own) => own.length > 0);
    if (request.like_for_like) {
      // Coverage as the race page reads it, so an imported day or month that sold nothing is a real zero.
      const reached = importReach(model, importCoverage(model, compared, "2016-01-01", today));
      const spansIn = (account: string, last: string) => (reached.get(account)?.spans ?? []).filter(([from, to]) => from <= last && to >= start);
      const empty = compared.filter((account) => !spansIn(account, end).length);
      const all = empty.length === compared.length;
      // Only the days that are compared, and today is not over; on the first day of a range that is the day itself.
      const last = max(start, min(reachedDay(start, end, today, latestDay), addDays(today, -1)));
      const accounts = compared.filter((account) => all || coverageGaps(spansIn(account, last), start, last).length);
      if (all || accounts.length) viewedGap = { all, accounts, empty };
    }
    if (!viewedGap?.all && hasDays(coverage)) {
      const missing = [...coverage].flatMap(([account, spans]) => coverageGaps(spans, previousStart, previousEnd).map(([lo, hi]) => ({ account, start: lo, end: hi })));
      previousPeriod = {
        range: { start: previousStart, end: previousEnd },
        summary: summary(inDays(rows, previousStart, previousEnd)),
        partial: missing.length > 0,
        missing,
      };
    }
  } else {
    current = filterLines(model.lines, query);
  }

  const total = summary(current);
  const target = targetSnapshot(model, query, explicit, total.actual_commission, today);
  let trend = trendRows(current, groupBy);
  let trendCoverage = null;
  let rangeCover: RangeCoverage[] | null = null;
  if (start && end) {
    const { counted, spans, covered } = scopeCoverage(model, dated, scopeAccounts, start, min(end, addDays(today, -1)));
    rangeCover = rangeCoverage(dated, counted, covered, start, end, today);
    // Past a year a dense row per day costs too much, and an empty scope has nothing that could be "not imported".
    if (groupBy === "day" && daysBetween(start, end) + 1 <= DENSE_TREND_MAX_DAYS && scopeAccounts.length) {
      const neverImported = scopeAccounts.filter((account) => !counted.includes(account));
      trendCoverage = {
        estimated: true,
        basis: "order_date_span_per_import",
        never_imported: neverImported,
        accounts: counted.map((account) => ({ account, spans: spans.get(account)!.map(([lo, hi]) => ({ start: lo, end: hi })) })),
      };
      trend = withDailyTargets(denseDayTrend(trend, start, end, today, covered, counted), dailyTargetResolver(model.settings, accounts, statuses, explicit), neverImported);
    }
  }
  return {
    filters: { accounts: [...(accounts ?? [])], start: start ?? null, end: end ?? null, statuses: [...(statuses ?? [])], group_by: groupBy, top },
    summary: total,
    previous_period: previousPeriod,
    ...(viewedGap && { viewed_gap: viewedGap }),
    // Nor is there a pace to carry forward: no forecast rather than one of zero.
    target: target && viewedGap?.all ? { ...target, projected_month_end: null, projected_achievement: null } : target,
    trend,
    coverage: trendCoverage,
    status_breakdown: breakdown(current, "status"),
    account_breakdown: breakdown(current, "account"),
    products: dimension(current, "product", top, request.like_for_like),
    shops: dimension(current, "shop", top, request.like_for_like),
    content: dimension(current, "content", top),
    settlement: settlement(current, today),
    data_quality: dataQuality(model, current, accounts, rangeCover),
  };
}

// ---- Order hours ---------------------------------------------------------------------------------

/**
 * GET /api/v1/analytics/order-hours: orders and actual commission per weekday (Monday = 0) and hour of the order time,
 * which is the export's own local time as stored. An order sits in the cell of its earliest line time, so it counts once;
 * an order without any order date is no_time, never hour 0.
 */
export function orderHours(model: ReportModel, request: Request) {
  const { query } = scope(model, request);
  if (query.start && query.end && query.start > query.end) throw new ReportError(422, "start must not be after end");
  const { accounts, start, end, statuses } = query;
  const placed = new Map<string, string | null>();
  const lines = filterLines(model.lines, { accounts, start, end, statuses });
  for (const line of lines) {
    const key = actuals(line).order_key;
    const seen = placed.get(key);
    if (seen === undefined || (line.order_date !== null && (seen === null || line.order_date < seen))) placed.set(key, line.order_date);
  }
  const cells = Array.from({ length: 7 * 24 }, (_, index) => ({ weekday: Math.floor(index / 24), hour: index % 24, orders: 0, actual_commission: 0 }));
  const noTime = { orders: 0, actual_commission: 0 };
  const noTimeKeys = new Set<string>();
  for (const [key, when] of placed) {
    if (when !== null) cells[weekday(when.slice(0, 10)) * 24 + +when.slice(11, 13)].orders++;
    else noTimeKeys.add(key);
  }
  noTime.orders = noTimeKeys.size;
  for (const line of lines) {
    const a = actuals(line);
    const when = placed.get(a.order_key)!;
    if (when === null) noTime.actual_commission += a.actual_commission;
    else cells[weekday(when.slice(0, 10)) * 24 + +when.slice(11, 13)].actual_commission += a.actual_commission;
  }
  return {
    filters: { accounts: [...(accounts ?? [])], start: start ?? null, end: end ?? null, statuses: [...(statuses ?? [])] },
    cells,
    no_time: noTime,
    orders: cells.reduce((sum, cell) => sum + cell.orders, 0) + noTime.orders,
    actual_commission: cells.reduce((sum, cell) => sum + cell.actual_commission, 0) + noTime.actual_commission,
  };
}
