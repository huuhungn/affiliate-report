import assert from "node:assert/strict";
import test from "node:test";
import { MILESTONES, milestonePassed, nextMilestone } from "../milestones.ts";
import { row } from "./engine-testkit.mjs";
import { bestRace, contentWorth, extraPerMonth, fundProgress, keepRate, milestones, nightOrders, race, standing } from "./race.ts";
import { buildReportModel, resolveAccounts } from "./report-model.ts";

const settings = { accounts: { A: { displayName: "A", displayOrder: 0, active: true }, B: { displayName: "B", displayOrder: 1, active: true }, OLD: { displayName: "OLD", displayOrder: 2, active: false } }, targets: {} };
const ALL = resolveAccounts(settings, null);

let number = 0;
const sale = (account, at, commission, extra = {}) =>
  row(`${account}|O-${++number}|S-1`, 0, { order_date: at.length === 10 ? `${at} 12:00:00` : at, status: "settled", estimated_commission: commission, final_received: commission, settlement_date: null, content_id: null, ...extra });
/** One batch per [account, rows, importedAt]; its coverage runs from its first to its last order day. Imported the day after it when not said. */
const dayAfter = (rows) => new Date(Date.parse(`${rows.map((item) => item.order_date.slice(0, 10)).sort().at(-1)}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const modelOf = (...batches) => buildReportModel(
  { batches: batches.map(([, rows], at) => ({ id: `b${at}`, order: at + 1, rows })) },
  batches.map(([account, rows, imported], at) => ({ id: `b${at}`, account, filename: "x.xlsx", order: Date.parse(`${imported ?? dayAfter(rows)}T12:00:00+07:00`), stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" })),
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
  const slower = race(modelOf(["A", [...daily("A", "2026-11-01", "2026-11-30", 100), ...daily("A", "2026-12-01", "2026-12-25", 50)]]), ALL, "2026-12-26");
  const behind = standing(slower, slower.last);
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

test("the best month crosses the year, is the one that earned most even with days missing, and takes the earliest on a tie", () => {
  const model = modelOf(["A", [
    ...daily("A", "2026-09-20", "2026-09-30", 1000), // starts mid month: 11,000 is not a whole month
    ...daily("A", "2026-10-01", "2026-10-31", 100), ...daily("A", "2026-11-01", "2026-11-30", 50),
    ...daily("A", "2026-12-01", "2026-12-31", 100), ...daily("A", "2027-01-01", "2027-01-09", 900),
  ]]);
  const run = race(model, ALL, "2027-01-10");
  // A partial month can only be lower than the truth, so what it did earn is enough to be the best.
  assert.deepEqual([run.best.month, run.best.total, run.best.complete], ["2026-09", 11_000, false]);
  const whole = race(modelOf(["A", [...daily("A", "2026-10-01", "2026-10-31", 100), ...daily("A", "2026-11-01", "2026-11-30", 50), ...daily("A", "2026-12-01", "2026-12-31", 100), ...daily("A", "2027-01-01", "2027-01-09", 900)]]), ALL, "2027-01-10");
  assert.equal(whole.best.month, "2026-10", "October and December both earned 3,100");
  assert.equal(run.last.month, "2026-12");
  assert.equal(run.current.at(-1), 8100);
  assert.ok(whole.current.at(-1) > whole.best.total, "the current month is the best so far and still races a past one");
  // It says how much of the month was imported.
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

test("an account with few orders does not drag the race back to its last order", () => {
  const model = modelOf(
    ["A", [...daily("A", "2026-11-01", "2026-11-30", 100), ...daily("A", "2026-12-01", "2026-12-26", 100)], "2026-12-27"],
    ["B", [...daily("B", "2026-11-01", "2026-11-30", 1), ...daily("B", "2026-12-01", "2026-12-02", 1)], "2026-12-27"],
  );
  const run = race(model, ALL, "2026-12-27");
  assert.deepEqual([run.cutoff, run.holding], ["2026-12-26", []]);
});

test("both sides of the race hold the same accounts, and an account missing a side is named", () => {
  const a = [...daily("A", "2026-11-01", "2026-11-30", 100), ...daily("A", "2026-12-01", "2026-12-26", 120)];
  const stopped = race(modelOf(["A", a, "2026-12-27"], ["B", daily("B", "2026-11-01", "2026-11-30", 100), "2026-12-01"]), ALL, "2026-12-27");
  assert.equal(standing(stopped, stopped.last).diff, 26 * 20, "B has no December, so its November is not raced against");
  assert.deepEqual([stopped.last.leftOut, stopped.last.total], [["B"], 3000]);
  const fresh = race(modelOf(["A", a, "2026-12-27"], ["B", daily("B", "2026-12-01", "2026-12-26", 1000), "2026-12-27"]), ALL, "2026-12-27");
  assert.equal(standing(fresh, fresh.last).diff, 26 * 20, "B has no November, so its December does not win the race");
  assert.deepEqual(fresh.last.leftOut, ["B"]);
  assert.equal(fresh.current.at(-1), 26 * 1120, "without a ghost the line still holds every account");
});

test("days of an account nothing was imported for, before the cutoff, are counted", () => {
  const a = [...daily("A", "2026-11-01", "2026-11-30", 100), ...daily("A", "2026-12-01", "2026-12-26", 100)];
  const model = modelOf(["A", a, "2026-12-27"], ["B", daily("B", "2026-11-01", "2026-12-05", 100), "2026-12-06"], ["B", daily("B", "2026-12-20", "2026-12-26", 100), "2026-12-27"]);
  const run = race(model, ALL, "2026-12-27");
  assert.deepEqual([run.cutoff, run.gaps], ["2026-12-26", [{ account: "B", days: 14 }]]);
  assert.equal(run.last.complete, true);
});

test("data that stops early asks nothing per day", () => {
  const model = modelOf(["A", [...daily("A", "2026-11-01", "2026-11-30", 100), ...daily("A", "2026-12-01", "2026-12-05", 10)]]);
  const run = race(model, ALL, "2026-12-27");
  assert.equal(standing(run, run.last).perDay, null);
});

test("an old file imported again today is not a break", () => {
  const rows = [...daily("A", "2026-12-01", "2026-12-20", 100)];
  const old = rows.slice(0, 5);
  assert.equal(race(modelOf(["A", rows, "2026-12-21"], ["A", old, "2026-12-27"]), ALL, "2026-12-27").gap, false);
});

test("a settled order refunded in full is not counted as kept", () => {
  const rows = [...daily("A", "2026-09-01", "2026-09-19", 100), sale("A", "2026-09-20", 100, { units_sold: 2, units_refunded: 2, final_received: 0 })];
  assert.equal(keepRate(modelOf(["A", rows]).lines, "2026-12-26"), 0.95);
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
  assert.deepEqual(nightOrders(model, ALL), { morning: "2026-12-25", last: { orders: 2, commission: 350 }, month: { orders: 4, commission: 1550 } }, "the night of November 30 ends in December");
  assert.equal(nightOrders(modelOf(["A", [at("2026-12-25 00:00:00", 100)]]), ALL), null);
  // A night over a month edge belongs to the month of its morning.
  const edge = nightOrders(modelOf(["A", [at("2026-11-30 23:10:00", 1), at("2026-11-30 23:50:00", 2), at("2026-12-01 02:00:00", 4)]]), ALL);
  assert.deepEqual([edge.morning, edge.last, edge.month], ["2026-12-01", { orders: 3, commission: 7 }, { orders: 3, commission: 7 }]);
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
  // A start day still ahead: the pace runs from then, never to a date before it.
  assert.equal(fundProgress(model, ALL, { price: 1_000, since: "2027-01-10" }, "2026-12-26").fullOn, "2027-01-13");
  // A pace that stopped over 30 days ago says nothing about what comes next.
  assert.deepEqual(fundProgress(model, ALL, { price: 20_000, since: "2026-12-01" }, "2027-03-01").perDay, null);
  assert.equal(fundProgress(modelOf(["A", [sale("A", "2026-12-01", 1, { status: "pending" })]]), ALL, { price: 10, since: "2026-12-01" }, "2026-12-26").perDay, null);
});

test("the widget's race: the best month at the same day, only when the missing days cannot turn it round", () => {
  const november = daily("A", "2026-11-01", "2026-11-30", 1000);
  const at = (...december) => bestRace(race(modelOf(["A", [...november, ...december]]), ALL, "2026-12-11"));
  const upTo = { month: "2026-11", cutoff: "2026-12-10" };
  assert.deepEqual(at(...daily("A", "2026-12-01", "2026-12-10", 1500)), { kind: "ahead", amount: 5000, ...upTo });
  assert.deepEqual(at(...daily("A", "2026-12-01", "2026-12-10", 400)), { kind: "behind", amount: 6000, ...upTo });
  assert.deepEqual(at(...daily("A", "2026-12-01", "2026-12-10", 1000)), { kind: "level", amount: 0, ...upTo });
  assert.deepEqual(at(...daily("A", "2026-12-01", "2026-12-10", 4000)), { kind: "passed", amount: 10_000, ...upTo });
  // A first month, and a month with no day of data yet, have nothing fair to say.
  assert.equal(bestRace(race(modelOf(["A", november]), ALL, "2026-11-20")), null);
  assert.equal(bestRace(race(modelOf(["A", november]), ALL, "2026-12-01")), null);

  // Days missing from the best month can only raise it: "behind" still holds, "ahead" may not.
  const half = daily("A", "2026-11-16", "2026-11-30", 1000);
  const partial = (commission) => bestRace(race(modelOf(["A", [...half, ...daily("A", "2026-12-01", "2026-12-20", commission)]]), ALL, "2026-12-21"));
  assert.equal(partial(5000), null);
  assert.equal(partial(10).kind, "behind");

  // Days missing from this month can only raise it: "ahead" still holds, "behind" may not.
  const gappy = (commission) => bestRace(race(modelOf(
    ["A", november],
    ["A", daily("A", "2026-12-01", "2026-12-03", commission)],
    ["A", daily("A", "2026-12-08", "2026-12-10", commission)],
  ), ALL, "2026-12-11"));
  assert.equal(gappy(10), null);
  assert.equal(gappy(5000).kind, "ahead");
});

test("the widget's race says nothing when an account left out of it earned in either month", () => {
  const a = [...daily("A", "2026-11-01", "2026-11-30", 1000), ...daily("A", "2026-12-01", "2026-12-10", 4000)];
  const said = (b, commission = a) => bestRace(race(modelOf(["A", commission], ["B", b, "2026-12-11"]), ALL, "2026-12-11"));
  // B earned in the best month and has no December file: "past the best month" would leave its share out.
  assert.equal(said(daily("B", "2026-11-01", "2026-11-30", 1_000_000)), null);
  // B sells only since December: "behind" would leave its share out.
  assert.equal(said(daily("B", "2026-12-01", "2026-12-10", 1_000_000), [...daily("A", "2026-11-01", "2026-11-30", 1000), ...daily("A", "2026-12-01", "2026-12-10", 100)]), null);
  // A shop that stopped long ago has nothing in either month.
  assert.equal(said(daily("B", "2026-09-01", "2026-09-05", 10)).kind, "passed");
});

test("a video is worth only what its first `days` days earned, and counts once those days are over", () => {
  const cover = [sale("A", "2026-09-01", 0), sale("A", "2026-12-25", 0)];
  // Ten videos: 100 on the day they are posted, 9000 more a week later.
  const ten = Array.from({ length: 10 }, (_, n) => [video("2026-11-01", 100, n), sale("A", "2026-11-08", 9000, { content_type: "Video", content_id: idAt("2026-11-01", n) })]).flat();
  assert.deepEqual(contentWorth(modelOf(["A", [...cover, ...ten]]), ALL, "2026-12-26", "video", 5), { count: 10, median: 100 });
  assert.equal(contentWorth(modelOf(["A", [...cover, ...ten]]), ALL, "2026-12-26", "video").median, 9100);
  // Posted 5 days ago: its 5 days are over; posted 4 days ago: not yet.
  const fresh = [video("2026-12-21", 1, 90), video("2026-12-22", 1, 91)];
  assert.equal(contentWorth(modelOf(["A", [...cover, ...ten, ...fresh]]), ALL, "2026-12-26", "video", 5).count, 11);
});
