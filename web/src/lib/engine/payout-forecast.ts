// When the commission still waiting for settlement should arrive, and how much of it. Not part of the Python oracle.
//
// Both figures come from the account's own past: the median days from order to settlement, and the share of the estimated
// commission that was really paid once orders were old enough to be decided (cancelled and refunded orders pay nothing).
import { addDays, daysBetween, type Line, type ReportModel } from "./report-model.ts";

/** Fewer settled lines than this say too little about how fast and how much TikTok pays. */
export const MIN_SETTLED_LINES = 20;
/** Outcomes older than this describe other products and rules. */
const HISTORY_DAYS = 180;

export interface PayoutPace {
  lag_days: number;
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
  /** Already past the usual time: due any day, or held up. */
  late: { lines: number; expected: number };
  unknown_lines: number;
  lag_days: number | null;
}

const median = (sorted: readonly number[]) => sorted[Math.floor(sorted.length / 2)];

/** Null while the history is too short to say anything. */
export function payoutPace(lines: readonly Line[], today: string): PayoutPace | null {
  const recent = lines.filter((line) => line.day !== null && line.day >= addDays(today, -HISTORY_DAYS));
  const lags: number[] = [];
  for (const line of recent) {
    if (line.status !== "settled" || line.settlement_date === null) continue;
    const lag = daysBetween(line.day!, line.settlement_date.slice(0, 10));
    if (lag >= 0) lags.push(lag);
  }
  if (lags.length < MIN_SETTLED_LINES) return null;
  const lag_days = median(lags.sort((a, b) => a - b));
  // Only orders old enough to be decided either way: among fresh ones the cancelled are known first and would weigh too much.
  const decided = recent.filter((line) => line.day! <= addDays(today, -lag_days)
    && (line.ineligible || (line.status === "settled" && line.final_received !== null)));
  const estimated = decided.reduce((total, line) => total + line.estimated_commission, 0);
  if (estimated <= 0) return null;
  return { lag_days, paid_share: Math.max(0, decided.reduce((total, line) => total + (line.ineligible ? 0 : line.received), 0) / estimated) };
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
      const inDays = daysBetween(today, addDays(line.day, pace.lag_days));
      const slot = inDays < 0 ? result.late : windows.find((window) => window.to === null || inDays <= window.to)!;
      slot.lines++;
      slot.expected += expected;
      result.expected_commission += expected;
    }
  }
  return result;
}
