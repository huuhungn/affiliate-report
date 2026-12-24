// Money by the month it was paid, not by the month of the order: what the bank statement shows. Not part of the Python oracle.
import type { ReportModel } from "./report-model.ts";

export interface CashMonth {
  /** "YYYY-MM" of the settlement date. */
  month: string;
  lines: number;
  received: number;
}

export interface Cashflow {
  /** Newest first; a month without a settled line is left out, because nothing says whether it was imported. */
  months: CashMonth[];
  /** Settled lines whose export carries no settlement date: they belong to no month. */
  undated: { lines: number; received: number };
}

/** `accounts` null = every account of the model. The viewed date range plays no part: it filters order days. */
export function cashflow(model: ReportModel, accounts: readonly string[] | null): Cashflow {
  const months = new Map<string, CashMonth>();
  const undated = { lines: 0, received: 0 };
  for (const line of model.lines) {
    if (line.status !== "settled" || line.final_received === null || (accounts && !accounts.includes(line.account))) continue;
    let slot: { lines: number; received: number } = undated;
    if (line.settlement_date !== null) {
      const month = line.settlement_date.slice(0, 7);
      if (!months.has(month)) months.set(month, { month, lines: 0, received: 0 });
      slot = months.get(month)!;
    }
    slot.lines++;
    slot.received += line.final_received;
  }
  return { months: [...months.values()].sort((a, b) => (a.month < b.month ? 1 : -1)), undated };
}
