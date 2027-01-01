// Money by the month it was paid, not by the month of the order: what the bank statement shows. Not part of the Python oracle.
import { refunded, type ReportModel } from "./report-model.ts";
import type { SheetData } from "./reports.ts";

export interface CashMonth {
  /** "YYYY-MM" of the settlement date. */
  month: string;
  lines: number;
  /** Commission of the same lines before anything is kept back; the gap to `received` is what TikTok withheld. */
  commission: number;
  received: number;
}

export interface Cashflow {
  /** Newest first; a month without a settled line is left out, because nothing says whether it was imported. */
  months: CashMonth[];
  /** Settled lines whose export carries no settlement date: they belong to no month. */
  undated: { lines: number; commission: number; received: number };
}

/** `accounts` null = every account of the model. The viewed date range plays no part: it filters order days. */
export function cashflow(model: ReportModel, accounts: readonly string[] | null): Cashflow {
  const months = new Map<string, CashMonth>();
  const undated = { lines: 0, commission: 0, received: 0 };
  for (const line of model.lines) {
    if (line.status !== "settled" || line.final_received === null || (accounts && !accounts.includes(line.account))) continue;
    let slot: Cashflow["undated"] = undated;
    if (line.settlement_date !== null) {
      const month = line.settlement_date.slice(0, 7);
      if (!months.has(month)) months.set(month, { month, lines: 0, commission: 0, received: 0 });
      slot = months.get(month)!;
    }
    slot.lines++;
    // A refunded line earned nothing: its commission was lost, not withheld.
    if (!refunded(line)) slot.commission += line.estimated_commission;
    slot.received += line.final_received;
  }
  return { months: [...months.values()].sort((a, b) => (a.month < b.month ? 1 : -1)), undated };
}

/** One year of money by settlement month and account, for the seller's own books and the yearly income notice. */
export function incomeSheet(model: ReportModel, accounts: readonly string[], year: string): SheetData {
  const rows = accounts.flatMap((account) => cashflow(model, [account]).months
    .filter((row) => row.month.startsWith(`${year}-`))
    .map((row) => [row.month, account, row.lines, row.commission, row.commission - row.received, row.received]));
  rows.sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : a[0] === b[0] ? 0 : 1));
  const total = (column: number) => rows.reduce((sum, row) => sum + Number(row[column]), 0);
  // In no year, so outside the sum; left out silently the file would look complete.
  const undated = accounts.flatMap((account) => {
    const { lines, commission, received } = cashflow(model, [account]).undated;
    return lines ? [["Thiếu ngày quyết toán, chưa cộng", account, lines, commission, commission - received, received]] : [];
  });
  return {
    name: `Thu nhap ${year}`,
    columns: ["Tháng quyết toán", "Tài khoản", "Số dòng đơn", "Hoa hồng trước khi trừ", "TikTok đã trừ (thuế, hoàn tiền)", "Đã nhận"],
    rows: [...rows, [`Cả năm ${year}`, "", total(2), total(3), total(4), total(5)], ...undated],
    dateColumns: [],
    footerRows: 1 + undated.length,
  };
}
