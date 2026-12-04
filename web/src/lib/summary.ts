import type { AnalyticsResponse, MonthlyKpiRow } from "@/lib/api";
import type * as Format from "@/lib/format";

/**
 * Bản tóm tắt dạng chữ thường để dán vào Zalo từ trang Tổng quan.
 *
 * Chỉ trình bày lại số API đã trả về, không tự tính KPI nào. Formatter được truyền vào thay vì
 * import từ format.ts: file này chạy thẳng qua `node --test` (xem AGENTS.md), nơi không specifier
 * nào vừa chạy được ở Node vừa qua được `tsc --noEmit`.
 */
export type SummaryFormat = Pick<typeof Format, "formatDateTime" | "formatMoney" | "freshnessState" | "integer" | "percent" | "statusLabel">;

export type SummaryInput = {
  accountLabels: readonly string[];
  /** Label for one account code, used to name in-scope accounts whose data is missing or old. */
  accountLabel: (account: string) => string;
  analytics: Pick<AnalyticsResponse, "filters" | "summary" | "target" | "data_quality">;
  cancelledCommission?: number | null;
  /** Dòng KPI tháng của phạm vi đang xem; target của một tài khoản nằm ở đây, không ở `analytics.target`. */
  kpi?: Pick<MonthlyKpiRow, "monthly_target" | "target_achievement"> | null;
};

export function dashboardSummaryText({ accountLabels, accountLabel, analytics, cancelledCommission, kpi }: SummaryInput, format: SummaryFormat) {
  const { filters, summary, target, data_quality: quality } = analytics;
  const lines = [
    "Báo cáo TikTok Affiliate",
    `Tài khoản: ${accountLabels.join(" + ")}`,
    `Thời gian: ${range(filters.start, filters.end)}`,
  ];
  if (filters.statuses.length) lines.push(`Trạng thái: ${filters.statuses.map(format.statusLabel).join(", ")}`);

  // Số chưa import phải khác số bằng không: chưa có lần nhập nào thì không in một loạt số 0.
  if (!quality.latest_import_at) {
    lines.push("Chưa có số liệu vì chưa nhập file TikTok nào cho phạm vi này.", "Dữ liệu cập nhật: chưa có lần nhập nào");
    return lines.join("\n");
  }

  lines.push(
    `Hoa hồng thực tế: ${format.formatMoney(summary.actual_commission)}`,
    `GMV thực tế: ${format.formatMoney(summary.actual_gmv)}`,
    `Đơn hàng: ${format.integer.format(summary.orders)}`,
  );
  if (cancelledCommission) lines.push(`Hoa hồng bị hủy: ${format.formatMoney(cancelledCommission)}`);
  // API chỉ trả `target` khi phạm vi nằm gọn trong một tháng, nên dòng KPI lúc đó cũng đúng tháng ấy.
  // Cùng thứ tự ưu tiên với khối Mục tiêu trên trang để bản sao không lệch với cái người dùng đang thấy.
  const monthlyTarget = target ? target.monthly_target ?? kpi?.monthly_target : null;
  if (target && monthlyTarget != null) {
    const achievement = target.achievement ?? kpi?.target_achievement;
    const achieved = achievement == null ? "" : `, đã đạt ${format.percent(achievement)}`;
    // Target và dự báo của API tính theo đúng khoảng ngày đang chọn (có thể chỉ một phần tháng), nên nhãn không gọi là "tháng".
    lines.push(`Mục tiêu trong kỳ: ${format.formatMoney(monthlyTarget)}${achieved}`);
    // API trả 0 khi đã đủ mục tiêu; "cần 0 ₫ mỗi ngày" chỉ làm người đọc khó hiểu.
    if (target.required_per_remaining_day) {
      lines.push(`Cần đạt mỗi ngày: ${format.formatMoney(target.required_per_remaining_day)} (còn ${format.integer.format(target.remaining_days)} ngày)`);
    }
    if (target.projected_month_end != null) lines.push(`Dự báo ${range(null, filters.end)}: ${format.formatMoney(target.projected_month_end)}`);
  } else if (!target && kpi?.monthly_target && filters.start && filters.end && filters.start.slice(0, 7) !== filters.end.slice(0, 7)) {
    // Cross-month: Python sums each month's target over the range (collapse_kpi_to_scope), the figure the
    // dashboard ring shows. Month-end pace does not exist for such a range, so none is printed.
    const achieved = kpi.target_achievement == null ? "" : `, đã đạt ${format.percent(kpi.target_achievement)}`;
    lines.push(`Mục tiêu cả phạm vi: ${format.formatMoney(kpi.monthly_target)}${achieved}`);
  }
  // latest_import_at là lần nhập gần nhất của mọi kỳ, nên kèm đơn mới nhất trong kỳ để thấy kỳ đang xem đã có dữ liệu tới đâu.
  if (summary.latest_order_date) lines.push(`Đơn mới nhất trong kỳ: ${format.formatDateTime(summary.latest_order_date)}`);
  lines.push(`Dữ liệu cập nhật: ${format.formatDateTime(quality.latest_import_at)}`);
  // The totals above silently miss whatever an in-scope account never imported, did not import for the whole range or
  // imported long ago, so name those accounts.
  const coverage = quality.range_coverage ?? [];
  const never = quality.account_freshness.filter((row) => format.freshnessState(row) === "never");
  const partly = coverage.filter((row) => row.not_imported.length);
  // The API calls a range final when a later import should not change it, so an old last import is no caveat for it.
  const final = new Set(coverage.filter((row) => row.final).map((row) => row.account));
  const stale = quality.account_freshness.filter((row) => format.freshnessState(row) === "stale" && !final.has(row.account));
  if (never.length) lines.push(`Chưa nhập file TikTok: ${never.map((row) => accountLabel(row.account)).join(", ")}`);
  if (partly.length) lines.push(`Chưa nhập đủ kỳ này (ước tính): ${partly.map((row) => `${accountLabel(row.account)} (chưa nhập ${importGapsText(row.not_imported)})`).join(", ")}`);
  if (stale.length) lines.push(`Lâu chưa nhập: ${stale.map((row) => `${accountLabel(row.account)} (lần cuối ${format.formatDateTime(row.last_import_at)})`).join(", ")}`);
  return lines.join("\n");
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
