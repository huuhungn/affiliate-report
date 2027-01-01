import assert from "node:assert/strict";
import test from "node:test";

import { achievementTone, errorMessage, formatDateTime, formatDay, formatRelativeTime, formatShortDay, fullyImportedAccounts, lastDays, monthsBack, monthsInRange, previousMonth, raceMonthName, receivedGapText, withheldText, ringPercent, roleLabel, statusLabel, targetPercent, undoText } from "./format.ts";

test("Vietnamese presentation labels keep canonical values out of the UI", () => {
  assert.equal(statusLabel("settled"), "Đã quyết toán");
  assert.equal(statusLabel("pending"), "Đang chờ quyết toán");
  assert.equal(statusLabel("ineligible"), "Không đủ điều kiện");
  assert.equal(statusLabel("unknown"), "Chưa xác định");
  assert.equal(statusLabel("future_status"), "future_status");
  assert.equal(roleLabel("operator"), "Nhân viên vận hành");
});

test("achievementTone maps target-achievement ratios to a traffic-light tone", () => {
  assert.equal(achievementTone(null), "neutral");
  assert.equal(achievementTone(undefined), "neutral");
  assert.equal(achievementTone(Number.NaN), "neutral");
  assert.equal(achievementTone(1), "good");
  assert.equal(achievementTone(1.2), "good");
  assert.equal(achievementTone(0.5), "warning");
  assert.equal(achievementTone(0.99), "warning");
  assert.equal(achievementTone(0.49), "critical");
  assert.equal(achievementTone(0), "critical");
});

test("formatDateTime keeps a four-digit year and unambiguous Vietnamese date", () => {
  const formatted = formatDateTime(new Date(2026, 2, 10, 8, 5).toISOString());
  assert.match(formatted, /2026/);
  assert.match(formatted, /10\/03/);
  assert.match(formatted, /08:05/);
});

test("errorMessage chỉ tin message của lỗi có status (kiểu ApiError) — Error thường luôn dùng fallback", () => {
  class ApiErrorLike extends Error {
    status = 422;
  }
  assert.equal(errorMessage(new ApiErrorLike("Mã tài khoản không hợp lệ."), "Lỗi mặc định."), "Mã tài khoản không hợp lệ.");
  // TypeError/lỗi JS thật: message tiếng Anh/kỹ thuật, không được lọt ra ngoài — phải dùng fallback.
  assert.equal(errorMessage(new TypeError("Cannot read properties of undefined"), "Lỗi mặc định."), "Lỗi mặc định.");
  assert.equal(errorMessage("chuỗi bất kỳ", "Lỗi mặc định."), "Lỗi mặc định.");
  assert.equal(errorMessage(undefined, "Lỗi mặc định."), "Lỗi mặc định.");
});

test("formatRelativeTime reads the age of a timestamp in Vietnamese and never goes negative", () => {
  const now = new Date("2026-03-12T12:00:00");
  assert.equal(formatRelativeTime("2026-03-12T11:59:40", now), "vừa xong");
  assert.equal(formatRelativeTime("2026-03-12T11:15:00", now), "45 phút trước");
  assert.equal(formatRelativeTime("2026-03-12T02:00:00", now), "10 giờ trước");
  assert.equal(formatRelativeTime("2026-03-10T09:00:00", now), "2 ngày trước");
  assert.equal(formatRelativeTime("2026-03-13T08:00:00", now), "vừa xong");
  // The API sends import times with a UTC offset; a UTC+7 viewer must not see them 7 hours old.
  assert.equal(formatRelativeTime("2026-03-12T05:00:00+00:00", new Date("2026-03-12T12:00:00+07:00")), "vừa xong");
  assert.equal(formatRelativeTime(null, now), "—");
  assert.equal(formatRelativeTime("not-a-date", now), "not-a-date");
});

test("formatDay renders an ISO day as dd/mm/yyyy without a timezone shift", () => {
  assert.equal(formatDay("2026-03-09"), "09/03/2026");
  assert.equal(formatDay(null), "—");
  assert.equal(formatDay("09/03/2026"), "09/03/2026");
});

test("monthsInRange lists every month a date range touches, across a year end", () => {
  assert.deepEqual(monthsInRange("2026-03-05", "2026-03-20"), ["2026-03"]);
  assert.deepEqual(monthsInRange("2026-02-01", "2026-03-31"), ["2026-02", "2026-03"]);
  assert.deepEqual(monthsInRange("2026-11-20", "2027-01-05"), ["2026-11", "2026-12", "2027-01"]);
  assert.deepEqual(monthsInRange("", "2026-03-31"), []);
  assert.deepEqual(monthsInRange("2026-04-01", "2026-03-31"), []);
  // A malformed day from the URL must not spin the loop forever.
  assert.deepEqual(monthsInRange("0", "2026-04-30"), []);
  assert.deepEqual(monthsInRange("2026-13-01", "2027-01-31"), []);
});

test("fullyImportedAccounts keeps the scope accounts with no previous-range gap, in scope order", () => {
  const missing = [
    { account: "SHOP_B", start: "2026-03-01", end: "2026-03-04" },
    { account: "SHOP_B", start: "2026-03-09", end: "2026-03-09" },
    { account: "SHOP_D", start: "2026-03-01", end: "2026-03-10" },
  ];
  assert.deepEqual(fullyImportedAccounts(["SHOP_C", "SHOP_A", "SHOP_B", "SHOP_D"], missing), ["SHOP_C", "SHOP_A"]);
  assert.deepEqual(fullyImportedAccounts(["SHOP_B", "SHOP_D"], missing), []);
  assert.deepEqual(fullyImportedAccounts(["SHOP_A"], []), ["SHOP_A"]);
});

test("formatShortDay shortens a day to dd/MM for chart axes and leaves other periods alone", () => {
  assert.equal(formatShortDay("2026-03-09"), "09/03");
  assert.equal(formatShortDay("2026-12-31"), "31/12");
  // Week starts are days too; a month period has no day to shorten.
  assert.equal(formatShortDay("2026-03"), "2026-03");
  assert.equal(formatShortDay(""), "—");
  assert.equal(formatShortDay(null), "—");
});

test("quick ranges follow the Vietnamese calendar, whatever zone the device is set to", (t) => {
  // 18:30 UTC on Dec 31 is already Jan 1 in Vietnam.
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 31, 18, 30) });
  assert.deepEqual(lastDays(7), { start: "2026-12-26", end: "2027-01-01", month: "2027-01" });
  assert.equal(previousMonth(), "2026-12");
  assert.equal(monthsBack(11), "2026-02");
});

test("the gap to commission says which way it goes", () => {
  assert.match(receivedGapText(-35_031_749), /^Thấp hơn hoa hồng 35\.031\.749\s₫ \(có thể do thuế, hoàn tiền\)$/u);
  assert.match(receivedGapText(1000), /^Cao hơn hoa hồng 1\.000\s₫$/u);
  assert.equal(receivedGapText(0), "Khớp với hoa hồng thực tế");
  assert.match(withheldText(1000, 900), /^TikTok trừ 100\s₫ \(10,0%: thuế, hoàn tiền\)$/u);
  // Estimate and payout differ by a hair on some lines: that is not a deduction.
  assert.deepEqual([withheldText(1000, 995), withheldText(1000, 1100), withheldText(0, 0)], [null, null, null]);
  assert.equal(receivedGapText(null), "Chưa có số để so với hoa hồng");
  // Most of a gap is often money still to come, which is not TikTok paying less.
  const pending = [{ status: "pending", actual_commission: 800 }, { status: "settled", actual_commission: 5000 }];
  assert.match(receivedGapText(-800, pending), /^Còn 800\s₫ chờ quyết toán$/u);
  assert.match(receivedGapText(-1000, pending), /^Còn chờ 800\s₫ · đơn đã chốt nhận thấp hơn 200\s₫ \(có thể do thuế, hoàn tiền\)$/u);
  assert.match(receivedGapText(1000, pending), /^Cao hơn hoa hồng /u);
});

test("only a reached target reads 100 percent", () => {
  assert.equal(targetPercent(0.9974), "99,7%");
  assert.equal(targetPercent(0.9999), "99,9%");
  assert.equal(targetPercent(1), "100,0%");
  assert.equal(targetPercent(1.25), "125,0%");
  assert.equal(targetPercent(null), "—");
  assert.deepEqual([0, 49.6, 99.74, 100].map(ringPercent), ["0%", "50%", "99%", "100%"]);
});

test("undoing an import names only the lines it changes", () => {
  assert.equal(undoText(2, 0), "gỡ 2 dòng vừa nhập");
  assert.equal(undoText(0, 1200), "đưa 1.200 dòng bị ghi đè về đúng số liệu trước lần nhập này");
  assert.equal(undoText(3, 4), "gỡ 3 dòng vừa nhập, và đưa 4 dòng bị ghi đè về đúng số liệu trước lần nhập này");
  assert.match(undoText(0, 0), /số liệu giữ nguyên/u);
});

test("a month of another year may wrap after its first word, a month of this year stays on one line", () => {
  assert.equal(raceMonthName("2027-02", "2027-03"), "tháng\u00a02");
  assert.equal(raceMonthName("2026-12", "2027-01"), "tháng 12/2026");
});
