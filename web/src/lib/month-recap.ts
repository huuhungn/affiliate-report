// Runs under `node --test` (AGENTS.md, order-hours.ts). Every figure comes from the engine with the whole month as the
// period, so it is the one the dashboard shows for that month; this file only picks the panels and words them.
import type { AnalyticsResponse, Cashflow, MonthlyKpiRow, Movers } from "@/lib/api";
import * as format from "./format.ts";
import { WEEKDAYS } from "./order-hours.ts";
import { streakModel } from "./streaks.ts";
import { importGapsText, maskedAccountLabel } from "./summary.ts";

export type RecapData = {
  analytics: Pick<AnalyticsResponse, "filters" | "summary" | "previous_period" | "target" | "trend" | "products" | "data_quality">;
  kpi: MonthlyKpiRow[];
  cash: Cashflow;
  /** Null when the month before cannot be compared. */
  movers: Movers | null;
};

export type RecapInput = RecapData & {
  month: string;
  accountLabels: readonly string[];
  accountLabel: (account: string) => string;
  /** The page's own account choice; empty means every account. */
  selectedAccounts: readonly string[];
  /** The amounts are hidden on this device: every panel then leads with a count or a percentage. */
  hidden: boolean;
};

export type RecapPanel = {
  id: "commission" | "best-month" | "target" | "best-day" | "product" | "streak" | "cash";
  label: string;
  value: number;
  unit: "money" | "percent" | "count";
  prefix?: string;
  suffix?: string;
  /** What the figure is about when it has a name of its own: the product. */
  subject?: string;
  sentence: string;
  note?: string;
};

export type MonthRecap = {
  title: string;
  scope: string;
  panels: RecapPanel[];
  /** Shown instead of the panels when the period has no order. */
  empty: string | null;
  /** Accounts whose files miss the period or days of it. */
  warnings: string[];
  asOf: string;
  filename: string;
};

export const monthName = (month: string) => `tháng ${month.slice(5)}/${month.slice(0, 4)}`;

/** The panel's figure as printed, or a value on the way to it while the figure counts up. */
export function recapFigure({ unit, prefix = "", suffix = "", value }: RecapPanel, shown = value) {
  const text = unit === "money" ? format.formatMoney(shown) : unit === "percent" ? format.percent(shown) : format.integer.format(Math.round(shown));
  return `${prefix}${text}${suffix}`;
}

/** The closest months (or years) with orders on both sides of `month`; `last`, the one that ended most recently, is always offered. */
export function neighbourMonths(months: readonly string[], month: string, last: string) {
  const offered = [...new Set([...months.filter((item) => item < last), last])].sort();
  return { older: offered.filter((item) => item < month).pop() ?? null, newer: offered.find((item) => item > month) ?? null };
}

type Scope = Pick<RecapInput, "analytics" | "accountLabels" | "accountLabel" | "selectedAccounts" | "hidden">;
type Figures = Pick<RecapInput, "analytics" | "hidden">;

/** Everything but the panels of the recap of `period` ("tháng 12/2026", "năm 2026"), and how its warnings name an account. */
export function recapShell(input: Scope, period: string, filename: string, hideAccountNames: boolean) {
  const { analytics, accountLabels, selectedAccounts } = input;
  const { summary, data_quality: quality, trend } = analytics;
  const masked = maskedAccountLabel(selectedAccounts);
  const labels = hideAccountNames && selectedAccounts.length ? selectedAccounts.map(masked) : accountLabels;
  // A day nobody imported has no orders value at all, which is not the same as a day without orders.
  const imported = trend.some((row) => row.orders != null);
  const recap: MonthRecap = {
    title: `Tổng kết ${period}`,
    scope: labels.join(" + "),
    panels: [],
    empty: summary.order_lines ? null
      : !imported ? `Chưa nhập tệp TikTok nào của ${period}.`
      : incomplete(input) ? `Chưa thấy đơn nào của ${period} trong các tệp đã nhập.`
      : `Không có đơn nào trong ${period}.`,
    warnings: [],
    asOf: `Dữ liệu cập nhật: ${format.formatDateTime(quality.latest_import_at)}`,
    filename,
  };
  return { recap, accountLabel: hideAccountNames ? masked : input.accountLabel };
}

export function monthRecap(input: RecapInput, hideAccountNames = false): MonthRecap {
  const { analytics, month, cash, hidden } = input;
  const { recap, accountLabel } = recapShell(input, monthName(month), `tong-ket-thang-${month}.png`, hideAccountNames);
  if (!analytics.summary.order_lines) return recap;
  const [bestDay, streak] = dayPanels(input, "Tháng");
  const paid = cash.months.find((item) => item.month === month);
  return {
    ...recap,
    panels: [commissionPanel(input), targetPanel(input), bestDay, productPanel(input), streak, paid ? cashPanel(paid, "tháng", hidden) : null].filter((panel) => panel !== null),
    warnings: importWarnings(input, "Tháng này", accountLabel),
  };
}

const missingDays = ({ analytics }: Pick<RecapInput, "analytics">) => (analytics.data_quality.range_coverage ?? []).filter((row) => row.not_imported.length > 0);
const partlyImported = (input: Pick<RecapInput, "analytics">) => missingDays(input).length > 0;
/** Files are missing for some account, one never imported included (range_coverage leaves that one out). */
const incomplete = (input: Pick<RecapInput, "analytics">) => partlyImported(input) || input.analytics.data_quality.account_freshness.some((row) => !row.last_import_at);

const NAMED = 3;

export function importWarnings(input: Pick<RecapInput, "analytics">, period: string, accountLabel: (account: string) => string) {
  const names = (rows: readonly { account: string }[]) => {
    const more = rows.length - NAMED;
    return `${rows.slice(0, NAMED).map((row) => accountLabel(row.account)).join(", ")}${more > 0 ? ` và ${format.integer.format(more)} tài khoản khác` : ""}`;
  };
  const partly = missingDays(input);
  const never = input.analytics.data_quality.account_freshness.filter((row) => !row.last_import_at);
  return [
    // One account has room for its missing days; the dashboard lists them for the others.
    ...(partly.length ? [`${period} chưa nhập đủ (ước tính): ${names(partly)}${partly.length === 1 ? `, thiếu ${importGapsText(partly[0].not_imported)}` : ""}.`] : []),
    ...(never.length ? [`Chưa từng nhập tệp TikTok: ${names(never)}.`] : []),
  ];
}

function commissionPanel(input: RecapInput): RecapPanel {
  const { analytics: { summary, previous_period: previous }, month, hidden } = input;
  const before = monthName(format.monthsBack(1, month));
  const blocked = partlyImported(input) ? "tháng này chưa nhập đủ" : !previous ? "tháng đó chưa được nhập" : previous.partial ? "tháng đó chưa nhập đủ" : null;
  const change = summary.actual_commission - (previous?.summary.actual_commission ?? 0);
  const share = !blocked && previous && previous.summary.actual_commission > 0 ? change / previous.summary.actual_commission : null;
  const panel = { id: "commission", label: "Hoa hồng thực tế" } as const;

  if (hidden && share !== null) return { ...panel, value: share, unit: "percent", prefix: share > 0 ? "+" : "", sentence: `So với hoa hồng ${before}.` };
  const amount = hidden ? null : format.formatMoney(Math.abs(change));
  const size = share === null ? amount : `${format.percent(Math.abs(share))}${amount ? ` (${amount})` : ""}`;
  const sentence = blocked ? `Chưa so được với ${before} vì ${blocked}.`
    : !change ? `Bằng đúng ${before}.`
    : `${change > 0 ? "Tăng" : "Giảm"} ${size ? `${size} ` : ""}so với ${before}.`;
  return hidden
    ? { ...panel, label: "Đơn hàng", value: summary.orders, unit: "count", suffix: " đơn", sentence: blocked ? sentence : `Hoa hồng ${sentence[0].toLowerCase()}${sentence.slice(1)}` }
    : { ...panel, value: summary.actual_commission, unit: "money", sentence };
}

function targetPanel(input: RecapInput): RecapPanel | null {
  const { analytics: { target }, kpi, hidden } = input;
  // A missing file can still lift the month over its target, so only "reached" is certain.
  const soFar = incomplete(input) ? "Theo số đã nhập: " : "";
  const say = (text: string) => (soFar ? `${soFar}${text[0].toLowerCase()}${text.slice(1)}` : text);
  if (target?.monthly_target && target.achievement != null) {
    const goal = hidden ? "" : ` ${format.formatMoney(target.monthly_target)}`;
    return {
      id: "target",
      label: "Mục tiêu tháng",
      // Rounded to one decimal, 99.97% would read 100% next to "not reached".
      value: target.achievement >= 1 ? target.achievement : Math.min(target.achievement, 0.999),
      unit: "percent",
      sentence: target.achievement >= 1 ? `Đã đạt mục tiêu${goal}.` : say(hidden ? "Chưa đạt mục tiêu." : `Chưa đạt mục tiêu${goal}, còn thiếu ${format.formatMoney(target.remaining)}.`),
    };
  }
  // No shared target: say how many of the accounts that have their own reached it.
  const own = kpi.filter((row) => row.account !== "ALL" && row.monthly_target);
  if (!own.length) return null;
  const reached = own.filter((row) => (row.target_achievement ?? 0) >= 1).length;
  return {
    id: "target",
    label: "Tài khoản đạt mục tiêu tháng",
    value: reached,
    unit: "count",
    suffix: `/${format.integer.format(own.length)}`,
    sentence: reached === own.length ? "Mọi tài khoản có mục tiêu riêng đều đạt."
      : say(reached ? `Còn ${format.integer.format(own.length - reached)} tài khoản có mục tiêu riêng chưa đạt.` : "Chưa tài khoản nào đạt mục tiêu riêng của mình."),
  };
}

/** The best day and the longest streak, by the same rules as the streaks card. */
export function dayPanels(input: Figures, period: "Tháng" | "Năm"): [bestDay: RecapPanel | null, streak: RecapPanel | null] {
  const { analytics: { trend }, hidden } = input;
  const model = streakModel(trend);
  if (model.status === "empty") return [null, null];
  const { bestCommissionDay: best, longestStreak: { length, start, end } } = model;
  const day = best && `${WEEKDAYS[(new Date(`${best.period}T00:00:00Z`).getUTCDay() + 6) % 7]}, ${format.formatDay(best.period)}`;
  const orders = trend.find((row) => row.period === best?.period)?.orders ?? 0;
  // The run may hold rest days (streaks.ts), which its length does not count.
  const rests = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000 + 1 - length;
  return [
    best && {
      id: "best-day",
      label: "Ngày tốt nhất",
      ...(hidden
        ? { value: orders, unit: "count", suffix: " đơn", sentence: `${day} là ngày có hoa hồng cao nhất.` }
        : { value: best.value, unit: "money", sentence: `${day}, với ${format.integer.format(orders)} đơn.` }),
    },
    length > 1 ? {
      id: "streak",
      label: "Chuỗi ngày có đơn dài nhất",
      value: length,
      unit: "count",
      suffix: " ngày",
      sentence: `Từ ${format.formatDay(start)} đến ${format.formatDay(end)}, ${rests ? `chỉ nghỉ ${rests} ngày mà chuỗi không đứt` : "ngày nào cũng có đơn"}.`,
      // A day nobody imported ends a streak, because nothing proves an order on it.
      note: partlyImported(input) ? `${period} còn ngày chưa nhập nên chuỗi thật có thể dài hơn.` : undefined,
    } : null,
  ];
}

// The engine ranks products by commission; "unknown" gathers the lines without a product id.
const topProduct = ({ analytics: { products } }: Figures) => products.find((row) => row.id !== "unknown" && row.actual_commission > 0);

export function topProductPanel(input: Figures, label: string): RecapPanel | null {
  const top = topProduct(input);
  return top ? {
    id: "product",
    label,
    subject: top.label === "unknown" ? top.id : top.label,
    ...(input.hidden
      ? { value: top.orders, unit: "count", suffix: " đơn", sentence: "Sản phẩm mang về nhiều hoa hồng nhất." }
      : { value: top.actual_commission, unit: "money", sentence: `Mang về nhiều hoa hồng nhất, từ ${format.integer.format(top.orders)} đơn.` }),
  } : null;
}

function productPanel(input: RecapInput): RecapPanel | null {
  const { movers, month, hidden } = input;
  const panel = topProductPanel(input, "Sản phẩm của tháng");
  if (!panel) return null;
  const riser = partlyImported(input) ? undefined : movers?.products.find((row) => row.after > row.before);
  const before = monthName(format.monthsBack(1, month));
  return {
    ...panel,
    // The name comes last: a long one is cut on screen, the amount never is.
    note: !riser ? undefined
      : riser.id === topProduct(input)?.id ? `Cũng là sản phẩm tăng mạnh nhất so với ${before}.`
      : `Tăng mạnh nhất so với ${before}${hidden ? "" : ` (+${format.formatMoney(riser.after - riser.before)})`}: ${riser.label}`,
  };
}

/** Money by settlement date, as on "Tiền nhận theo tháng"; the dashboard's own "received" follows the order date. */
export function cashPanel(row: { lines: number; received: number }, period: "tháng" | "năm", hidden: boolean): RecapPanel | null {
  if (row.received <= 0) return null;
  const lines = format.integer.format(row.lines);
  return hidden
    ? { id: "cash", label: `Đã quyết toán trong ${period}`, value: row.lines, unit: "count", suffix: " dòng đơn", sentence: "Theo ngày quyết toán trong tệp đã nhập, gồm cả đơn đặt từ trước." }
    : { id: "cash", label: `Tiền đã nhận trong ${period}`, value: row.received, unit: "money", sentence: `Theo ${lines} dòng đơn quyết toán đã nhập, gồm cả đơn đặt từ trước.` };
}
