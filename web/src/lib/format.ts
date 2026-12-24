export const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
export const integer = new Intl.NumberFormat("vi-VN");
const ratioPercent = new Intl.NumberFormat("vi-VN", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const dateTime = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const relative = new Intl.RelativeTimeFormat("vi", { numeric: "always" });
// UTC on both sides keeps a calendar day from shifting with the viewer's timezone.
const day = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });

const STATUS_LABELS: Record<string, string> = {
  settled: "Đã quyết toán",
  pending: "Đang chờ quyết toán",
  ineligible: "Không đủ điều kiện",
  unknown: "Chưa xác định",
};

const ROLE_LABELS: Record<string, string> = {
  owner: "Chủ sở hữu",
  operator: "Nhân viên vận hành",
  viewer: "Chỉ xem",
};

export function formatMoney(value: number | null | undefined) {
  return value == null || Number.isNaN(Number(value)) ? "—" : money.format(Number(value));
}

export function percent(value: number | null | undefined) {
  return value == null || Number.isNaN(Number(value)) ? "—" : ratioPercent.format(Number(value));
}

export type AchievementTone = "good" | "warning" | "critical" | "neutral";

/** Traffic-light tone for a target-achievement ratio (0–1+), reusing the app's existing status colors. */
export function achievementTone(value: number | null | undefined): AchievementTone {
  if (value == null || Number.isNaN(Number(value))) return "neutral";
  const ratio = Number(value);
  if (ratio >= 1) return "good";
  if (ratio >= 0.5) return "warning";
  return "critical";
}

/** Tone of a target that is still running: judged against the share of the range that has passed, not the full target. */
export function paceTone(achievement: number | null | undefined, elapsed: number): AchievementTone {
  if (achievement == null || elapsed <= 0) return achievementTone(achievement == null ? null : 1);
  return achievement >= 1 ? "good" : achievementTone(achievement / elapsed);
}

export function formatDateTime(value: string | null | undefined) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : dateTime.format(parsed);
}

/** "2 ngày trước" style age; parses the timestamp exactly like formatDateTime so both agree. */
export function formatRelativeTime(value: string | null | undefined, now: Date = new Date()) {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  const minutes = Math.max(0, Math.floor((now.getTime() - parsed.getTime()) / 60_000));
  if (minutes < 1) return "vừa xong";
  if (minutes < 60) return relative.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return relative.format(-hours, "hour");
  return relative.format(-Math.floor(hours / 24), "day");
}

/** "2026-03-09" -> "09/03/2026" without timezone shifts. */
export function formatDay(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return value || "—";
  return day.format(new Date(`${value}T00:00:00Z`));
}

/** "2026-03-09" -> "09/03" for chart axes; any other period (a month) stays as it is. */
export function formatShortDay(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return value || "—";
  return `${value.slice(8)}/${value.slice(5, 7)}`;
}

export function statusLabel(value: string | null | undefined) {
  if (!value) return STATUS_LABELS.unknown;
  return STATUS_LABELS[value.trim().toLowerCase()] ?? value;
}

export function roleLabel(value: string | null | undefined) {
  if (!value) return "Chưa xác định";
  return ROLE_LABELS[value.trim().toLowerCase()] ?? value;
}

export function formatBytes(value: number | null | undefined) {
  if (value == null) return "—";
  if (value < 1024 * 1024) return `${integer.format(Math.max(1, Math.round(value / 1024)))} KB`;
  return `${integer.format(Math.round((value / 1024 / 1024) * 10) / 10)} MB`;
}

/** Today on the Vietnamese calendar, whatever zone the device is set to: TikTok reports and the engine use that day. */
export function vietnamToday(now: number = Date.now()) {
  return new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);
}

export function currentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function firstDayOfMonth(month: string) {
  return `${month}-01`;
}

export function lastDayOfMonth(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const lastDay = new Date(year, monthNumber, 0).getDate();
  return `${month}-${String(lastDay).padStart(2, "0")}`;
}

function isoDay(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

export function previousMonth() {
  const now = new Date();
  const previous = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, "0")}`;
}

/** Khoảng nhanh: n ngày gần nhất tính cả hôm nay. Tháng báo cáo bám theo ngày cuối khoảng. */
export function lastDays(days: number) {
  const end = new Date();
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - (days - 1));
  return { start: isoDay(start), end: isoDay(end), month: currentMonth() };
}

export function wholeMonth(month: string) {
  return { start: firstDayOfMonth(month), end: lastDayOfMonth(month), month };
}

/** Mọi tháng (YYYY-MM) mà khoảng ngày chạm tới, theo thứ tự; rỗng khi khoảng không hợp lệ. */
export function monthsInRange(start: string, end: string) {
  const months: string[] = [];
  if (!/^\d{4}-(0[1-9]|1[0-2])/.test(start) || !/^\d{4}-(0[1-9]|1[0-2])/.test(end) || start > end) return months;
  let [year, month] = start.slice(0, 7).split("-").map(Number);
  for (let current = start.slice(0, 7); current <= end.slice(0, 7); current = `${year}-${String(month).padStart(2, "0")}`) {
    months.push(current);
    [year, month] = month === 12 ? [year + 1, 1] : [year, month + 1];
  }
  return months;
}

/** Scope accounts with no gap in the previous range (API `previous_period.missing`), in scope order. */
export function fullyImportedAccounts(scope: readonly string[], missing: readonly { account: string }[]) {
  const gaps = new Set(missing.map((gap) => gap.account));
  return scope.filter((account) => !gaps.has(account));
}

// Keys are real SQL table names (accounts._dependency_counts): a missing key makes
// countsText() print the raw table name (e.g. "raw_import_rows: 15000") right when the user reads a delete preview.
const COUNT_LABELS: Record<string, string> = {
  accounts: "Tài khoản",
  targets: "Mục tiêu",
  monthly_targets: "Mục tiêu",
  import_batches: "Lượt nhập",
  imports: "Lượt nhập",
  raw_rows: "Dòng dữ liệu gốc",
  raw_import_rows: "Dòng dữ liệu gốc",
  rows: "Dòng dữ liệu",
  tombstones: "Bản ghi đã xóa",
  sync_tombstones: "Bản ghi đã xóa",
  order_line_versions: "Phiên bản đơn hàng",
  user_account_access: "Phân quyền tài khoản",
  user_ui_preferences: "Tùy chọn giao diện",
  saved_report_views: "Bộ lọc đã lưu",
  sample_tasks: "Hàng mẫu",
  samples: "Hàng mẫu",
};

// Khoá "aging bucket" thô từ reports.py — chưa dịch thì lộ nguyên "0-7"/"31+"/"unknown" ra UI.
const AGING_BUCKET_LABELS: Record<string, string> = {
  "0-7": "0–7 ngày",
  "8-14": "8–14 ngày",
  "15-30": "15–30 ngày",
  "31+": "Trên 31 ngày",
  unknown: "Chưa xác định",
};

export function agingBucketLabel(bucket: string) {
  return AGING_BUCKET_LABELS[bucket] ?? bucket;
}

export function countsText(counts: Record<string, number> | undefined) {
  const entries = Object.entries(counts ?? {});
  return entries.length ? entries.map(([name, count]) => `${COUNT_LABELS[name] ?? name}: ${integer.format(Number(count))}`).join(" · ") : "Không có bảng";
}

// Chỉ tin message khi lỗi có field "status" (chữ ký riêng của ApiError ở api.ts — network error
// hoặc response.detail đã dịch tiếng Việt sẵn). Không import ApiError trực tiếp để format.ts giữ
// nguyên zero-dependency, chạy được qua `node --test` không cần bundler/alias resolver. Error khác
// (TypeError, lỗi render...) không phải lỗi nghiệp vụ đã dịch — message của nó là tiếng Anh/kỹ
// thuật, phải dùng fallback thay vì hiện thẳng cho người dùng không chuyên.
export function errorMessage(reason: unknown, fallback: string) {
  return reason instanceof Error && "status" in reason && typeof reason.status === "number" ? reason.message : fallback;
}

// Presentation hint, not a business rule: amber nudges a re-import once an account goes this long without one.
const STALE_IMPORT_DAYS = 3;

export function freshnessState(row: { last_import_at: string | null }, now = Date.now()): "fresh" | "stale" | "never" {
  if (!row.last_import_at) return "never";
  const importedAt = new Date(row.last_import_at).getTime();
  return now - importedAt > STALE_IMPORT_DAYS * 86_400_000 ? "stale" : "fresh";
}
