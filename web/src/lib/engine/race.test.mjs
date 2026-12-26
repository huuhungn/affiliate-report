import assert from "node:assert/strict";
import test from "node:test";
import { MILESTONES, milestonePassed, nextMilestone } from "../milestones.ts";
import { row } from "./engine-testkit.mjs";
import { contentWorth, extraPerMonth, fundProgress, keepRate, milestones, nightOrders, race, standing } from "./race.ts";
import { buildReportModel, resolveAccounts } from "./report-model.ts";

const settings = { accounts: { A: { displayName: "A", displayOrder: 0, active: true }, B: { displayName: "B", displayOrder: 1, active: true }, OLD: { displayName: "OLD", displayOrder: 2, active: false } }, targets: {} };
const ALL = resolveAccounts(settings, null);

let number = 0;
const sale = (account, at, commission, extra = {}) =>
  row(`${account}|O-${++number}|S-1`, 0, { order_date: at.length === 10 ? `${at} 12:00:00` : at, status: "settled", estimated_commission: commission, final_received: commission, settlement_date: null, content_id: null, ...extra });
/** One batch per [account, rows, importedAt]; its coverage runs from its first to its last order day. */
const modelOf = (...batches) => buildReportModel(
  { batches: batches.map(([, rows], at) => ({ id: `b${at}`, order: at + 1, rows })) },
  batches.map(([account, , imported], at) => ({ id: `b${at}`, account, filename: "x.xlsx", order: imported ? Date.parse(`${imported}T12:00:00+07:00`) : at + 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" })),
  settings,
);
/** One order of `commission` on each day of first..last. */
const daily = (account, first, last, commission) => {
  const rows = [];
  for (let at = Date.parse(`${first}T00:00:00Z`); at <= Date.parse(`${last}T00:00:00Z`); at += 86_400_000) rows.push(sale(account, new Date(at).toISOString().slice(0, 10), commission));
  return rows;
};

test("the race runs to the last imported day, never today, and both months are read at that day", () => {
  const model = modelOf(["A", [...daily("A", "2026-11-01", "2026-11-30", 100), ...daily("A", "2026-12-01", "2026-12-26", 150)]]);
  const run = race(model, ALL, "2026-12-26");
  assert.equal(run.cutoff, "2026-12-25");
  assert.equal(run.current.length, 25);
  const at = standing(run, run.last);
  assert.deepEqual([at.day, at.now, at.then, at.diff, at.daysLeft], [25, 3750, 2500, 1250, 6]);
  assert.equal(at.perDay, null, "the whole month of the ghost is already behind");
  const behind = standing(race(modelOf(["A", [...daily("A", "2026-11-01", "2026-11-30", 100), ...daily("A", "2026-12-01", "2026-12-25", 50)]]), ALL, "2026-12-26"), run.last);
  assert.equal(behind.diff, -1250);
  assert.equal(behind.perDay, (3000 - 1250) / 6);
});

test("months of 28 to 31 days: a shorter ghost is read at its end", () => {
  const model = modelOf(["A", [...daily("A", "2027-02-01", "2027-02-28", 100), ...daily("A", "2027-03-01", "2027-03-30", 100)]]);
  const run = race(model, ALL, "2027-03-31");
  assert.equal(run.days, 31);
  assert.equal(run.last.cumulative.length, 28);
  const at = standing(run, run.last);
  assert.deepEqual([at.day, at.then, at.diff, at.daysLeft], [30, 2800, 200, 1]);
});

test("the best month crosses the year, prefers whole months and takes the earliest on a tie", () => {
  const model = modelOf(["A", [
    ...daily("A", "2026-09-20", "2026-09-30", 1000), // starts mid month: 11,000 is not a whole month
    ...daily("A", "2026-10-01", "2026-10-31", 100), ...daily("A", "2026-11-01", "2026-11-30", 50),
    ...daily("A", "2026-12-01", "2026-12-31", 100), ...daily("A", "2027-01-01", "2027-01-09", 900),
  ]]);
  const run = race(model, ALL, "2027-01-10");
  assert.equal(run.best.month, "2026-10", "October and December both earned 3,100");
  assert.equal(run.last.month, "2026-12");
  assert.equal(run.current.at(-1), 8100);
  assert.ok(run.current.at(-1) > run.best.total, "the current month is the best so far and still races a past one");
  // Without a whole month, the best of what was imported stands in and says how much that is.
  const partial = race(modelOf(["A", daily("A", "2026-12-20", "2027-01-02", 10)]), ALL, "2027-01-03");
  assert.deepEqual([partial.best.month, partial.best.importedDays, partial.best.complete], ["2026-12", 12, false]);
});

test("a new month has no line yet, and an account imported less far holds the day back", () => {
  const november = daily("A", "2026-11-01", "2026-11-30", 100);
  const first = race(modelOf(["A", november]), ALL, "2026-12-01");
  assert.deepEqual([first.cutoff, first.current, first.dataUpTo, standing(first, first.last)], [null, [], "2026-11-30", null]);

  const model = modelOf(["A", [...november, ...daily("A", "2026-12-01", "2026-12-20", 100)]], ["B", daily("B", "2026-12-01", "2026-12-05", 1)]);
  const run = race(model, ALL, "2026-12-26");
  assert.deepEqual([run.cutoff, run.holding, run.dataUpTo], ["2026-12-05", ["B"], "2026-12-20"]);
  const stale = race(modelOf(["A", daily("A", "2026-12-01", "2026-12-20", 100)], ["B", daily("B", "2026-10-01", "2026-10-05", 1)]), ALL, "2026-12-26");
  assert.deepEqual([stale.cutoff, stale.holding, stale.absent], ["2026-12-20", [], ["B"]]);
});

test("archived accounts stay out, as on the dashboard", () => {
  const model = modelOf(["A", daily("A", "2026-12-01", "2026-12-02", 100)], ["OLD", daily("OLD", "2026-11-01", "2026-12-25", 999)]);
  const run = race(model, ALL, "2026-12-26");
  assert.deepEqual([run.current.at(-1), run.best, run.dataUpTo], [200, null, "2026-12-02"]);
  assert.equal(milestones(model, ALL).total, 200);
  assert.equal(nightOrders(model, ALL), null);
});

test("pending commission counts at the share that survived before, the same in both months", () => {
  const old = [...daily("A", "2026-09-01", "2026-09-18", 100), ...[1, 2].map(() => sale("A", "2026-09-19", 100, { status: "ineligible" }))];
  assert.equal(keepRate(modelOf(["A", old]).lines, "2026-12-26"), 0.9);
  assert.equal(keepRate(modelOf(["A", old.slice(1)]).lines, "2026-12-26"), null, "19 decided lines say too little");
  const model = modelOf(["A", [...old, sale("A", "2026-11-01", 1000, { status: "pending" }), sale("A", "2026-12-01", 1000, { status: "pending" }), sale("A", "2026-12-02", 100)]]);
  const run = race(model, ALL, "2026-12-03");
  assert.deepEqual([run.keep, run.current, run.last.total, run.pending], [0.9, [900, 1000], 900, 1000]);
});

test("a gap is three whole days without an order before the latest import", () => {
  const rows = daily("A", "2026-12-01", "2026-12-20", 100);
  assert.equal(race(modelOf(["A", rows, "2026-12-23"]), ALL, "2026-12-26").gap, false);
  assert.equal(race(modelOf(["A", rows, "2026-12-24"]), ALL, "2026-12-26").gap, true);
});

/** A 19-digit id posted at that Vietnam time; `n` tells videos of the same second apart. */
const idAt = (day, n = 0) => String((BigInt(Date.parse(`${day}T09:00:00+07:00`) / 1000) << 32n) | BigInt(n));
const video = (day, commission, n, extra = {}) => sale("A", day, commission, { content_type: "Video", content_id: idAt(day, n), ...extra });

test("a video is worth the median of its first 30 days, and only from 10 videos at least 30 days old", () => {
  const cover = [sale("A", "2026-09-01", 0), sale("A", "2026-12-25", 0)];
  const nine = Array.from({ length: 9 }, (_, n) => video("2026-10-01", (n + 1) * 1000, n));
  // Day 31 is outside, and a video 29 days old is not counted yet.
  const later = sale("A", "2026-10-31", 500_000, { content_type: "Video", content_id: idAt("2026-10-01", 0) });
  const young = video("2026-11-27", 900_000, 20);
  assert.deepEqual(contentWorth(modelOf(["A", [...cover, ...nine, later, young]]), ALL, "2026-12-26", "video"), { count: 9, median: null });
  const tenth = video("2026-11-26", 10_000, 30);
  assert.deepEqual(contentWorth(modelOf(["A", [...cover, ...nine, later, young, tenth]]), ALL, "2026-12-26", "video"), { count: 10, median: 5500 });
  assert.equal(contentWorth(modelOf(["A", [...cover, ...nine]]), ALL, "2026-12-26", "live").count, 0);
  // A video whose first 30 days were never fully imported would look poorer than it was.
  assert.equal(contentWorth(modelOf(["A", nine], ["A", [sale("A", "2026-12-25", 0)]]), ALL, "2026-12-26", "video").count, 0);
  assert.equal(extraPerMonth(5500, 3), 71_000);
});

test("night orders are those of 23:00-06:00, counted once per order, and never invented from a date without hours", () => {
  const at = (when, commission, extra) => sale("A", when, commission, extra);
  const split = at("2026-12-24 23:30:00", 100);
  const model = modelOf(["A", [
    split, { ...split, business_key: split.business_key.replace("S-1", "S-2"), estimated_commission: 50 },
    at("2026-12-25 05:59:59", 200), at("2026-12-25 06:00:00", 999), at("2026-12-25 22:59:59", 999),
    at("2026-12-03 01:00:00", 400), at("2026-11-30 23:00:00", 800), at("2026-12-04 00:00:00", 999),
  ]]);
  assert.deepEqual(nightOrders(model, ALL), { morning: "2026-12-25", last: { orders: 2, commission: 350 }, month: { orders: 3, commission: 750 } });
  assert.equal(nightOrders(modelOf(["A", [at("2026-12-25 00:00:00", 100)]]), ALL), null);
});

test("milestones are dated by the order day that passed them, several at once", () => {
  assert.deepEqual(MILESTONES.slice(0, 4), [1_000_000, 5_000_000, 10_000_000, 20_000_000]);
  const model = modelOf(["A", [sale("A", "2026-10-01", 900_000), sale("A", "2026-10-03", 9_200_000), sale("A", "2026-10-02", 100_000)]]);
  assert.deepEqual(milestones(model, ALL), {
    total: 10_200_000, next: 20_000_000,
    passed: [{ amount: 1_000_000, day: "2026-10-02" }, { amount: 5_000_000, day: "2026-10-03" }, { amount: 10_000_000, day: "2026-10-03" }],
  });
  assert.equal(milestonePassed(900_000, 10_200_000), 10_000_000);
  assert.equal(milestonePassed(1_000_000, 4_999_999), null);
  assert.equal(nextMilestone(1e15), null);
});

test("the dream fund counts money settled since its start and reads the pace from the last 30 settled days", () => {
  const paid = (settled, money) => sale("A", "2026-10-01", money, { settlement_date: `${settled} 00:00:00`, final_received: money });
  const model = modelOf(["A", [paid("2026-10-20", 5_000), paid("2026-11-25", 1_000), paid("2026-12-01", 3_000), paid("2026-12-20", 6_000), sale("A", "2026-12-01", 9_999, { status: "pending", final_received: 9_999 })]]);
  // 30 days up to December 20 start on November 21: 10,000 in them, 333.33 a day.
  assert.deepEqual(fundProgress(model, ALL, { price: 20_000, since: "2026-12-01" }, "2026-12-26"), { saved: 9_000, left: 11_000, perDay: 10_000 / 30, paceTo: "2026-12-20", fullOn: "2027-01-28" });
  assert.deepEqual(fundProgress(model, ALL, { price: 9_000, since: "2026-12-01" }, "2026-12-26"), { saved: 9_000, left: 0, perDay: 10_000 / 30, paceTo: "2026-12-20", fullOn: null });
  assert.equal(fundProgress(model, ALL, { price: 1e12, since: "2026-12-01" }, "2026-12-26").fullOn, null);
  assert.equal(fundProgress(modelOf(["A", [sale("A", "2026-12-01", 1, { status: "pending" })]]), ALL, { price: 10, since: "2026-12-01" }, "2026-12-26").perDay, null);
});
