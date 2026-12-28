import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { rateCut, rateRise } from "./rate-cut.ts";
import { buildReportModel } from "./report-model.ts";

let order = 0;
/** One order on each day from `day` on, at each of the given rates (percent of a GMV of 100000). */
const sold = (day, rates, extra = {}) => rates.map((rate, index) => row(`A|O-${++order}|S-1`, 0, {
  order_date: `2026-12-${String(day + index).padStart(2, "0")} 09:00:00`, product_id: "p", product_name: "Mug", order_type: "normal", commission_type: "standard", gmv: 100_000, estimated_commission: rate * 1000, ...extra,
}));
const same = (count, rate) => Array(count).fill(rate);
const settings = { accounts: { A: { displayName: "A", displayOrder: 0, active: true }, B: { displayName: "B", displayOrder: 1, active: true } }, targets: {} };
const report = (rows, extra = {}, find = rateCut) => find(buildReportModel({ batches: [{ id: "b", order: 1, rows }] }, [{ id: "b", account: "A", filename: "x.xlsx", order: 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: null }], settings), extra);

test("a drop is named with both rates, its first day and its orders", () => {
  assert.deepEqual(report([...sold(1, same(8, 10)), ...sold(9, same(6, 8))]),
    { id: "p", label: "Mug", account: "A", order_type: "normal", old_rate: 0.1, new_rate: 0.08, since: "2026-12-09", orders: 6 });
});

test("a steady rate, a raise, a small drop and a drop that was undone are not named", () => {
  assert.equal(report(sold(1, same(20, 10))), null);
  assert.equal(report([...sold(1, same(8, 8)), ...sold(9, same(8, 10))]), null);
  assert.equal(report([...sold(1, same(8, 10)), ...sold(9, same(8, 9))]), null);
  assert.equal(report([...sold(1, same(8, 10)), ...sold(9, same(8, 8)), ...sold(17, [10])]), null);
});

test("a rate that went up and part of the way back is a drop, not also a rise", () => {
  const rows = [...sold(1, same(10, 8)), ...sold(11, same(6, 12)), ...sold(17, same(8, 10))];
  assert.equal(report(rows).new_rate, 0.1);
  assert.equal(report(rows, {}, rateRise), null);
});

test("five orders are needed on both sides, and lines of one order count once", () => {
  assert.equal(report([...sold(1, same(8, 10)), ...sold(9, same(4, 8))]), null);
  assert.equal(report([...sold(1, same(4, 10)), ...sold(5, same(8, 8))]), null);
  const oneOrder = same(6, 8).map((rate, index) => row(`A|O-one|S-${index}`, 0, { ...sold(9, [rate])[0], business_key: `A|O-one|S-${index}`, order_id: "O-one" }));
  assert.equal(report([...sold(1, same(8, 10)), ...oneOrder]), null);
});

test("shop-ads orders and other accounts are not compared with normal orders", () => {
  assert.equal(report([...sold(1, same(8, 10)), ...sold(9, same(8, 6), { order_type: "ads" })]), null);
  const other = sold(9, same(8, 6)).map((line) => ({ ...line, business_key: line.business_key.replace("A|", "B|") }));
  assert.equal(report([...sold(1, same(8, 10)), ...other]), null);
});

test("vouchers make single lines read too low: they are no drop, and do not hide or move a real one", () => {
  assert.equal(report([...sold(1, same(8, 10)), ...sold(9, [8, 7.1, 8.3, 6, 7.6, 5])]), null);
  const found = report([...sold(1, [10, 10, 7, 10, 10, 10, 8.8, 10, 6]), ...sold(10, [8, 8, 5, 8, 8, 6.5, 8])]);
  assert.deepEqual([found.old_rate, found.new_rate, found.since], [0.1, 0.08, "2026-12-10"]);
});

test("the older orders may be from before the period, but the product must sell in it and the drop be recent", () => {
  const rows = [...sold(1, same(8, 10)), ...sold(9, same(6, 8))];
  assert.equal(report(rows, { start: "2026-12-10", end: "2026-12-31" }).since, "2026-12-09");
  assert.equal(report(rows, { start: "2026-12-20", end: "2026-12-31" }), null);
  assert.equal(report(rows, { end: "2026-12-10" }), null);
  const later = sold(1, [10], { product_id: "q" }).map((line) => ({ ...line, order_date: "2027-01-09 09:00:00" }));
  assert.equal(report([...rows, ...later]), null);
  assert.equal(report(rows, { status: ["settled"] }), null);
});

test("a period that ends before the newest order gets no answer, since the rate may have moved again", () => {
  const rows = [...sold(1, same(8, 10)), ...sold(9, same(6, 8))];
  assert.equal(report(rows, { end: "2026-12-13" }), null);
  assert.equal(report(rows, { end: "2026-12-14" }).new_rate, 0.08);
});

test("of two drops the one that costs more is named", () => {
  const drop = (id, gmv) => [...sold(1, same(8, 10)), ...sold(9, same(6, 8))].map((line) => ({ ...line, product_id: id, gmv, estimated_commission: (line.estimated_commission / 100_000) * gmv }));
  assert.equal(report([...drop("small", 50_000), ...drop("large", 500_000), ...drop("middle", 100_000)]).id, "large");
});

const raised = (rows, extra) => report(rows, extra, rateRise);

test("a raise is named with both rates, its first day and its orders", () => {
  assert.deepEqual(raised([...sold(1, same(8, 8)), ...sold(9, same(6, 10))]),
    { id: "p", label: "Mug", account: "A", order_type: "normal", old_rate: 0.08, new_rate: 0.1, since: "2026-12-09", orders: 6 });
});

test("a steady rate, a drop, a small raise, a raise that was undone, too few orders and other order types are no raise", () => {
  assert.equal(raised(sold(1, same(20, 10))), null);
  assert.equal(raised([...sold(1, same(8, 10)), ...sold(9, same(8, 8))]), null);
  assert.equal(raised([...sold(1, same(8, 9)), ...sold(9, same(8, 10))]), null);
  assert.equal(raised([...sold(1, same(8, 8)), ...sold(9, same(8, 10)), ...sold(17, same(5, 8))]), null);
  assert.equal(raised([...sold(1, same(8, 8)), ...sold(9, same(4, 10))]), null);
  assert.equal(raised([...sold(1, same(4, 8)), ...sold(5, same(8, 10))]), null);
  assert.equal(raised([...sold(1, same(8, 8)), ...sold(9, same(8, 10), { order_type: "ads" })]), null);
});

test("the end of a voucher is no raise, and vouchers on the newer orders do not hide one", () => {
  assert.equal(raised([...sold(1, [10, 7, 7, 8, 10, 7, 6, 8, 7, 7]), ...sold(11, same(8, 10))]), null);
  const found = raised([...sold(1, [8, 8, 7, 8, 8, 8, 8, 8]), ...sold(9, [10, 7, 10, 10, 6, 10, 10, 9])]);
  assert.deepEqual([found.old_rate, found.new_rate, found.since], [0.08, 0.1, "2026-12-09"]);
});
