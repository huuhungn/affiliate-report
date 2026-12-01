import type { AnalyticsResponse, MonthlyKpiRow } from "@/lib/api";
import type * as Format from "@/lib/format";

/**
 * Bản tóm tắt dạng chữ thường để dán vào Zalo từ trang Tổng quan.
 *
 * Chỉ trình bày lại số API đã trả về, không tự tính KPI nào. Formatter được truyền vào thay vì
 * import từ format.ts: file này chạy thẳng qua `node --test` (xem AGENTS.md), nơi không specifier
 * nào vừa chạy được ở Node vừa qua được `tsc --noEmit`.
 */
export type SummaryFormat = Pick<typeof Format, "formatDateTime" | "formatMoney" | "integer" | "percent" | "statusLabel">;

export type SummaryInput = {
  accountLabels: readonly string[];
  analytics: Pick<AnalyticsResponse, "filters" | "summary" | "target" | "data_quality">;
  cancelledCommission?: number | null;
  /** Dòng KPI tháng của phạm vi đang xem; target của một tài khoản nằm ở đây, không ở `analytics.target`. */
  kpi?: Pick<MonthlyKpiRow, "monthly_target" | "target_achievement"> | null;
};

export function dashboardSummaryText({ accountLabels, analytics, cancelledCommission, kpi }: SummaryInput, format: SummaryFormat) {
  const { filters, summary, target, data_quality: quality } = analytics;
  const lines = [
    "Báo cáo TikTok Affiliate",
    `Tài khoản: ${accountLabels.join(" + ")}`,
    `Thời gian: ${filters.start || filters.end ? `${day(filters.start)} đến ${day(filters.end)}` : "toàn bộ"}`,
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
    if (target.required_per_remaining_day != null) {
      lines.push(`Cần đạt mỗi ngày: ${format.formatMoney(target.required_per_remaining_day)} (còn ${format.integer.format(target.remaining_days)} ngày)`);
    }
    if (target.projected_month_end != null) lines.push(`Dự báo đến ${day(filters.end)}: ${format.formatMoney(target.projected_month_end)}`);
  }
  lines.push(`Dữ liệu cập nhật: ${format.formatDateTime(quality.latest_import_at)}`);
  return lines.join("\n");
}

function day(value: string | null) {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value || "...";
}
