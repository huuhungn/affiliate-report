import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { buildReportModel } from "./report-model.ts";
import { videoPostedAt } from "./video-date.ts";
import { contentDates, videoLife } from "./video-life.ts";

/** A 19-digit id posted at that Vietnam time; `n` tells videos of the same second apart. */
const idAt = (vietnam, n = 0) => String((BigInt(Date.parse(`${vietnam}+07:00`) / 1000) << 32n) | BigInt(n));
const NOW = Date.parse("2026-12-31T12:00:00+07:00");

let order = 0;
const sale = (account, content_id, at, estimated_commission, extra = {}) =>
  row(`${account}|O-${++order}|S-1`, 0, { order_date: at.replace("T", " "), status: "settled", content_type: "Video", content_id, estimated_commission, ...extra });

const settings = { accounts: { A: { displayName: "A", displayOrder: 0, active: true }, B: { displayName: "B", displayOrder: 1, active: true }, OLD: { displayName: "OLD", displayOrder: 2, active: false } }, targets: {} };
/** One batch per [account, rows]; its coverage runs from its first to its last order day. */
const modelOf = (...batches) => buildReportModel(
  { batches: batches.map(([, rows], at) => ({ id: `b${at}`, order: at + 1, rows })) },
  batches.map(([account], at) => ({ id: `b${at}`, account, filename: "x.xlsx", order: at + 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" })),
  settings,
);
/** Sales without a content id, only to stretch what was imported. */
const cover = (account, first, last) => [sale(account, null, `${first}T00:00:00`, 0), sale(account, null, `${last}T00:00:00`, 0)];

test("a content id gives its posting second, and anything else gives null, never a guess", () => {
  const posted = Date.parse("2026-10-14T20:15:30+07:00");
  const id = idAt("2026-10-14T20:15:30", 4_294_967_295);
  assert.equal(id.length, 19);
  assert.equal(videoPostedAt(id, posted), posted);
  assert.equal(videoPostedAt(id, posted - 1), null, "an order before the video proves the reading wrong");
  for (const bad of [null, "", "unknown", "C-AAA", id.slice(1), `${id}0`, ` ${id}`, `${id.slice(0, 18)}x`, "-" + id.slice(1)]) assert.equal(videoPostedAt(bad, NOW), null, String(bad));
  assert.equal(videoPostedAt("9999999999999999999", NOW), null, "in the future");
  assert.equal(videoPostedAt("1000000000000000000", NOW), null, "in 1977");
  assert.equal(videoPostedAt(idAt("2016-08-31T23:59:59"), NOW), null);
  assert.equal(videoPostedAt(idAt("2016-09-01T00:00:00"), NOW), Date.parse("2016-09-01T00:00:00+07:00"));
});

test("commission falls into days 1-7, 8-30 and after day 30 by Vietnam calendar day", () => {
  // Posted half an hour before midnight: its second day starts with the calendar, not 24 hours later.
  const id = idAt("2026-10-01T23:30:00");
  const model = modelOf(["A", [...cover("A", "2026-09-01", "2026-12-30"),
    sale("A", id, "2026-10-01T23:40:00", 1), sale("A", id, "2026-10-07T23:59:59", 10), // day 7
    sale("A", id, "2026-10-08T00:00:00", 100), sale("A", id, "2026-10-30T23:59:59", 1000), // days 8 and 30
    sale("A", id, "2026-10-31T00:00:00", 8889), sale("A", id, "2026-12-05T10:00:00", 5000, { status: "ineligible" })]]);
  const { top, life, period, left_out } = videoLife(model, { start: "2026-10-31", end: "2026-10-31" }, NOW);
  assert.equal(top.length, 1);
  assert.deepEqual({ ...top[0], shares: top[0].shares.map((share) => Math.round(share * 10_000)) }, { account: "A", content_id: id, posted_at: "2026-10-01T23:30:00", age_days: 91, orders: 1, actual_commission: 8889, shares: [11, 1100, 8889], gap: false });
  assert.deepEqual(life.shares.map((share) => Math.round(share * 10_000)), [11, 1100, 8889]);
  assert.equal(life.videos, 1);
  assert.equal(life.median_order_age_days, 7, "orders on ages 0, 6, 7, 29 and 30; the one on age 65 is past the 60 days");
  assert.equal(period.late_share, 1);
  assert.deepEqual(left_out, { young: 0, gap: 0, undated: 0 });
});

test("the life of a video does not depend on how old it is, once it is 60 days old", () => {
  const steady = (posted) => {
    const id = idAt(`${posted}T00:00:00`);
    const first = Date.parse(`${posted}T00:00:00Z`);
    const days = Math.min(150, (Date.parse("2026-12-30T00:00:00Z") - first) / 86_400_000 + 1);
    const sales = Array.from({ length: days }, (_, n) => sale("A", id, `${new Date(first + n * 86_400_000).toISOString().slice(0, 10)}T09:00:00`, 10));
    return videoLife(modelOf(["A", [...cover("A", "2026-07-01", "2026-12-30"), ...sales]]), {}, NOW).life;
  };
  assert.deepEqual(steady("2026-07-10"), steady("2026-11-01"));
  assert.deepEqual(steady("2026-11-01"), { videos: 1, shares: [7 / 60, 23 / 60, 30 / 60], median_order_age_days: 29.5 });
  assert.equal(steady("2026-11-02").videos, 0, "59 days old today");
});

test("a window after the last imported day is unknown, not zero", () => {
  const id = idAt("2026-12-05T09:00:00");
  const model = modelOf(["A", [...cover("A", "2026-12-01", "2026-12-10"), sale("A", id, "2026-12-06T10:00:00", 100)]]);
  assert.deepEqual(videoLife(model, {}, NOW).top[0].shares, [1, null, null]);
  const month = idAt("2026-11-01T09:00:00");
  const november = modelOf(["A", [...cover("A", "2026-11-01", "2026-11-30"), sale("A", month, "2026-11-03T10:00:00", 100)]]);
  const { top, life, left_out } = videoLife(november, {}, NOW);
  assert.deepEqual([top[0].shares, life.videos, left_out.gap], [[1, 0, null], 0, 1]);
});

test("young videos, unimported first days and unreadable ids stay out of the sums and are counted", () => {
  const day = (n) => new Date(Date.parse("2026-12-31T00:00:00Z") - n * 86_400_000).toISOString().slice(0, 10);
  const model = modelOf(
    ["A", [...cover("A", "2026-10-10", "2026-12-30"),
      sale("A", idAt(`${day(60)}T09:00:00`), `${day(60)}T10:00:00`, 100), // its 60 days ended yesterday
      sale("A", idAt(`${day(59)}T09:00:00`), `${day(58)}T10:00:00`, 50),
      sale("A", idAt(`${day(29)}T09:00:00`), `${day(20)}T10:00:00`, 200),
      sale("A", idAt(`${day(7)}T09:00:00`), `${day(6)}T10:00:00`, 300),
      sale("A", idAt(`${day(6)}T09:00:00`), `${day(5)}T10:00:00`, 400),
      sale("A", idAt("2026-10-09T09:00:00"), "2026-11-20T10:00:00", 500), // posted the day before the first import
      sale("A", "12345", "2026-11-20T10:00:00", 600),
      sale("A", idAt("2026-10-20T09:00:00"), "2026-10-19T10:00:00", 700), // "posted" after its only order
      sale("A", idAt("2026-10-20T09:00:00", 5), "2026-10-21T10:00:00", 9000, { content_type: "LIVE" })]],
    ["OLD", [sale("OLD", idAt("2026-10-20T09:00:00", 9), "2026-10-21T10:00:00", 9000), ...cover("OLD", "2026-10-01", "2026-12-30")]],
  );
  const { life, left_out, top, period } = videoLife(model, {}, NOW, 20);
  assert.equal(life.videos, 1);
  assert.deepEqual(life.shares, [1, 0, 0]);
  assert.deepEqual(left_out, { young: 4, gap: 1, undated: 2 });
  assert.deepEqual(top.map((row) => [row.actual_commission, row.age_days, row.gap, row.shares]), [
    [700, null, false, null], [600, null, false, null], [500, 83, true, null],
    [400, 6, false, [1, null, null]], [300, 7, false, [1, null, null]], [200, 29, false, [0, 1, null]], [100, 60, false, [1, 0, 0]], [50, 59, false, [1, 0, 0]],
  ]);
  assert.equal(period.videos, 8);
  assert.equal(period.late_share, 500 / 1550, "a video of a known day counts even when its first days are unknown");
});

test("a month without a file inside the first 30 days is a gap, and so are first days later than the latest file", () => {
  const early = idAt("2026-10-05T09:00:00");
  const late = idAt("2026-12-01T09:00:00");
  const model = modelOf(["A", [sale("A", early, "2026-10-05T10:00:00", 50), ...cover("A", "2026-10-01", "2026-10-20")]], ["A", [sale("A", late, "2026-12-02T10:00:00", 70), ...cover("A", "2026-11-20", "2026-12-20")]]);
  const { life, left_out, top } = videoLife(model, {}, NOW);
  assert.deepEqual([life.videos, life.shares, left_out], [0, null, { young: 1, gap: 1, undated: 0 }]);
  assert.deepEqual(top.map((row) => row.gap), [true, true]);
});

test("posting slots use the Vietnam weekday and hour, and say too few under three videos", () => {
  const sales = [
    ["2026-11-02T00:00:00", 10], ["2026-11-02T05:59:59", 20], ["2026-11-09T01:00:00", 60], // Mondays, night
    ["2026-11-03T06:00:00", 100], ["2026-11-04T11:59:59", 200], // morning
    ["2026-11-05T12:00:00", 300], ["2026-11-06T17:59:59", 0], ["2026-11-07T12:30:00", 600], // afternoon
    ["2026-11-08T18:00:00", 400], ["2026-11-08T23:59:59", 500], // Sunday, evening
  ].map(([at, commission], n) => sale("A", idAt(at, n), at, commission));
  // After day 30: not part of the comparison, older videos had longer to earn.
  sales.push(sale("A", sales[0].content_id, "2026-12-20T09:00:00", 99_999));
  const { weekdays, dayparts, best_daypart, life } = videoLife(modelOf(["A", [...cover("A", "2026-11-01", "2026-12-30"), ...sales]]), {}, NOW);
  assert.equal(life.videos, 0, "a slot needs 30 days, the life of a video 60");
  // The median: one lucky video does not make an hour.
  assert.deepEqual(dayparts, [{ videos: 3, actual_commission: 20 }, { videos: 2, actual_commission: null }, { videos: 3, actual_commission: 300 }, { videos: 2, actual_commission: null }]);
  assert.deepEqual(weekdays.map((slot) => slot.videos), [3, 1, 1, 1, 1, 1, 2]);
  assert.equal(best_daypart, null, "a handful of videos names no part of the day");
  assert.deepEqual(weekdays.map((slot) => slot.actual_commission), [20, null, null, null, null, null, null]);
});

test("the better part of the day belongs to the account that was asked for", () => {
  const day = (n) => new Date(Date.UTC(2026, 9, 1 + n)).toISOString().slice(0, 10);
  // A posts at 09:00 and 20:00 every day and its evenings earn three times as much; for B it is the other way round.
  const month = (account, morning, evening) => Array.from({ length: 24 }, (_, n) => [["09", morning], ["20", evening]].map(([hour, commission], at) =>
    sale(account, idAt(`${day(n)}T${hour}:00:00`, at), `${day(n)}T${hour}:30:00`, commission + n % 5))).flat();
  const model = modelOf(["A", [...cover("A", "2026-10-01", "2026-12-30"), ...month("A", 100, 300)]], ["B", [...cover("B", "2026-10-01", "2026-12-30"), ...month("B", 300, 100)]]);
  const best = (account) => videoLife(model, { account }, NOW).best_daypart;
  assert.deepEqual(best(["A"]), { index: 3, videos: 24, others: 24, actual_commission: 302, lead: 302 / 102 });
  assert.equal(best(["B"])?.index, 1);
  assert.equal(best(["A", "B"]), null, "together they cancel out");
});

test("the range and status narrow the list, not the life of its videos, and an account is part of a video", () => {
  const id = idAt("2026-10-05T09:00:00");
  const model = modelOf(
    ["A", [...cover("A", "2026-10-01", "2026-12-30"), sale("A", id, "2026-10-05T10:00:00", 100), sale("A", id, "2026-12-10T10:00:00", 300, { status: "pending" })]],
    ["B", [...cover("B", "2026-10-01", "2026-12-30"), sale("B", id, "2026-12-11T10:00:00", 50)]],
  );
  const december = { start: "2026-12-01", end: "2026-12-31" };
  assert.deepEqual(videoLife(model, december, NOW).top.map((row) => [row.account, row.actual_commission, row.shares]), [["A", 300, [0.25, 0, 0.75]], ["B", 50, [0, 0, 1]]]);
  const settled = videoLife(model, { ...december, status: ["settled"] }, NOW);
  assert.deepEqual(settled.top.map((row) => row.account), ["B"]);
  assert.equal(settled.life.videos, 2);
  assert.equal(videoLife(model, { ...december, account: ["B"] }, NOW).life.videos, 1);
  assert.deepEqual(videoLife(modelOf(["A", cover("A", "2026-10-01", "2026-12-30")]), december, NOW).life, { videos: 0, shares: null, median_order_age_days: null });
});

test("the content list learns the type and the day of each id it can read", () => {
  const id = idAt("2026-10-05T09:00:00");
  const model = modelOf(["A", [sale("A", id, "2026-10-06T10:00:00", 1), sale("A", "77", "2026-10-06T10:00:00", 1, { content_type: "LIVE" })]]);
  assert.deepEqual(contentDates(model, [id, "77", "unknown"]), { [id]: { content_type: "Video", posted_at: "2026-10-05T09:00:00" }, 77: { content_type: "LIVE", posted_at: null }, unknown: { content_type: null, posted_at: null } });
});
