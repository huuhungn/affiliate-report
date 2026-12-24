// When the commission still waiting for settlement should arrive, and how much of it. Not part of the Python oracle.
//
// Everything comes from the account's own past, read only from orders old enough to be decided either way: among fresh
// ones the quick payouts and the cancellations are known first and would make the delay too short and the share too low.
import { addDays, daysBetween, type Line, type ReportModel } from "./report-model.ts";

/** Fewer settled lines than this say too little about how fast and how much TikTok pays. */
export const MIN_SETTLED_LINES = 20;
/** Order ages the history is read from: younger ones are still undecided, older ones describe other products and rules. */
const MATURE_DAYS = 45;
const HISTORY_DAYS = 180;

export interface PayoutPace {
  /** Median days from order to settlement. */
  lag_days: number;
  /** Nine of ten orders were paid by then. */
  late_after_days: number;
  /** Paid commission per estimated commission, 0..1 and rarely above. */
  paid_share: number;
}

export interface PayoutWindow {
  /** Days from today, both included; `to` null = open end. */
  from: number;
  to: number | null;
  lines: number;
  expected: number;
}

export interface PayoutForecast {
  pending_lines: number;
  pending_commission: number;
  /** Lines of accounts whose own or shared history is long enough; the rest is counted in `unknown_lines` only. */
  expected_commission: number;
  windows: PayoutWindow[];
  /** Waiting longer than nine of ten past orders did: held up rather than just slow. */
  late: { lines: number; expected: number };
  unknown_lines: number;
  lag_days: number | null;
}

const quantile = (sorted: readonly number[], share: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];

/** Null while the history is too short to say anything. */
export function payoutPace(lines: readonly Line[], today: string): PayoutPace | null {
  const oldest = addDays(today, -HISTORY_DAYS);
  const newest = addDays(today, -MATURE_DAYS);
  const lags: number[] = [];
  let estimated = 0;
  let paid = 0;
  for (const line of lines) {
    if (line.day === null || line.day < oldest || line.day > newest) continue;
    if (line.ineligible) {
      estimated += line.estimated_commission;
      continue;
    }
    if (line.status !== "settled" || line.settlement_date === null || line.final_received === null) continue;
    const lag = daysBetween(line.day, line.settlement_date.slice(0, 10));
    if (lag < 0) continue;
    lags.push(lag);
    estimated += line.estimated_commission;
    paid += line.received;
  }
  if (lags.length < MIN_SETTLED_LINES || estimated <= 0) return null;
  lags.sort((a, b) => a - b);
  return { lag_days: quantile(lags, 0.5), late_after_days: quantile(lags, 0.9), paid_share: Math.max(0, paid / estimated) };
}

/** `accounts` null = every account of the model. The viewed date range plays no part: old orders pay out next week. */
export function payoutForecast(model: ReportModel, accounts: readonly string[] | null, today: string): PayoutForecast {
  const byAccount = new Map<string, Line[]>();
  for (const line of model.lines) {
    if (accounts && !accounts.includes(line.account)) continue;
    const own = byAccount.get(line.account);
    if (own) own.push(line);
    else byAccount.set(line.account, [line]);
  }
  const everyPace = payoutPace([...byAccount.values()].flat(), today);
  const windows: PayoutWindow[] = [[0, 7], [8, 14], [15, 30], [31, null]].map(([from, to]) => ({ from: from!, to, lines: 0, expected: 0 }));
  const result: PayoutForecast = {
    pending_lines: 0, pending_commission: 0, expected_commission: 0, windows, late: { lines: 0, expected: 0 }, unknown_lines: 0, lag_days: everyPace?.lag_days ?? null,
  };
  for (const lines of byAccount.values()) {
    const pace = payoutPace(lines, today) ?? everyPace;
    for (const line of lines) {
      if (line.status !== "pending") continue;
      result.pending_lines++;
      result.pending_commission += line.estimated_commission;
      if (!pace || line.day === null) {
        result.unknown_lines++;
        continue;
      }
      const expected = line.estimated_commission * pace.paid_share;
      const age = daysBetween(line.day, today);
      // Past the median but not late yet: due any day, so it belongs to the first window.
      const inDays = Math.max(0, pace.lag_days - age);
      const slot = age > pace.late_after_days ? result.late : windows.find((window) => window.to === null || inDays <= window.to)!;
      slot.lines++;
      slot.expected += expected;
      result.expected_commission += expected;
    }
  }
  return result;
}
