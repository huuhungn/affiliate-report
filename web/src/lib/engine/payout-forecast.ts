// When the commission still waiting for settlement should arrive, and how much of it. Not part of the Python oracle.
//
// Everything comes from the account's own past, read only from orders old enough to be decided either way: among fresh
// ones the quick payouts and the cancellations are known first and would make the delay too short and the share too low.
import { addDays, daysBetween, refunded, type Line, type ReportModel } from "./report-model.ts";

/** Fewer settled lines than this say too little about how fast and how much TikTok pays. */
export const MIN_SETTLED_LINES = 20;
/**
 * What TikTok keeps back from a payout (tax since 2026-12-06) is read from the newest settlements: orders old enough for
 * the share of cancellations were mostly paid under the rules before. It is the same rate on nearly every line, so a few
 * lines are enough.
 */
const NET_DAYS = 21;
const MIN_NET_LINES = 5;
/** Order ages the history is read from: younger ones are still undecided, older ones describe other products and rules. */
const MATURE_DAYS = 45;
const HISTORY_DAYS = 180;

export interface PayoutPace {
  /** Median days from order to settlement. */
  lag_days: number;
  /** Nine of ten orders were paid by then. */
  late_after_days: number;
  /** Money received per estimated commission, after cancellations and what TikTok withholds; 0..1 and rarely above. */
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
  /** Part of the commission of the newest settled orders that TikTok kept back, 0..1; null while too few are settled. */
  withheld_share: number | null;
}

const quantile = (sorted: readonly number[], share: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];

/** First day of the newest settlements of all accounts: an account paid last before a new rule must not be read by itself. */
function netSince(lines: readonly Line[]): string {
  const newest = lines.reduce((last, line) => (line.status === "settled" && line.settlement_date !== null && line.settlement_date > last ? line.settlement_date : last), "");
  return newest && addDays(newest.slice(0, 10), 1 - NET_DAYS);
}

/** Received per commission over the lines settled from `since` on. Refunded lines are losses, not money kept back. */
function netShare(lines: readonly Line[], since: string): number | null {
  let count = 0;
  let commission = 0;
  let received = 0;
  for (const line of lines) {
    if (line.status !== "settled" || line.settlement_date === null || line.settlement_date < since || line.final_received === null || line.estimated_commission <= 0 || refunded(line)) continue;
    count++;
    commission += line.estimated_commission;
    received += line.received;
  }
  return count < MIN_NET_LINES ? null : Math.max(0, received / commission);
}

/** Null while the history is too short to say anything. `net` is the netShare to apply, null = what the history itself paid. */
function payoutPace(lines: readonly Line[], today: string, net: number | null): PayoutPace | null {
  const oldest = addDays(today, -HISTORY_DAYS);
  const newest = addDays(today, -MATURE_DAYS);
  const lags: number[] = [];
  let estimated = 0;
  let kept = 0;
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
    if (!refunded(line)) kept += line.estimated_commission;
    paid += line.received;
  }
  if (lags.length < MIN_SETTLED_LINES || estimated <= 0) return null;
  lags.sort((a, b) => a - b);
  return { lag_days: quantile(lags, 0.5), late_after_days: quantile(lags, 0.9), paid_share: net === null ? Math.max(0, paid / estimated) : (kept / estimated) * net };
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
  const every = [...byAccount.values()].flat();
  const since = netSince(model.lines);
  const sharedNet = netShare(model.lines, since);
  const net = netShare(every, since) ?? sharedNet;
  const everyPace = payoutPace(every, today, net);
  const windows: PayoutWindow[] = [[0, 7], [8, 14], [15, 30], [31, null]].map(([from, to]) => ({ from: from!, to, lines: 0, expected: 0 }));
  const result: PayoutForecast = {
    pending_lines: 0, pending_commission: 0, expected_commission: 0, windows, late: { lines: 0, expected: 0 }, unknown_lines: 0, lag_days: everyPace?.lag_days ?? null,
    withheld_share: net === null ? null : Math.max(0, 1 - net),
  };
  for (const lines of byAccount.values()) {
    const pace = payoutPace(lines, today, netShare(lines, since) ?? sharedNet) ?? everyPace;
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
