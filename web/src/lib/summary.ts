import type { AnalyticsResponse, MonthlyKpiRow } from "@/lib/api";
import type * as Format from "@/lib/format";

/**
 * Bản tóm tắt dạng chữ thường để dán vào Zalo từ trang Tổng quan.
 *
 * Chỉ trình bày lại số API đã trả về, không tự tính KPI nào. Formatter được truyền vào thay vì
 * import từ format.ts: file này chạy thẳng qua `node --test` (xem AGENTS.md), nơi không specifier
 * nào vừa chạy được ở Node vừa qua được `tsc --noEmit`.
 */
export type SummaryFormat = Pick<typeof Format, "formatDateTime" | "formatMoney" | "freshnessState" | "integer" | "percent" | "targetPercent" | "statusLabel">;

export type SummaryInput = {
  accountLabels: readonly string[];
  /** Label for one account code, used to name in-scope accounts whose data is missing or old. */
  accountLabel: (account: string) => string;
  analytics: Pick<AnalyticsResponse, "filters" | "summary" | "target" | "data_quality">;
  /** The page's own account choice; empty means every account, which the API still lists one by one in `filters.accounts`. */
  selectedAccounts?: readonly string[];
  cancelledCommission?: number | null;
  /** Dòng KPI tháng của phạm vi đang xem; target của một tài khoản nằm ở đây, không ở `analytics.target`. */
  kpi?: Pick<MonthlyKpiRow, "monthly_target" | "target_achievement"> | null;
};

const TITLE = "Báo cáo TikTok Affiliate";
const NO_DATA = "Chưa có số liệu vì chưa nhập tệp TikTok nào cho phạm vi này.";
const NO_IMPORT_AS_OF = "Dữ liệu cập nhật: chưa có lần nhập nào";

export function dashboardSummaryText({ accountLabels, accountLabel, analytics, cancelledCommission, kpi }: SummaryInput, format: SummaryFormat) {
  const { filters, summary, target, data_quality: quality } = analytics;
  const lines = [TITLE, ...scopeLines(accountLabels, filters, format)];

  // Số chưa import phải khác số bằng không: chưa có lần nhập nào thì không in một loạt số 0.
  if (!quality.latest_import_at) {
    lines.push(NO_DATA, NO_IMPORT_AS_OF);
    return lines.join("\n");
  }

  lines.push(
    `Hoa hồng thực tế: ${format.formatMoney(summary.actual_commission)}`,
    `GMV thực tế: ${format.formatMoney(summary.actual_gmv)}`,
    `Đơn hàng: ${format.integer.format(summary.orders)}`,
  );
  if (cancelledCommission) lines.push(`Hoa hồng bị hủy: ${format.formatMoney(cancelledCommission)}`);
  const goal = summaryTarget(analytics, kpi);
  if (goal) {
    const achieved = goal.achievement == null ? "" : `, đã đạt ${format.targetPercent(goal.achievement)}`;
    lines.push(`${goal.label}: ${format.formatMoney(goal.amount)}${achieved}`);
  }
  // Pace exists only for the API target, that is inside one month.
  if (goal && target) {
    // API trả 0 khi đã đủ mục tiêu; "cần 0 ₫ mỗi ngày" chỉ làm người đọc khó hiểu.
    if (target.required_per_remaining_day) {
      lines.push(`Cần đạt mỗi ngày: ${format.formatMoney(target.required_per_remaining_day)} (còn ${format.integer.format(target.remaining_days)} ngày)`);
    }
    if (target.projected_month_end != null) lines.push(`Dự báo ${range(null, filters.end)}: ${format.formatMoney(target.projected_month_end)}`);
  }
  // latest_import_at là lần nhập gần nhất của mọi kỳ, nên kèm đơn mới nhất trong kỳ để thấy kỳ đang xem đã có dữ liệu tới đâu.
  if (summary.latest_order_date) lines.push(`Đơn mới nhất trong kỳ: ${format.formatDateTime(summary.latest_order_date)}`);
  lines.push(`Dữ liệu cập nhật: ${format.formatDateTime(quality.latest_import_at)}`);
  lines.push(...coverageCaveats(quality, accountLabel, format));
  return lines.join("\n");
}

export type SummaryCardModel = {
  title: string;
  /** "Tài khoản: …", "Thời gian: …" and, with a status filter, "Trạng thái: …", as in the text summary. */
  scope: string[];
  /** Headline figures; empty when nothing was ever imported for the scope. */
  kpis: { label: string; value: string }[];
  /** Shown instead of the figures when nothing was ever imported. */
  empty: string | null;
  /** `progress` is the bar fill from 0 to 1, null when the API gives no achievement. */
  target: { label: string; value: string; achievement: string | null; progress: number | null } | null;
  warnings: string[];
  asOf: string;
  filename: string;
};

/**
 * What the summary image draws: the same figures and wording as the text summary, plus the received
 * total the dashboard shows. `hideAccountNames` swaps every account name for "Tài khoản 1..N" in the
 * order the scope lists them, then in the order the warnings first name the rest.
 */
export function summaryCardModel({ accountLabels, accountLabel, analytics, kpi, selectedAccounts }: SummaryInput, format: SummaryFormat, hideAccountNames = false): SummaryCardModel {
  const { filters, summary, data_quality: quality } = analytics;
  const masked = maskedAccountLabel(filters.accounts);
  // Without the page's choice, mask every listed account rather than risk printing a name.
  const scopeLabels = hideAccountNames && (selectedAccounts ?? filters.accounts).length ? filters.accounts.map(masked) : accountLabels;
  const model: SummaryCardModel = {
    title: TITLE,
    scope: scopeLines(scopeLabels, filters, format),
    kpis: [],
    empty: null,
    target: null,
    warnings: [],
    asOf: NO_IMPORT_AS_OF,
    filename: `tom-tat-affiliate-${filters.start && filters.end ? `${filters.start}_${filters.end}` : "toan-bo"}.png`,
  };
  if (!quality.latest_import_at) return { ...model, empty: NO_DATA };

  const goal = summaryTarget(analytics, kpi);
  return {
    ...model,
    kpis: [
      { label: "Hoa hồng thực tế", value: format.formatMoney(summary.actual_commission) },
      { label: "GMV thực tế", value: format.formatMoney(summary.actual_gmv) },
      { label: "Đơn hàng", value: format.integer.format(summary.orders) },
      { label: "Đã nhận cuối cùng", value: format.formatMoney(summary.final_received) },
    ],
    // A zero target is no target on the dashboard either; the text summary keeps its wording.
    target: goal?.amount ? {
      label: goal.label,
      value: format.formatMoney(goal.amount),
      achievement: goal.achievement == null ? null : `đã đạt ${format.targetPercent(goal.achievement)}`,
      progress: goal.achievement == null ? null : Math.max(0, Math.min(goal.achievement, 1)),
    } : null,
    warnings: coverageCaveats(quality, hideAccountNames ? masked : accountLabel, format),
    asOf: `Dữ liệu cập nhật: ${format.formatDateTime(quality.latest_import_at)}`,
  };
}

function scopeLines(accountLabels: readonly string[], filters: SummaryInput["analytics"]["filters"], format: SummaryFormat) {
  const lines = [`Tài khoản: ${accountLabels.join(" + ")}`, `Thời gian: ${range(filters.start, filters.end)}`];
  if (filters.statuses.length) lines.push(`Trạng thái: ${filters.statuses.map(format.statusLabel).join(", ")}`);
  return lines;
}

/** Numbers accounts in the order they are first asked for, starting with the scope's own order. */
export function maskedAccountLabel(scope: readonly string[]) {
  const order = [...scope];
  return (account: string) => {
    if (!order.includes(account)) order.push(account);
    return `Tài khoản ${order.indexOf(account) + 1}`;
  };
}

function summaryTarget({ filters, target }: SummaryInput["analytics"], kpi: SummaryInput["kpi"]) {
  // API chỉ trả `target` khi phạm vi nằm gọn trong một tháng, nên dòng KPI lúc đó cũng đúng tháng ấy.
  // Cùng thứ tự ưu tiên với khối Mục tiêu trên trang để bản sao không lệch với cái người dùng đang thấy.
  const monthlyTarget = target ? target.monthly_target ?? kpi?.monthly_target : null;
  if (target && monthlyTarget != null) {
    // Target và dự báo của API tính theo đúng khoảng ngày đang chọn (có thể chỉ một phần tháng), nên nhãn không gọi là "tháng".
    return { label: "Mục tiêu trong kỳ", amount: monthlyTarget, achievement: target.achievement ?? kpi?.target_achievement ?? null };
  }
  if (!target && kpi?.monthly_target && filters.start && filters.end && filters.start.slice(0, 7) !== filters.end.slice(0, 7)) {
    // Cross-month: Python sums each month's target over the range (collapse_kpi_to_scope), the figure the
    // dashboard ring shows. Month-end pace does not exist for such a range, so none is printed.
    return { label: "Mục tiêu cả phạm vi", amount: kpi.monthly_target, achievement: kpi.target_achievement ?? null };
  }
  return null;
}

/**
 * The totals silently miss whatever an in-scope account never imported, did not import for the whole range or
 * imported long ago, so name those accounts.
 */
function coverageCaveats(quality: SummaryInput["analytics"]["data_quality"], accountLabel: (account: string) => string, format: SummaryFormat) {
  const lines: string[] = [];
  const coverage = quality.range_coverage ?? [];
  const never = quality.account_freshness.filter((row) => format.freshnessState(row) === "never");
  const partly = coverage.filter((row) => row.not_imported.length);
  // The API calls a range final when a later import should not change it, so an old last import is no caveat for it.
  const final = new Set(coverage.filter((row) => row.final).map((row) => row.account));
  const stale = quality.account_freshness.filter((row) => format.freshnessState(row) === "stale" && !final.has(row.account));
  if (never.length) lines.push(`Chưa nhập tệp TikTok: ${never.map((row) => accountLabel(row.account)).join(", ")}`);
  if (partly.length) lines.push(`Chưa nhập đủ kỳ này (ước tính): ${partly.map((row) => `${accountLabel(row.account)} (chưa nhập ${importGapsText(row.not_imported)})`).join(", ")}`);
  if (stale.length) lines.push(`Lâu chưa nhập: ${stale.map((row) => `${accountLabel(row.account)} (lần cuối ${format.formatDateTime(row.last_import_at)})`).join(", ")}`);
  return lines;
}

/** Not-imported day ranges as "01/03/2026–02/03/2026, 04/03/2026", then how many more past `limit`. */
export function importGapsText(gaps: readonly { start: string; end: string }[], limit = 3) {
  const shown = gaps.slice(0, limit).map((gap) => (gap.start === gap.end ? day(gap.start) : `${day(gap.start)}–${day(gap.end)}`));
  const more = gaps.length - shown.length;
  return more > 0 ? `${shown.join(", ")} và ${more} khoảng khác` : shown.join(", ");
}

function range(start: string | null, end: string | null) {
  if (start && end) return `${day(start)} đến ${day(end)}`;
  if (start) return `từ ${day(start)}`;
  return end ? `đến ${day(end)}` : "toàn bộ";
}

function day(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}
