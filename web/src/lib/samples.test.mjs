import assert from "node:assert/strict";
import test from "node:test";

import {
  calendarDaysLeft,
  countdownText,
  datePlusDays,
  dayHeading,
  deadlineFromInputs,
  groupOpenSamples,
  keepLiveUntil,
  localInputs,
  onTimeStats,
  productNamesFromText,
  requiredDailyPace,
  sampleUrgency,
  urgencyCounts,
} from "./samples.ts";

// Local times, so the tests hold in any time zone (CI runs in UTC, the owner in UTC+7).
const NOW = new Date(2026, 11, 16, 10, 0); // Thứ Tư 16/12 10:00
const at = (day, hour = 23, minute = 59) => new Date(2026, 11, day, hour, minute).toISOString();
const task = (id, deadline, status = "todo", posted_at = null) => ({ id, account: "A", product_name: `P${id}`, deadline_at: deadline, status, extended: false, video_url: null, note: null, posted_at });

test("colors follow calendar days left: red up to 3, amber up to 5, overdue once the minute has passed", () => {
  assert.equal(sampleUrgency(task(1, at(16, 9, 59)), NOW), "overdue");
  assert.equal(sampleUrgency(task(1, at(16, 10, 0)), NOW), "overdue");
  assert.equal(sampleUrgency(task(1, at(16, 10, 1)), NOW), "urgent");
  // 19/12 23:59 is 3 days 14 hours away, still "3 days left" by the calendar.
  assert.equal(sampleUrgency(task(1, at(19)), NOW), "urgent");
  assert.equal(sampleUrgency(task(1, at(20, 0, 1)), NOW), "soon");
  assert.equal(sampleUrgency(task(1, at(21)), NOW), "soon");
  assert.equal(sampleUrgency(task(1, at(22, 0, 0)), NOW), "later");
  assert.equal(sampleUrgency(task(1, at(10), "posted"), NOW), "done");
  assert.equal(sampleUrgency(task(1, at(10), "filmed"), NOW), "overdue");
});

test("calendar days cross month and year ends", () => {
  assert.equal(calendarDaysLeft(new Date(2027, 0, 2, 1, 0), new Date(2026, 11, 31, 23, 0)), 2);
  assert.equal(calendarDaysLeft(new Date(2026, 11, 15), NOW), -1);
});

test("countdown reads in days and hours, then hours and minutes, and says how late", () => {
  assert.equal(countdownText(new Date(2026, 11, 18, 15, 30), NOW), "Còn 2 ngày 5 giờ");
  assert.equal(countdownText(new Date(2026, 11, 16, 13, 12), NOW), "Còn 3 giờ 12 phút");
  assert.equal(countdownText(new Date(2026, 11, 16, 10, 40), NOW), "Còn 40 phút");
  assert.equal(countdownText(new Date(2026, 11, 16, 10, 0, 30), NOW), "Còn dưới 1 phút");
  assert.equal(countdownText(new Date(2026, 11, 16, 9, 20), NOW), "Quá hạn 40 phút");
  assert.equal(countdownText(new Date(2026, 11, 14, 8, 0), NOW), "Quá hạn 2 ngày 2 giờ");
});

test("open samples group overdue first, then one group per day with today and tomorrow named", () => {
  const groups = groupOpenSamples([
    task(4, at(18)), task(1, at(15)), task(2, at(16, 18, 0)), task(5, at(17, 8, 0)), task(3, at(16, 12, 0)),
    task(6, at(14), "posted", at(13)), task(7, at(10)),
  ], NOW);
  assert.deepEqual(groups.map((group) => [group.heading, group.urgency, group.items.map((item) => item.id)]), [
    ["Quá hạn", "overdue", [7, 1]],
    ["Hôm nay · 16/12", "urgent", [3, 2]],
    ["Ngày mai · 17/12", "urgent", [5]],
    ["Thứ Sáu · 18/12", "urgent", [4]],
  ]);
  assert.equal(dayHeading(new Date(2026, 11, 22), NOW), "Thứ Ba · 22/12");
});

test("counts by urgency", () => {
  assert.deepEqual(urgencyCounts([task(1, at(15)), task(2, at(17)), task(3, at(21)), task(4, at(30)), task(5, at(30), "posted")], NOW), {
    overdue: 1, urgent: 1, soon: 1, later: 1, done: 1,
  });
});

test("daily pace is the tightest deadline window, rounded up, with overdue due today", () => {
  assert.equal(requiredDailyPace([], NOW), 0);
  // 3 due today -> 3 a day; posted ones never count.
  assert.equal(requiredDailyPace([task(1, at(16)), task(2, at(16)), task(3, at(16)), task(4, at(16), "posted")], NOW), 3);
  // 2 overdue + 1 tomorrow: 2 today is the tightest window.
  assert.equal(requiredDailyPace([task(1, at(14)), task(2, at(15)), task(3, at(17))], NOW), 2);
  // 10 due within 4 days (today + 4) -> 2 a day.
  assert.equal(requiredDailyPace(Array.from({ length: 10 }, (_, i) => task(i, at(20))), NOW), 2);
  // 1 due in 9 days: 0.1 rounds up to 1.
  assert.equal(requiredDailyPace([task(1, at(25))], NOW), 1);
});

test("on time compares when it was marked posted with the deadline", () => {
  assert.deepEqual(onTimeStats([
    task(1, at(15), "posted", at(15, 10, 0)),
    task(2, at(15), "posted", at(16, 10, 0)),
    task(3, at(15)),
  ]), { posted: 2, onTime: 1 });
  assert.equal(keepLiveUntil(new Date(2026, 11, 16, 9, 0).toISOString()).getTime(), new Date(2026, 11, 19, 9, 0).getTime());
});

test("date and time inputs round-trip in the device zone and reject impossible dates", () => {
  const iso = deadlineFromInputs("2026-12-20", "23:59");
  assert.equal(iso, new Date(2026, 11, 20, 23, 59).toISOString());
  assert.deepEqual(localInputs(new Date(iso)), { date: "2026-12-20", time: "23:59" });
  assert.equal(deadlineFromInputs("2026-02-30", "10:00"), null);
  assert.equal(deadlineFromInputs("2026-12-20", ""), null);
  assert.equal(deadlineFromInputs("", "10:00"), null);
  assert.equal(datePlusDays(NOW, 14), "2026-12-30");
  assert.equal(datePlusDays(NOW, 21), "2027-01-06");
});

test("pasted names split by line with spaces collapsed and blanks dropped", () => {
  assert.deepEqual(productNamesFromText("Son kem\r\n\n  Serum   C  \n\t\nKem"), ["Son kem", "Serum C", "Kem"]);
});
