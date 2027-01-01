import { amountsHidden, HIDDEN_AMOUNT } from "./hide-amounts.ts";

const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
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
  return value == null || Number.isNaN(Number(value)) ? "—" : amountsHidden() ? `${HIDDEN_AMOUNT} ₫` : money.format(Number(value));
}

/**
 * A short amount such as "38,7 Tr". Not Intl's compact notation: it shortens "tỷ" to a single "T", which at axis size is
 * read for "Tr", a thousand times less.
 */
export function compactMoney(value: number): string {
  if (amountsHidden()) return HIDDEN_AMOUNT;
  const abs = Math.abs(value);
  const scaled = (divisor: number) => (value / divisor).toLocaleString("vi-VN", { maximumFractionDigits: 1 });
  if (abs >= 1_000_000_000) return `${scaled(1_000_000_000)} Tỷ`;
  if (abs >= 1_000_000) return `${scaled(1_000_000)} Tr`;
  if (abs >= 1_000) return `${scaled(1_000)} N`;
  return String(Math.round(value));
}

/** "Received minus actual commission" in words. A shortfall is not all money still to come: settled orders pay less too. */
export function receivedGapText(
  variance: number | null | undefined,
  statuses: ReadonlyArray<{ status?: string; actual_commission: number }> = [],
) {
  if (variance == null) return "Chưa có số để so với hoa hồng";
  if (!variance) return "Khớp với hoa hồng thực tế";
  const pending = statuses.find((row) => row.status === "pending")?.actual_commission ?? 0;
  if (variance < 0 && pending > 0) {
    const short = -variance - pending;
    return short > 0 ? `Còn chờ ${formatMoney(pending)} · đơn đã chốt nhận thấp hơn ${formatMoney(short)} (có thể do thuế, hoàn tiền)` : `Còn ${formatMoney(pending)} chờ quyết toán`;
  }
  return `${variance < 0 ? "Thấp" : "Cao"} hơn hoa hồng ${formatMoney(Math.abs(variance))}${variance < 0 ? " (có thể do thuế, hoàn tiền)" : ""}`;
}

/** What TikTok kept back of a settled commission; null under 1%, where it is the rounding between estimate and payout. */
export function withheldText(commission: number, received: number) {
  const kept = commission - received;
  return commission > 0 && kept / commission >= 0.01 ? `TikTok trừ ${formatMoney(kept)} (${percent(kept / commission)}: thuế, hoàn tiền)` : null;
}

export function percent(value: number | null | undefined) {
  return value == null || Number.isNaN(Number(value)) ? "—" : ratioPercent.format(Number(value));
}

/** What undoing an import does to the lines, only the parts that apply. */
export function undoText(removed: number, restored: number) {
  return [
    removed ? `gỡ ${integer.format(removed)} dòng vừa nhập` : "",
    restored ? `đưa ${integer.format(restored)} dòng bị ghi đè về đúng số liệu trước lần nhập này` : "",
  ].filter(Boolean).join(", và ") || "gỡ tệp này khỏi lịch sử, số liệu giữ nguyên vì các lần nhập khác đã có đủ";
}

/** Progress towards a target: just short of it never rounds up to "100,0%". */
export function targetPercent(value: number | null | undefined) {
  return percent(value != null && value < 1 ? Math.min(value, 0.999) : value);
}

/** The same in whole percent, for the ring of the dashboard (0 to 100). */
export function ringPercent(value: number) {
  return `${value < 100 ? Math.min(99, Math.round(value)) : 100}%`;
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
  return vietnamToday().slice(0, 7);
}

export function firstDayOfMonth(month: string) {
  return `${month}-01`;
}

export function lastDayOfMonth(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const lastDay = new Date(year, monthNumber, 0).getDate();
  return `${month}-${String(lastDay).padStart(2, "0")}`;
}

/** The month (YYYY-MM) `count` months before `from`, the current one by default. */
/**
 * "tháng 11", with its year when that is not the year of `current`; both are "YYYY-MM". Only the short name is kept on one
 * line: with the year it is wider than a phone at twice the text size.
 */
export function raceMonthName(month: string, current: string) {
  const number = Number(month.slice(5));
  return month.slice(0, 4) === current.slice(0, 4) ? `tháng\u00a0${number}` : `tháng ${number}/${month.slice(0, 4)}`;
}

export function monthsBack(count: number, from = currentMonth()) {
  const [year, month] = from.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 - count, 1)).toISOString().slice(0, 7);
}

export function previousMonth() {
  return monthsBack(1);
}

/** The month that has just ended, during the first seven days of the next one; null on any later day. */
export function justFinishedMonth(today = vietnamToday()) {
  return Number(today.slice(8)) <= 7 ? monthsBack(1, today.slice(0, 7)) : null;
}

/** Khoảng nhanh: n ngày gần nhất tính cả hôm nay. Tháng báo cáo bám theo ngày cuối khoảng. */
export function lastDays(days: number) {
  return { start: vietnamToday(Date.now() - (days - 1) * 86_400_000), end: vietnamToday(), month: currentMonth() };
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
