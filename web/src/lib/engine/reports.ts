// The table and KPI reports of affiliate_report/reports.py as pure functions of a ReportModel, answering with the JSON
// the legacy endpoints sent (web/src/lib/api.ts types). The names say which endpoint a function stands for. The analytics
// endpoint and the order-hours heatmap are in analytics.ts. Python's pandas NA is null here; counts and money are exact
// integers, rates are plain float divisions (the oracle compares them within 1e-9).
import {
  ReportError,
  actuals,
  activeAccountCodes,
  compareText,
  daysBetween,
  daysInMonth,
  dailyTargetResolver,
  day,
  filterLines,
  isoformat,
  namesAccounts,
  resolveAccounts,
  idFilter,
  parseDateRange,
  splitList,
  utcIsoformat,
  type Line,
  type Query,
  type ReportModel,
} from "./report-model.ts";

export const ORDER_ID_COPY_LIMIT = 500;

/** The query string of the report endpoints; `account` values are raw (comma separated, any case). */
export interface Request {
  account?: readonly string[] | null;
  status?: readonly string[] | null;
  start?: string | null;
  end?: string | null;
  search?: string | null;
  product_id?: readonly string[] | null;
  shop_id?: readonly string[] | null;
}

/** The arguments every endpoint derives from the query string. */
export function scope(model: ReportModel, request: Request, tableFilters = false) {
  // FastAPI checks the parameters before the route runs, so a bad date answers before an unknown account does.
  const { start, end } = parseDateRange(request.start, request.end);
  const query: Query = {
    accounts: resolveAccounts(model.settings, request.account),
    start,
    end,
    statuses: splitList(request.status),
    // Only the orders table and its id list take these; the other endpoints ignore them, so they are never validated either.
    ...(tableFilters ? { search: request.search ?? null, productIds: idFilter(request.product_id), shopIds: idFilter(request.shop_id) } : {}),
  };
  return { query, explicit: namesAccounts(request.account) };
}

// ---- Data range ----------------------------------------------------------------------------------

export interface DataRange {
  first_order_date: string | null;
  last_order_date: string | null;
}

/** reports.data_range: first and last order day of the current rows for the scope, ignoring the date filter. */
export function dataRange(model: ReportModel, query: Query): DataRange {
  let first: string | null = null;
  let last: string | null = null;
  for (const line of filterLines(model.lines, { ...query, start: null, end: null })) {
    const when = day(line.order_date);
    if (when === null) continue;
    if (first === null || when < first) first = when;
    if (last === null || when > last) last = when;
  }
  return { first_order_date: first, last_order_date: last };
}

/** Months (YYYY-MM) with at least one order for the accounts, oldest first. Not part of the Python oracle. */
export function orderMonths(model: ReportModel, accounts: readonly string[]): string[] {
  const months = new Set<string>();
  for (const line of filterLines(model.lines, { accounts })) if (line.day !== null) months.add(line.day.slice(0, 7));
  return [...months].sort();
}

// ---- Overview and daily report -------------------------------------------------------------------

export interface OverviewRow {
  account: string;
  orders: number;
  order_lines: number;
  gmv: number;
  units_sold: number;
  units_refunded: number;
  initial_commission: number;
  cancelled_gmv: number;
  cancelled_commission: number;
  actual_gmv: number;
  actual_commission: number;
  final_received: number;
}

const blankOverview = (account: string): OverviewRow => ({
  account, orders: 0, order_lines: 0, gmv: 0, units_sold: 0, units_refunded: 0, initial_commission: 0,
  cancelled_gmv: 0, cancelled_commission: 0, actual_gmv: 0, actual_commission: 0, final_received: 0,
});

/** reports.overview: one row per account with data, sorted by account, then the ALL row. No rows when nothing matches. */
export function overviewRows(model: ReportModel, query: Query): OverviewRow[] {
  const lines = filterLines(model.lines, { ...query, search: null, productIds: null, shopIds: null });
  if (!lines.length) return [];
  const rows = new Map<string, OverviewRow>();
  const orderIds = new Map<string, Set<string>>();
  for (const line of lines) {
    const row = rows.get(line.account) ?? blankOverview(line.account);
    rows.set(line.account, row);
    const { ineligible } = actuals(line);
    row.order_lines++;
    row.gmv += line.gmv;
    row.units_sold += line.units_sold;
    row.units_refunded += line.units_refunded;
    row.initial_commission += line.estimated_commission;
    if (ineligible) {
      row.cancelled_gmv += line.gmv;
      row.cancelled_commission += line.estimated_commission;
    }
    row.final_received += line.final_received ?? 0;
    if (line.order_id !== null) {
      const ids = orderIds.get(line.account) ?? new Set<string>();
      orderIds.set(line.account, ids.add(line.order_id));
    }
  }
  const result = [...rows.values()].sort((a, b) => compareText(a.account, b.account));
  const total = blankOverview("ALL");
  for (const row of result) {
    row.orders = orderIds.get(row.account)?.size ?? 0;
    row.actual_gmv = row.gmv - row.cancelled_gmv;
    row.actual_commission = row.initial_commission - row.cancelled_commission;
    for (const key of Object.keys(total) as (keyof OverviewRow)[]) {
      if (key !== "account") (total[key] as number) += row[key] as number;
    }
  }
  return [...result, total];
}

/** GET /api/v1/overview */
export function overview(model: ReportModel, request: Request) {
  const { query } = scope(model, request);
  const items = overviewRows(model, query);
  // Only an empty scope needs to say where the data is.
  return { items, count: items.length, data_range: items.length ? null : dataRange(model, { accounts: query.accounts, statuses: query.statuses }) };
}

export interface DailyRow {
  day: string;
  account: string;
  orders: number;
  order_lines: number;
  gross_gmv: number;
  units_sold: number;
  units_refunded: number;
  initial_commission: number;
  cancelled_rows: number;
  cancelled_gmv: number;
  cancelled_commission: number;
  actual_gmv: number;
  actual_commission: number;
  final_received: number;
  daily_target: number | null;
  target_achievement: number | null;
}

type DailyTotals = Omit<DailyRow, "day" | "account" | "orders" | "daily_target" | "target_achievement"> & { keys: Set<string> };

const blankDaily = (): DailyTotals => ({
  keys: new Set(), order_lines: 0, gross_gmv: 0, units_sold: 0, units_refunded: 0, initial_commission: 0, cancelled_rows: 0,
  cancelled_gmv: 0, cancelled_commission: 0, actual_gmv: 0, actual_commission: 0, final_received: 0,
});

/** reports.daily_report: one row per day and account plus an ALL row per day, newest day first, then by account. */
export function dailyRows(model: ReportModel, query: Query, explicit = false): DailyRow[] {
  const found = new Map<string, { day: string; account: string; totals: DailyTotals }>();
  const bucket = (when: string, account: string) => {
    const id = `${when}\0${account}`;
    let entry = found.get(id);
    if (!entry) found.set(id, (entry = { day: when, account, totals: blankDaily() }));
    return entry.totals;
  };
  for (const line of filterLines(model.lines, { ...query, search: null, productIds: null, shopIds: null })) {
    const when = day(line.order_date);
    if (when === null) continue;
    const a = actuals(line);
    for (const totals of [bucket(when, line.account), bucket(when, "ALL")]) {
      totals.keys.add(a.order_key);
      totals.order_lines++;
      totals.gross_gmv += line.gmv;
      totals.units_sold += line.units_sold;
      totals.units_refunded += line.units_refunded;
      totals.initial_commission += line.estimated_commission;
      if (a.ineligible) {
        totals.cancelled_rows++;
        totals.cancelled_gmv += line.gmv;
        totals.cancelled_commission += line.estimated_commission;
      }
      totals.actual_gmv += a.actual_gmv;
      totals.actual_commission += a.actual_commission;
      totals.final_received += a.received;
    }
  }
  const target = dailyTargetResolver(model.settings, query.accounts, query.statuses, explicit);
  return [...found.values()]
    .map(({ day: when, account, totals: { keys, ...totals } }): DailyRow => {
      const daily_target = target(account, when.slice(0, 7));
      return {
        day: when, account, orders: keys.size, ...totals, daily_target,
        target_achievement: daily_target !== null && daily_target > 0 ? totals.actual_commission / daily_target : null,
      };
    })
    .sort((a, b) => compareText(b.day, a.day) || compareText(a.account, b.account));
}

/** GET /api/v1/daily */
export function daily(model: ReportModel, request: Request) {
  const { query, explicit } = scope(model, request);
  const items = dailyRows(model, query, explicit);
  return { items, count: items.length };
}

// ---- Orders --------------------------------------------------------------------------------------

export interface OrderListRow {
  business_key: string;
  account: string;
  order_id: string | null;
  sku_id: string | null;
  product_id: string | null;
  product_name: string | null;
  shop_id: string | null;
  shop_name: string | null;
  content_type: string | null;
  content_id: string | null;
  order_type: string | null;
  commission_type: string | null;
  currency: string | null;
  status: string;
  order_date: string | null;
  settlement_date: string | null;
  gmv: number;
  actual_gmv: number;
  units_sold: number;
  units_refunded: number;
  estimated_commission: number;
  actual_commission: number;
  final_received: number | null;
  version: number;
  created_at: string;
}

const SORT_COLUMNS = [
  "account", "order_id", "sku_id", "product_name", "shop_name", "status", "order_date", "units_sold", "units_refunded",
  "gmv", "estimated_commission", "final_received",
] as const;
type SortColumn = (typeof SORT_COLUMNS)[number];

type Sortable = string | number | null;
/** Ascending order with NULLs last, as `.asc().nulls_last()`; `sign` -1 turns a non-null comparison around (desc). */
function compareNullsLast(a: Sortable, b: Sortable, sign: 1 | -1): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return sign * (typeof a === "number" ? a - (b as number) : compareText(a, b as string));
}

/** reports._order_by: the default newest first, or one column with the line id as the paging tie-break. */
function orderComparator(sort: string | null | undefined, direction: string): (a: Line, b: Line) => number {
  if (!sort) {
    // The legacy query leaves full ties unordered (SQLite settles them per filter); the engine pins them by account, then line id.
    return (a, b) =>
      compareNullsLast(a.order_date, b.order_date, -1) || compareNullsLast(a.order_id, b.order_id, 1) ||
      compareNullsLast(a.sku_id, b.sku_id, 1) || compareText(a.account, b.account) || a.id - b.id;
  }
  if (!(SORT_COLUMNS as readonly string[]).includes(sort)) {
    throw new ReportError(422, `sort phải là một trong: ${[...SORT_COLUMNS].sort().join(", ")}`);
  }
  const column = sort as SortColumn;
  const sign = direction === "desc" ? -1 : 1;
  return (a, b) => compareNullsLast(a[column], b[column], sign) || a.id - b.id;
}

export function orderItem(line: Line): OrderListRow {
  const a = actuals(line);
  return {
    business_key: line.business_key, account: line.account, order_id: line.order_id, sku_id: line.sku_id,
    product_id: line.product_id, product_name: line.product_name, shop_id: line.shop_id, shop_name: line.shop_name,
    content_type: line.content_type, content_id: line.content_id, order_type: line.order_type,
    commission_type: line.commission_type, currency: line.currency, status: line.status,
    order_date: isoformat(line.order_date), settlement_date: isoformat(line.settlement_date), gmv: line.gmv,
    actual_gmv: a.actual_gmv, units_sold: line.units_sold, units_refunded: line.units_refunded,
    estimated_commission: line.estimated_commission, actual_commission: a.actual_commission,
    final_received: line.final_received, version: line.version, created_at: line.created_at,
  };
}

/** reports.order_totals: totals of every filtered line, not one page. */
export function orderTotals(lines: readonly Line[]) {
  const totals = { actual_commission: 0, actual_gmv: 0, units_sold: 0, ineligible_lines: 0 };
  for (const line of lines) {
    const a = actuals(line);
    totals.actual_commission += a.actual_commission;
    totals.actual_gmv += a.actual_gmv;
    totals.units_sold += line.units_sold;
    if (a.ineligible) totals.ineligible_lines++;
  }
  return totals;
}

export interface OrdersRequest extends Request {
  limit?: number;
  offset?: number;
  sort?: string | null;
  direction?: "asc" | "desc";
}

/** The sorted lines of the filtered scope (every line when `limit` is null, as the Excel export reads them). */
export function orderLines(model: ReportModel, query: Query, sort?: string | null, direction = "desc"): Line[] {
  return filterLines(model.lines, query).sort(orderComparator(sort, direction));
}

/** GET /api/v1/orders */
export function orders(model: ReportModel, request: OrdersRequest) {
  const { limit = 100, offset = 0, sort = null, direction = "desc" } = request;
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new ReportError(422, "limit must be between 1 and 1000");
  if (!Number.isInteger(offset) || offset < 0) throw new ReportError(422, "offset must not be negative");
  if (direction !== "asc" && direction !== "desc") throw new ReportError(422, "direction must be asc or desc");
  const { query } = scope(model, request, true);
  const filtered = filterLines(model.lines, query);
  const items = filtered.sort(orderComparator(sort, direction)).slice(offset, offset + limit).map(orderItem);
  const total = filtered.length;
  return {
    items,
    count: items.length,
    total,
    limit,
    offset,
    // Only an empty scope needs to say where the data is.
    data_range: total ? null : dataRange(model, query),
    totals: orderTotals(filtered),
  };
}

/** GET /api/v1/orders/ids: distinct order ids of the filtered lines, newest order first, at most 500. */
export function orderIds(model: ReportModel, request: Request) {
  const { query } = scope(model, request, true);
  const newest = new Map<string, string | null>();
  for (const line of filterLines(model.lines, query)) {
    if (line.order_id === null || line.order_id === "") continue;
    const seen = newest.get(line.order_id);
    if (seen === undefined || (line.order_date !== null && (seen === null || line.order_date > seen))) newest.set(line.order_id, line.order_date);
  }
  const ids = [...newest]
    .sort(([a, x], [b, y]) => {
      if (x === null || y === null) return x === y ? compareText(a, b) : x === null ? 1 : -1;
      return compareText(y, x) || compareText(a, b);
    })
    .slice(0, ORDER_ID_COPY_LIMIT)
    .map(([id]) => id);
  return { ids, total: newest.size, limit: ORDER_ID_COPY_LIMIT };
}

// ---- Import history ------------------------------------------------------------------------------

export interface ImportHistoryItem {
  /** The legacy autoincrement id: the batch's place in the replay, 1..n. */
  id: number;
  /** The batch id the manifest and the fold know. */
  batch_id: string;
  filename: string;
  account: string;
  uploaded_by_label: string | null;
  inserted: number;
  updated: number;
  unchanged: number;
  rejected: number;
  created_at: string;
}

/** GET /api/v1/imports: the newest imports of the scope, `created_at` with its UTC offset (reports.utc_isoformat). */
export function importHistory(model: ReportModel, request: { account?: readonly string[] | null; limit?: number }) {
  const { limit = 10 } = request;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ReportError(422, "limit must be between 1 and 100");
  const accounts = new Set(resolveAccounts(model.settings, request.account));
  const items = model.batches
    .filter((batch) => accounts.has(batch.account))
    .sort((a, b) => Math.floor(b.order / 1000) - Math.floor(a.order / 1000) || b.rank - a.rank)
    .slice(0, limit)
    .map((batch): ImportHistoryItem => ({
      id: batch.rank,
      batch_id: batch.id,
      filename: batch.filename,
      account: batch.account,
      uploaded_by_label: batch.uploadedByLabel,
      ...batch.stats,
      created_at: utcIsoformat(batch.order)!,
    }));
  return { items, count: items.length, limit };
}

// ---- Monthly KPI ---------------------------------------------------------------------------------

export interface MonthlyKpiRow {
  month: string;
  account: string;
  daily_target: number | null;
  days_in_scope: number;
  monthly_target: number | null;
  actual_commission: number | null;
  gap: number | null;
  target_achievement: number | null;
  combined_commission: number | null;
  combined_gap: number | null;
  combined_target_achievement: number | null;
  ineligible_commission: number | null;
  ineligible_rate: number | null;
  order_lines: number;
}

const minus = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);
const ratio = (numerator: number | null, denominator: number | null) =>
  numerator === null || denominator === null || !(denominator > 0) ? null : numerator / denominator;

/** reports.monthly_kpi: targets joined with the actual commission per month and account, plus the combined ALL row. */
export function monthlyKpiRows(model: ReportModel, query: Query, explicit = false): MonthlyKpiRow[] {
  const { settings } = model;
  const { start, end } = query;
  const statuses = query.statuses?.length ? query.statuses : null;
  const active = activeAccountCodes(settings);
  const selected = [...(query.accounts ?? active)];
  const fullScope = new Set(selected).size === new Set(active).size && selected.every((code) => active.includes(code));
  const targetAccounts = statuses ? [] : [...new Set([...selected, ...(fullScope ? ["ALL"] : [])])];

  const planned = new Map<string, { month: string; account: string; daily_target: number | null }>();
  const addPlanned = (month: string, account: string, daily_target: number | null) => planned.set(`${month}\0${account}`, { month, account, daily_target });
  for (const account of targetAccounts) {
    for (const [monthKey, { value }] of Object.entries(settings.targets[account] ?? {})) addPlanned(`${monthKey}-01`, account, value);
  }
  // One named account may read its own target instead of the ALL target (dailyTargetResolver).
  const subset = (!fullScope || (explicit && selected.length === 1)) && !statuses;
  const scopeTarget = subset ? dailyTargetResolver(settings, selected, query.statuses, explicit) : null;
  const subsetTarget = (month: string) => scopeTarget!("ALL", month.slice(0, 7));
  if (scopeTarget) {
    // A month where every selected account has a target but none has an order still gets its combined row.
    const months = [...new Set([...planned.values()].map((row) => row.month))].sort().filter((month) => subsetTarget(month) !== null);
    for (const [id, row] of planned) if (row.account === "ALL") planned.delete(id);
    for (const month of months) addPlanned(month, "ALL", null);
  }

  const merged = new Map<string, MonthlyKpiRow>();
  const row = (month: string, account: string) => {
    const id = `${month}\0${account}`;
    let found = merged.get(id);
    if (!found) {
      found = {
        month, account, daily_target: null, days_in_scope: 0, monthly_target: null, actual_commission: null, gap: null,
        target_achievement: null, combined_commission: null, combined_gap: null, combined_target_achievement: null,
        ineligible_commission: null, ineligible_rate: null, order_lines: 0,
      };
      merged.set(id, found);
    }
    return found;
  };
  for (const { month, account, daily_target } of planned.values()) row(month, account).daily_target = daily_target;
  for (const line of filterLines(model.lines, { ...query, search: null, productIds: null, shopIds: null })) {
    if (line.order_date === null) continue;
    const month = `${line.order_date.slice(0, 7)}-01`;
    const a = actuals(line);
    for (const target of [row(month, line.account), row(month, "ALL")]) {
      target.actual_commission = (target.actual_commission ?? 0) + a.actual_commission;
      target.combined_commission = (target.combined_commission ?? 0) + line.estimated_commission;
      target.order_lines++;
    }
  }

  const monthStart = start ? `${start.slice(0, 7)}-01` : null;
  const monthEnd = end ? `${end.slice(0, 7)}-01` : null;
  const result = [...merged.values()].filter((item) => (!monthStart || item.month >= monthStart) && (!monthEnd || item.month <= monthEnd));
  for (const item of result) {
    const lower = start && start > item.month ? start : item.month;
    const monthLast = `${item.month.slice(0, 8)}${String(daysInMonth(+item.month.slice(0, 4), +item.month.slice(5, 7))).padStart(2, "0")}`;
    const upper = end && end < monthLast ? end : monthLast;
    item.days_in_scope = Math.max(daysBetween(lower, upper) + 1, 0);
    if (statuses) item.daily_target = null;
    else if (scopeTarget && item.account === "ALL") item.daily_target = subsetTarget(item.month);
    item.monthly_target = item.daily_target === null ? null : item.daily_target * item.days_in_scope;
    item.gap = minus(item.actual_commission, item.monthly_target);
    item.target_achievement = ratio(item.actual_commission, item.monthly_target);
    item.combined_gap = minus(item.combined_commission, item.monthly_target);
    item.combined_target_achievement = ratio(item.combined_commission, item.monthly_target);
    item.ineligible_commission = minus(item.combined_commission, item.actual_commission);
    item.ineligible_rate = ratio(item.ineligible_commission, item.combined_commission);
  }
  return result.sort((a, b) => compareText(a.month, b.month) || compareText(a.account, b.account));
}

const sumOrNull = (values: readonly (number | null)[]) => {
  const present = values.filter((value): value is number => value !== null);
  return present.length ? present.reduce((sum, value) => sum + value, 0) : null;
};

/**
 * reports.collapse_kpi_to_scope: one row per account for the whole viewed range. The target of the range is the sum of
 * each month's daily target times its days, and unknown when any month of the range lacks one.
 */
export function collapseKpiToScope(rows: readonly MonthlyKpiRow[], start?: string | null, end?: string | null): MonthlyKpiRow[] {
  const scopeDays = start && end ? daysBetween(start, end) + 1 : null;
  const groups = new Map<string, MonthlyKpiRow[]>();
  for (const item of rows) groups.set(item.account, [...(groups.get(item.account) ?? []), item]);
  return [...groups]
    .sort(([a], [b]) => compareText(a, b))
    .map(([account, group]) => {
      const days = group.reduce((sum, item) => sum + item.days_in_scope, 0);
      // A month with neither a target nor an order has no row at all, so count the days too.
      const missingMonth = scopeDays !== null && days < scopeDays;
      const targets = group.map((item) => item.monthly_target);
      const monthlyTarget = missingMonth || targets.includes(null) ? null : (targets as number[]).reduce((sum, value) => sum + value, 0);
      const dailyValues = [...new Set(group.map((item) => item.daily_target).filter((value) => value !== null))];
      const actual = sumOrNull(group.map((item) => item.actual_commission));
      const combined = sumOrNull(group.map((item) => item.combined_commission));
      const hasTarget = monthlyTarget !== null && monthlyTarget > 0;
      const ineligible = actual === null || combined === null ? null : combined - actual;
      return {
        month: group.map((item) => item.month).sort()[0],
        account,
        // The daily target only means something when every month of the range sets the same one.
        daily_target: dailyValues.length === 1 && group.every((item) => item.daily_target !== null) ? dailyValues[0] : null,
        days_in_scope: days,
        monthly_target: monthlyTarget,
        actual_commission: actual,
        gap: actual === null || monthlyTarget === null ? null : actual - monthlyTarget,
        target_achievement: hasTarget && actual !== null ? actual / monthlyTarget : null,
        combined_commission: combined,
        combined_gap: combined === null || monthlyTarget === null ? null : combined - monthlyTarget,
        combined_target_achievement: hasTarget && combined !== null ? combined / monthlyTarget : null,
        ineligible_commission: ineligible,
        ineligible_rate: ineligible !== null && combined ? ineligible / combined! : null,
        order_lines: group.reduce((sum, item) => sum + item.order_lines, 0),
      };
    });
}

/** GET /api/v1/monthly-kpi */
export function monthlyKpi(model: ReportModel, request: Request & { month?: string | null }) {
  if (request.month && !/^\d{4}-\d{2}$/.test(request.month)) throw new ReportError(422, "month must use YYYY-MM");
  const { query, explicit } = scope(model, request);
  let rows = monthlyKpiRows(model, query, explicit);
  if (request.month) rows = rows.filter((item) => item.month.slice(0, 7) === request.month);
  // An explicit month narrows the rows on purpose, so only an unfiltered range is checked for missing months.
  const items = collapseKpiToScope(rows, request.month ? null : query.start, request.month ? null : query.end);
  return { items, count: items.length };
}

// ---- Excel exports -------------------------------------------------------------------------------

/** What an Excel export holds: one sheet, a header row and the data rows. Date columns carry "YYYY-MM-DD HH:MM:SS" text. */
export interface SheetData {
  name: string;
  columns: string[];
  rows: (string | number | null)[][];
  dateColumns: string[];
  /** Sums and notes after the data: the last rows of `rows`, kept out of the filter. */
  footerRows?: number;
}

/** reports.ORDER_EXPORT_COLUMNS: the order list without the internal business key. */
export const ORDER_EXPORT_COLUMNS = [
  "account", "order_id", "sku_id", "product_id", "product_name", "shop_id", "shop_name", "content_type", "content_id",
  "order_type", "commission_type", "currency", "status", "order_date", "settlement_date", "gmv", "actual_gmv", "units_sold",
  "units_refunded", "estimated_commission", "actual_commission", "final_received", "version", "created_at",
] as const;

const ORDER_DATE_COLUMNS = ["order_date", "settlement_date", "created_at"];
const sheetStamp = (value: string | null) => (value === null ? null : value.replace("T", " ").slice(0, 19));

/** GET /api/v1/orders/export.xlsx: every filtered line in the default order, sheet "Orders". */
export function ordersSheet(model: ReportModel, request: Request): SheetData {
  const { query } = scope(model, request, true);
  const rows = orderLines(model, query).map((line) => {
    const item = orderItem(line) as unknown as Record<string, string | number | null>;
    return ORDER_EXPORT_COLUMNS.map((column) => (ORDER_DATE_COLUMNS.includes(column) ? sheetStamp(item[column] as string | null) : item[column]));
  });
  return { name: "Orders", columns: [...ORDER_EXPORT_COLUMNS], rows, dateColumns: ORDER_DATE_COLUMNS };
}

const DAILY_METRICS = [
  ["units_sold", "Số lượng bán"],
  ["gross_gmv", "Tổng DT"],
  ["initial_commission", "Tổng HH ban đầu"],
  ["cancelled_gmv", "DT huỷ"],
  ["cancelled_commission", "HH huỷ"],
  ["actual_gmv", "DT thực tế"],
  ["actual_commission", "HH thực tế"],
] as const;

/** reports.sheets_output: one row per calendar day of the range, a block of metrics per account, then the totals and the KPI. */
export function dailySheet(model: ReportModel, request: Request): SheetData {
  const { query, explicit } = scope(model, request);
  const active = activeAccountCodes(model.settings);
  const accounts = query.accounts ? [...query.accounts] : active;
  const columns = ["Ngày", ...accounts.flatMap((account) => DAILY_METRICS.map(([, label]) => `${account} - ${label}`)), "Tổng DT thực tế", "Tổng HH thực tế", "KPI/ngày", "% đạt KPI"];
  const found = dailyRows(model, query, explicit);
  const days = found.map((row) => row.day).sort();
  const first = query.start ?? days[0] ?? null;
  const last = query.end ?? days.at(-1) ?? null;
  const empty: SheetData = { name: "Daily report", columns, rows: [], dateColumns: [] };
  if (first === null || last === null || first > last) return empty;

  const byDay = new Map(found.map((row) => [`${row.day}\0${row.account}`, row]));
  const wantsKpi = accounts.length === active.length && accounts.every((account) => active.includes(account)) && !query.statuses?.length;
  const target = wantsKpi ? dailyTargetResolver(model.settings, query.accounts, query.statuses, explicit) : null;
  const rows: SheetData["rows"] = [];
  for (let at = Date.parse(`${first}T00:00:00Z`); at <= Date.parse(`${last}T00:00:00Z`); at += 86_400_000) {
    const when = new Date(at).toISOString().slice(0, 10);
    const total = byDay.get(`${when}\0ALL`);
    const kpi = target ? target("ALL", when.slice(0, 7)) : null;
    const commission = total?.actual_commission ?? 0;
    rows.push([
      when,
      ...accounts.flatMap((account) => DAILY_METRICS.map(([metric]) => byDay.get(`${when}\0${account}`)?.[metric] ?? 0)),
      total?.actual_gmv ?? 0,
      commission,
      kpi,
      kpi !== null && kpi > 0 ? commission / kpi : null,
    ]);
  }
  return { ...empty, rows };
}
