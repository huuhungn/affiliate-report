import assert from "node:assert/strict";
import test from "node:test";

import {
  matchesSearch,
  productNameKey,
  textWithoutName,
  accountPriorities,
  calendarDaysLeft,
  countdownText,
  dayHeading,
  deadlineFromInputs,
  deadlineUrgency,
  groupOpenSamples,
  tiktokVideoUrl,
  videoContentId,
  keepLiveUntil,
  keepState,
  lateByMs,
  latePostText, stillPostable,
  localInputs,
  monthGrid,
  onTimeStats,
  openCountByDay,
  spanText,
  productNamesFromText,
  requiredDailyPace,
  returnWindow,
  sampleUrgency,
  samplesNamed,
  sampleStage,
  urgencyCounts,
  viaLive,
  LIVE_URL,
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
  assert.equal(deadlineFromInputs("2026-12-20", "24:00"), null);
});

test("a posted video keeps a 3-day window: day count, progress, then done", () => {
  const posted = new Date(2026, 11, 14, 20, 0).toISOString();
  const early = keepState(posted, new Date(2026, 11, 15, 8, 0));
  assert.equal(early.keeping, true);
  assert.equal(early.day, 1);
  assert.equal(early.progress, 0.5 / 3 / 1); // 12 of 72 hours
  assert.equal(spanText(early.leftMs), "2 ngày 12 giờ");
  const later = keepState(posted, NOW);
  assert.equal(later.day, 2);
  const over = keepState(posted, new Date(2026, 11, 17, 20, 0));
  assert.deepEqual([over.keeping, over.progress, over.day, over.leftMs], [false, 1, 3, 0]);
  assert.equal(lateByMs(task(1, at(15), "posted", at(16, 4, 59))), 5 * 3_600_000);
});

test("accounts with the most overdue and red samples come first, then the nearest deadline", () => {
  const of = (id, account, deadline, status) => ({ ...task(id, deadline, status), account });
  const ranked = accountPriorities([
    of(1, "LATER", at(30)),
    of(2, "RED", at(18)),
    of(3, "OVERDUE", at(15)),
    of(4, "RED2", at(17)),
    of(5, "RED2", at(25)),
    of(6, "DONE", at(15), "posted"),
  ], NOW);
  assert.deepEqual(ranked.map((entry) => entry.account), ["OVERDUE", "RED2", "RED", "LATER"]);
  assert.deepEqual([ranked[1].urgent, ranked[1].later, ranked[1].open, ranked[1].next.id], [1, 1, 2, 4]);
});

test("open samples are counted per day for the picker, leaving out posted ones and the one being edited", () => {
  const counts = openCountByDay([task(1, at(20)), task(2, at(20, 9)), task(3, at(21)), task(4, at(20), "posted")], 3);
  assert.deepEqual([...counts], [["2026-12-20", 2]]);
});

test("a month grid is six Monday-first weeks", () => {
  const grid = monthGrid(2026, 11);
  assert.equal(grid.length, 42);
  assert.equal(dayKeyOf(grid[0]), "2026-11-30"); // 1/12/2026 is a Tuesday
  assert.equal(grid[0].getDay(), 1);
  assert.equal(dayKeyOf(grid[41]), "2027-01-10");
  assert.equal(deadlineUrgency(new Date(2026, 11, 21, 12), NOW), "soon");
});

const dayKeyOf = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

test("pasted names split by line with spaces collapsed and blanks dropped", () => {
  assert.deepEqual(productNamesFromText("Son kem\r\n\n  Serum   C  \n\t\nKem"), ["Son kem", "Serum C", "Kem"]);
});

test("an overdue sample shows TikTok's 28-day late-posting window, then that it closed", () => {
  const deadline = new Date(2026, 11, 14, 10, 0);
  assert.equal(latePostText(deadline, NOW), "Còn 26 ngày 0 giờ để trả bù");
  assert.equal(latePostText(deadline, new Date(2027, 0, 11, 10, 0)), "Hết hạn trả bù");
});

test("an account with five samples, none posted and one late, is flagged and ranked first", () => {
  const sample = (id, account, deadline, status = "todo") => ({ ...task(id, deadline, status, status === "posted" ? at(10, 9) : null), account });
  const risky = [1, 2, 3, 4, 5].map((id) => sample(id, "RISK", id === 1 ? at(15) : at(28)));
  const busier = [6, 7].map((id) => sample(id, "BUSY", at(15)));
  const fine = [8, 9, 10, 11].map((id) => sample(id, "FINE", at(15))).concat(sample(12, "FINE", at(15), "posted"), sample(13, "FINE", at(28)));

  const ranked = accountPriorities([...busier, ...fine, ...risky], NOW);
  assert.deepEqual(ranked.map((entry) => [entry.account, entry.atRisk]), [["RISK", true], ["FINE", false], ["BUSY", false]]);
  assert.equal(ranked[1].posted, 1);
  // Four samples are not enough, and nothing late is no risk yet.
  assert.equal(accountPriorities(risky.slice(0, 4), NOW)[0].atRisk, false);
  assert.equal(accountPriorities(risky.map((item) => ({ ...item, deadline_at: at(28) })), NOW)[0].atRisk, false);
});

test("a sample stops needing a reminder once posted or 28 days past its deadline", () => {
  const now = new Date("2026-12-16T10:00:00Z");
  const task = (deadline, status = "todo") => ({ status, deadline_at: deadline });
  assert.equal(stillPostable(task("2026-12-20T00:00:00Z"), now), true);
  assert.equal(stillPostable(task("2026-11-20T00:00:00Z"), now), true);
  assert.equal(stillPostable(task("2026-11-17T00:00:00Z"), now), false);
  assert.equal(stillPostable(task("2026-12-20T00:00:00Z", "posted"), now), false);
});

test("only a full TikTok link names its content id", () => {
  assert.equal(videoContentId("https://www.tiktok.com/@shop.vn/video/7551234567890123456?lang=vi"), "7551234567890123456");
  assert.equal(videoContentId("https://m.tiktok.com/@shop/photo/755123"), "755123");
  assert.equal(videoContentId("https://www.tiktok.com/@a/video/111?x=https://www.tiktok.com/@b/video/222"), "111");
  for (const url of [null, "", "https://vt.tiktok.com/ZSabc123/", "https://example.test/@shop/video/755123", "https://eviltiktok.com/@shop/video/755123"]) assert.equal(videoContentId(url), null, String(url));
});

test("samples of a product match its whole name only, whatever the case, spaces or accent encoding", () => {
  const sample = (id, product_name, account = "A") => ({ id, account, product_name, deadline_at: at(20 - id), status: "todo", extended: false, video_url: null, note: null, posted_at: null });
  const tasks = [sample(1, "Đèn ngủ cảm ứng"), sample(2, "  đèn  NGỦ cảm ứng ".normalize("NFD")), sample(3, "Đèn ngủ cảm ứng 2"), sample(4, "Đèn ngủ"), sample(5, "Đèn ngủ cảm ứng", "B")];
  assert.deepEqual(samplesNamed(tasks, "Đèn ngủ cảm ứng", []).map((task) => task.id), [5, 2, 1], "nearest deadline first");
  assert.deepEqual(samplesNamed(tasks, "Đèn ngủ cảm ứng", ["A"]).map((task) => task.id), [2, 1]);
});

test("a LIVE link marks a sample returned on LIVE, a video or any other site does not", () => {
  for (const url of [LIVE_URL, "https://www.tiktok.com/@shop.vn/live", "https://m.tiktok.com/@shop/live?lang=vi", "https://www.tiktok.com/live/7551234"]) assert.equal(viaLive({ video_url: url }), true, url);
  for (const url of [null, "", "https://www.tiktok.com/@live/video/755123", "https://www.tiktok.com/@shop/livestyle", "https://example.test/live", "https://eviltiktok.com/live"]) assert.equal(viaLive({ video_url: url }), false, String(url));
});

test("a LIVE meets the criteria at once, a video only after its three days", () => {
  const posted = new Date(2026, 11, 16, 9, 0).toISOString();
  const video = task(1, at(20), "posted", posted);
  assert.equal(sampleStage(video, NOW), "keeping");
  assert.equal(sampleStage(video, new Date(2026, 11, 19, 9, 0)), "met");
  assert.equal(sampleStage({ ...video, video_url: LIVE_URL }, NOW), "met");
  assert.equal(sampleStage({ ...task(1, at(20)), video_url: LIVE_URL }, NOW), "open");
  // Marked posted by an old version, without a time: nothing left to wait for.
  assert.equal(sampleStage(task(1, at(20), "posted"), NOW), "met");
});

test("samples waiting for a LIVE ask for no video", () => {
  const live = { video_url: LIVE_URL };
  assert.equal(requiredDailyPace([task(1, at(16)), { ...task(2, at(16)), ...live }, { ...task(3, at(16)), ...live }], NOW), 1);
  assert.equal(requiredDailyPace([{ ...task(1, at(16)), ...live }], NOW), 0);
});

test("a video can be the return of a sample from 14 days before its deadline, 21 when extended, to 28 days after it", () => {
  const DAY = 86_400_000;
  const open = task(1, at(20));
  const deadline = Date.parse(open.deadline_at);
  const window = (all, extended = false) => { const { from_ms, to_ms } = returnWindow({ ...open, extended }, all); return [(from_ms - deadline) / DAY, (to_ms - deadline) / DAY]; };
  const videoAfter = (all) => returnWindow(open, all).video_after_ms;
  assert.deepEqual(window([open]), [-14, 28]);
  assert.deepEqual(window([open], true), [-21, 28]);

  // Another sample of the product, returned with a video nobody can name: that video is not offered again.
  const returned = { ...task(2, at(20), "posted", at(10, 9, 30)), product_name: " p1 " };
  assert.equal(videoAfter([open, returned]), Date.parse(at(10, 9, 31)));
  assert.equal(videoAfter([open, { ...returned, video_url: "https://vt.tiktok.com/abc/" }]), Date.parse(at(10, 9, 31)));
  // It took no LIVE.
  assert.deepEqual([window([open, returned]), returnWindow(open, [open, returned]).live_after_ms], [[-14, 28], 0]);
  // Named by its link, returned on LIVE, or of another account: nothing to leave out here.
  for (const other of [{ video_url: "https://www.tiktok.com/@a/video/7000000000000000000" }, { video_url: LIVE_URL }, { account: "B" }, { status: "todo" }]) {
    assert.equal(videoAfter([open, { ...returned, ...other }]), 0, JSON.stringify(other));
  }
  // A LIVE already counted for the product is left to that sample, up to the minute it was saved with.
  assert.equal(returnWindow(open, [open]).live_after_ms, 0);
  assert.equal(returnWindow(open, [open, { ...returned, video_url: LIVE_URL }]).live_after_ms, Date.parse(at(10, 9, 31)));
});

test("the search finds a name typed with combining tone marks, other case or spacing", () => {
  const task = { product_name: "Đèn  ngủ cảm ứng", note: "Gửi lại" };
  for (const query of ["", "  đèn ngủ ", "CẢM ỨNG".normalize("NFD"), "gửi".normalize("NFD"), "den ngu", "gui lai"]) assert.equal(matchesSearch(task, query), true, query);
  for (const query of ["quạt", "quat", "đen ngu"]) assert.equal(matchesSearch(task, query), false, query);
});

test("removing a name from the pasted text keeps every other line as typed", () => {
  const text = "  Quạt   mini x2 \nĐèn ngủ\n\n đèn   NGỦ \nĐèn ngủ (quà)\n";
  assert.equal(textWithoutName(text, productNameKey("Đèn ngủ")), "  Quạt   mini x2 \n\nĐèn ngủ (quà)\n");
});

test("a video link is built from a content id only, and reads back as the same id", () => {
  assert.equal(tiktokVideoUrl("7551234567890123456"), "https://www.tiktok.com/@_/video/7551234567890123456");
  assert.equal(videoContentId(tiktokVideoUrl("7551234567890123456")), "7551234567890123456");
  for (const id of ["", "abc", "12/../live", "12?x=1"]) assert.equal(tiktokVideoUrl(id), "", id);
});
