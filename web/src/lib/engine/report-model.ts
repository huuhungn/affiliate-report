// The input of every report: the fold's current lines plus the batch list and the settings, all plain data, and the
// shared filters and date helpers of affiliate_report/reports.py. Nothing here reads the machine clock or time zone:
// order dates are naive "YYYY-MM-DD HH:MM:SS" strings (as the export wrote them) and "today" is a parameter.
import { fold, type FoldInput, type FoldResult, type OrderRow } from "./fold.ts";
import { pyStrip } from "./parser.ts";

/** A request the legacy API answered with an HTTP error; the same status and `detail` (the text, or FastAPI's list of errors). */
export class ReportError extends Error {
  readonly status: number;
  readonly detail: unknown;
  constructor(status: number, message: string, detail: unknown = message) {
    super(message);
    this.name = "ReportError";
    this.status = status;
    this.detail = detail;
  }
}

export interface AccountSetting {
  displayName: string;
  displayOrder: number;
  active: boolean;
}

/** `meta/settings` as the reports read it: `accounts.<code>` and `targets.<account>.<yyyy-mm> = {value, at}`. */
export interface ReportSettings {
  accounts: Readonly<Record<string, AccountSetting>>;
  /** Account code (or "ALL" for the whole scope) -> "YYYY-MM" -> daily commission target. */
  targets: Readonly<Record<string, Readonly<Record<string, { value: number; at?: number }>>>>;
}

/** What the manifest Entry of a committed or compacted batch knows; `order` is its `importedAt` in epoch ms. */
export interface BatchMeta {
  id: string;
  account: string;
  filename: string;
  order: number;
  stats: { inserted: number; updated: number; unchanged: number; rejected: number };
  uploadedByLabel: string | null;
}

/** A current order line as the SQL table `order_line_versions` holds it. */
export interface Line extends OrderRow {
  /** Creation ordinal over every version of the replay: the table's autoincrement id, the sort tie-break. */
  id: number;
  account: string;
  /** Dense ordinal of this version among the versions of its key. */
  version: number;
  /** Naive UTC "YYYY-MM-DDTHH:MM:SS" of the import that introduced this version. */
  created_at: string;
  /** The order day of `order_date`, cut once. */
  day: string | null;
  // reports._with_actuals, computed once because the reports sum these over and over.
  ineligible: boolean;
  actual_gmv: number;
  actual_commission: number;
  /** `final_received`, 0 where there is none. */
  received: number;
  /** "<account>|<order id>": lines of one order share it. */
  order_key: string;
  /** A dense number per distinct `order_key` of the model, to count orders without hashing strings. */
  order_no: number;
}

export interface BatchRow extends BatchMeta {
  /** 1..n in replay order: the legacy autoincrement `import_batches.id`. */
  rank: number;
}

/** First and last order day of the current rows a batch's file carries (reports._batch_spans). */
export interface BatchSpan {
  account: string;
  first: string;
  last: string;
}

export interface ReportModel {
  lines: readonly Line[];
  batches: readonly BatchRow[];
  settings: ReportSettings;
  spans(): readonly BatchSpan[];
}

/** Naive UTC datetime of an import time, whole seconds, in the ISO form pandas prints. */
export const naiveUtc = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 19);

export function buildReportModel(
  input: FoldInput,
  metas: readonly BatchMeta[],
  settings: ReportSettings,
  result: FoldResult = fold(input),
): ReportModel {
  const meta = new Map(metas.map((batch) => [batch.id, batch]));
  const batches: BatchRow[] = [];
  const lines: Line[] = [];
  let id = 0;
  const orderNo = new Map<string, number>();
  for (const [batchId, versions] of result.introduced) {
    const batch = meta.get(batchId);
    if (!batch) throw new Error(`batch ${batchId} has no manifest entry`);
    batches.push({ ...batch, rank: batches.length + 1 });
    const created = naiveUtc(batch.order);
    for (const version of versions) {
      id++;
      if (version.isCurrent) {
        const row = version.row;
        const account = row.business_key.split("|")[0];
        const ineligible = row.status === "ineligible";
        const orderKey = `${account}|${row.order_id ?? ""}`;
        let order_no = orderNo.get(orderKey);
        if (order_no === undefined) orderNo.set(orderKey, (order_no = orderNo.size));
        lines.push({
          ...row,
          id,
          account,
          version: version.version,
          created_at: created,
          day: day(row.order_date),
          ineligible,
          actual_gmv: ineligible ? 0 : row.gmv,
          actual_commission: ineligible ? 0 : row.estimated_commission,
          received: row.final_received ?? 0,
          order_key: orderKey,
          order_no,
        });
      }
    }
  }
  let spans: readonly BatchSpan[] | undefined;
  return {
    lines,
    batches,
    settings,
    spans() {
      if (!spans) {
        const dayOf = new Map(lines.map((line) => [line.business_key, day(line.order_date)]));
        const found: BatchSpan[] = [];
        for (const batch of result.expanded) {
          let first: string | null = null;
          let last: string | null = null;
          for (const { business_key } of batch.rows) {
            const when = dayOf.get(business_key);
            if (!when) continue;
            if (first === null || when < first) first = when;
            if (last === null || when > last) last = when;
          }
          if (first !== null && last !== null) found.push({ account: meta.get(batch.id)!.account, first, last });
        }
        spans = found;
      }
      return spans;
    },
  };
}

// ---- Dates and numbers ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;

export const day = (value: string | null): string | null => (value === null ? null : value.slice(0, 10));
/** Date.UTC reads the years 0-99 as 1900-1999; setUTCFullYear does not, and Python dates run from year 1. */
function utcMs(year: number, month: number, dayOfMonth: number, hour = 0, minute = 0, second = 0): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, dayOfMonth);
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime();
}
export const dayNumber = (iso: string) => utcMs(+iso.slice(0, 4), +iso.slice(5, 7), +iso.slice(8, 10)) / DAY_MS;
export const fromDayNumber = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => fromDayNumber(dayNumber(iso) + n);
/** Whole days from `from` to `to` (to - from), as timedelta.days of two dates. */
export const daysBetween = (from: string, to: string) => dayNumber(to) - dayNumber(from);
/** Monday = 0, as pandas day_of_week. */
export const weekday = (iso: string) => (((dayNumber(iso) + 3) % 7) + 7) % 7;
export const daysInMonth = (year: number, month: number) => new Date(utcMs(year, month + 1, 0)).getUTCDate();
/** Epoch ms of a naive "YYYY-MM-DD HH:MM:SS" read as UTC: only differences of two such values are used. */
export const instant = (value: string) =>
  utcMs(+value.slice(0, 4), +value.slice(5, 7), +value.slice(8, 10), +value.slice(11, 13), +value.slice(14, 16), +value.slice(17, 19));
/** pandas Timestamp.isoformat() of a stored order or settlement time. */
export const isoformat = (value: string | null) => (value === null ? null : value.replace(" ", "T"));

/** Python round(): halves go to the even integer. */
export function pyRound(value: number): number {
  const floor = Math.floor(value);
  const rest = value - floor;
  return rest < 0.5 ? floor : rest > 0.5 ? floor + 1 : floor % 2 === 0 ? floor : floor + 1;
}

export const safeRate = (numerator: number, denominator: number): number | null => (denominator ? numerator / denominator : null);

/** statistics.median of integers. */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** reports.utc_isoformat of a stored import time: naive UTC read as UTC, whole seconds. */
export const utcIsoformat = (ms: number | null): string | null => (ms === null ? null : `${naiveUtc(ms)}+00:00`);

/** `a < b ? -1 : ...` on strings; shortcut: UTF-16 order, SQLite compares UTF-8 bytes (differs only for astral characters). */
export const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// ---- Scope and filters ---------------------------------------------------------------------------

/** What FastAPI/pydantic put in `detail` for one query parameter that is not a date. */
interface DateIssue {
  type: string;
  loc: ["query", string];
  msg: string;
  input: string;
  ctx?: { error: string };
}

const issue = (name: string, input: string, type: string, error: string | null, msg?: string): DateIssue => ({
  type,
  loc: ["query", name],
  msg: msg ?? `Input should be a valid date or datetime, ${error}`,
  input,
  ...(error === null ? {} : { ctx: { error } }),
});

const isLeap = (year: number) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
const DIGITS = /^\d+$/;

/**
 * The `date` query parameters (start, end) as FastAPI reads them: ISO YYYY-MM-DD naming a real day (years 1-9999), or the
 * same day with a zero time. Anything else is a 422 with FastAPI's error item.
 *
 * shortcut: pydantic also takes a number of seconds as a timestamp (multiples of a day are exact dates) and its messages
 * for malformed text under a valid date prefix are only mirrored for the common cases; the status and shape always match.
 */
function dateIssue(name: string, text: string): DateIssue | null {
  const tooShort = () => issue(name, text, "date_from_datetime_parsing", "input is too short");
  if (/^-?\d+(\.\d+)?$/.test(text)) return issue(name, text, "date_from_datetime_inexact", null, "Datetimes provided to dates should have zero time - e.g. be exact dates");
  if (text.length < 10) return tooShort();
  const bad = (error: string) => issue(name, text, "date_from_datetime_parsing", error);
  if (!DIGITS.test(text.slice(0, 4))) return bad("invalid character in year");
  if (text[4] !== "-") return bad("invalid date separator, expected `-`");
  if (!DIGITS.test(text.slice(5, 7))) return bad("invalid character in month");
  if (text[7] !== "-") return bad("invalid date separator, expected `-`");
  if (!DIGITS.test(text.slice(8, 10))) return bad("invalid character in day");
  const year = +text.slice(0, 4);
  const month = +text.slice(5, 7);
  const dayOfMonth = +text.slice(8, 10);
  if (year === 0) return issue(name, text, "date_parsing", "year 0 is out of range", "Input should be a valid date in the format YYYY-MM-DD, year 0 is out of range");
  if (month < 1 || month > 12) return bad("month value is outside expected range of 1-12");
  if (dayOfMonth < 1 || dayOfMonth > [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]) return bad("day value is outside expected range");
  if (text.length === 10) return null;
  if (!"Tt_ ".includes(text[10])) return bad("invalid datetime separator, expected `T`, `t`, `_` or space");
  const time = /^(\d\d):(\d\d)(?::(\d\d)(?:\.(\d+))?)?$/.exec(text.slice(11));
  if (!time) return text.length === 11 ? tooShort() : bad("invalid character in hour");
  return +time[1] || +time[2] || +(time[3] ?? 0) || +(time[4] ?? 0)
    ? issue(name, text, "date_from_datetime_inexact", null, "Datetimes provided to dates should have zero time - e.g. be exact dates")
    : null;
}

/** The start and end parameters, `null` when absent; a 422 naming every bad one, as FastAPI answers. */
export function parseDateRange(start: string | null | undefined, end: string | null | undefined): { start: string | null; end: string | null } {
  const issues = ([["start", start], ["end", end]] as const).flatMap(([name, value]) => {
    const found = value === undefined || value === null ? null : dateIssue(name, value);
    return found ? [found] : [];
  });
  if (issues.length) throw new ReportError(422, issues[0].msg, issues);
  return { start: start ? start.slice(0, 10) : null, end: end ? end.slice(0, 10) : null };
}

export interface Query {
  /** The resolved account list (see resolveAccounts); null means every account. */
  accounts?: readonly string[] | null;
  start?: string | null;
  end?: string | null;
  statuses?: readonly string[] | null;
  search?: string | null;
  productIds?: readonly string[] | null;
  shopIds?: readonly string[] | null;
}

export function activeAccountCodes(settings: ReportSettings): string[] {
  return Object.entries(settings.accounts)
    .filter(([, account]) => account.active)
    .sort(([a, x], [b, y]) => x.displayOrder - y.displayOrder || compareText(a, b))
    .map(([code]) => code);
}

/** api.py `_list`: comma separated values, trimmed, blanks dropped; null when nothing is left. */
export function splitList(values: readonly string[] | null | undefined): string[] | null {
  const parts = (values ?? []).flatMap((value) => value.split(",")).map(pyStrip).filter(Boolean);
  return parts.length ? parts : null;
}

/** api.py `_names_accounts`: the request names accounts instead of asking for the whole permitted scope. */
export function namesAccounts(values: readonly string[] | null | undefined): boolean {
  const requested = splitList(values);
  return requested !== null && !requested.every((value) => value.toUpperCase() === "ALL");
}

/** api.py `permitted_accounts` for the owner: the accounts a request's `account` values select. */
export function resolveAccounts(settings: ReportSettings, requested: readonly string[] | null | undefined): string[] {
  const allowed = activeAccountCodes(settings);
  const list = splitList(requested);
  if (list === null) return allowed;
  const unique = [...new Set(list.map((account) => pyStrip(account).toUpperCase()))];
  if (unique.includes("ALL")) {
    if (unique.length !== 1) throw new ReportError(422, "ALL must be the only account filter");
    return allowed;
  }
  if (unique.some((account) => !allowed.includes(account))) throw new ReportError(403, "Account access denied");
  return unique;
}

export const MAX_ID_FILTERS = 20;
export const MAX_ID_LENGTH = 128;

/** api.py `_id_filter`: exact product or shop ids; blanks mean no filter, repeats count once, commas are part of an id. */
export function idFilter(values: readonly string[] | null | undefined): string[] | null {
  const ids = [...new Set((values ?? []).map(pyStrip).filter(Boolean))];
  if (!ids.length) return null;
  if (ids.length > MAX_ID_FILTERS || ids.some((id) => [...id].length > MAX_ID_LENGTH || id.includes("\0"))) {
    throw new ReportError(422, `Lọc theo mã nhận tối đa ${MAX_ID_FILTERS} mã, mỗi mã tối đa ${MAX_ID_LENGTH} ký tự.`);
  }
  return ids;
}

// db.py registers Python's str.lower() as SQLite's lower(), so a search folds every script like toLowerCase() does.
const lower = (text: string) => text.toLowerCase();

/** reports._current_filters over the current lines. */
export function filterLines(lines: readonly Line[], q: Query = {}): Line[] {
  const { accounts, start, end, statuses, search, productIds, shopIds } = q;
  const accountSet = accounts ? new Set(accounts) : null;
  const statusSet = statuses?.length ? new Set(statuses) : null;
  // Vietnamese tone marks can be typed or stored as separate characters.
  const needle = search ? lower(pyStrip(String(search))).normalize("NFC") : null;
  const productSet = productIds?.length ? new Set(productIds) : null;
  const shopSet = shopIds?.length ? new Set(shopIds) : null;
  const dated = Boolean(start || end);
  return lines.filter((line) => {
    if (accountSet && !accountSet.has(line.account)) return false;
    if (statusSet && !statusSet.has(line.status)) return false;
    if (dated) {
      const when = line.day;
      if (when === null || (start && when < start) || (end && when > end)) return false;
    }
    if (needle !== null) {
      const fields = [line.order_id, line.sku_id, line.product_name, line.shop_name];
      if (!fields.some((field) => field !== null && lower(field.normalize("NFC")).includes(needle))) return false;
    }
    if (productSet && !(line.product_id !== null && productSet.has(line.product_id))) return false;
    if (shopSet && !(line.shop_id !== null && shopSet.has(line.shop_id))) return false;
    return true;
  });
}

/** reports._with_actuals for one line: an ineligible line earns no commission and no actual GMV. */
export const actuals = (line: Line) => line;

// ---- Targets -------------------------------------------------------------------------------------

/** The daily target of an account, or of the scope as "ALL", for a "YYYY-MM" month; null where pandas has NA. */
export type DailyTarget = (account: string, monthKey: string) => number | null;

const sameSet = (a: readonly string[], b: readonly string[]) => {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((value) => right.has(value));
};

export const targetOf = (settings: ReportSettings, account: string, month: string): number | undefined =>
  settings.targets[account]?.[month]?.value;

/**
 * reports._daily_target_resolver. The scope's target is the ALL target when the accounts are every active account,
 * otherwise the sum of their own targets (null if one is missing). One account the request names reads its own target
 * when it has one. A status filter narrows the commission, so no target compares with it.
 */
export function dailyTargetResolver(
  settings: ReportSettings,
  accounts: readonly string[] | null | undefined,
  statuses: readonly string[] | null | undefined,
  explicitAccounts = false,
): DailyTarget {
  const active = activeAccountCodes(settings);
  const selected = accounts ?? active;
  const fullScope = sameSet(selected, active);
  const named = explicitAccounts && selected.length === 1 ? selected[0] : null;
  return (account, monthKey) => {
    if (statuses?.length) return null;
    if (account !== "ALL") return targetOf(settings, account, monthKey) ?? null;
    if (named !== null) {
      const own = targetOf(settings, named, monthKey);
      if (own !== undefined) return own;
    }
    if (fullScope) return targetOf(settings, "ALL", monthKey) ?? null;
    const own = selected.map((code) => targetOf(settings, code, monthKey));
    return own.every((value) => value !== undefined) ? (own as number[]).reduce((sum, value) => sum + value, 0) : null;
  };
}

/** Settled with every unit refunded and nothing paid, or money taken back: none of it was kept. */
export const refunded = (line: Line) => line.status === "settled" && line.units_sold > 0 && line.units_refunded >= line.units_sold && (line.final_received ?? 0) <= 0;
