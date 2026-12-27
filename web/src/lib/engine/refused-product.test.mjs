import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { refusedProduct } from "./refused-product.ts";
import { buildReportModel } from "./report-model.ts";

let order = 0;
const lines = (count, product_id, status = "settled", extra = {}) => Array.from({ length: count }, () => row(`A|O-${++order}|S-1`, 0, {
  order_date: "2026-12-05 09:00:00", status, product_id, product_name: product_id, gmv: 1000, units_sold: 1, units_refunded: 0, estimated_commission: 100, final_received: status === "settled" ? 100 : null, ...extra,
}));
const refused = (count, id) => lines(count, id, "ineligible");
const returned = (count, id) => lines(count, id, "settled", { units_refunded: 1, final_received: 0 });
// 40 products that earn, so a product that earns nothing is far below the top 20 by commission.
const earning = () => Array.from({ length: 40 }, (_, index) => lines(3, `good-${index}`)).flat();
const report = (rows, extra = {}) => refusedProduct(buildReportModel({ batches: [{ id: "b", order: 1, rows }] }, [{ id: "b", account: "A", filename: "x.xlsx", order: 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedAt: "2026-12-06T00:00:00Z" }],
  { accounts: { A: { displayName: "A", displayOrder: 0, active: true } }, targets: {} }), { start: "2026-12-01", end: "2026-12-31", ...extra });

test("a fully refused product is named even when 40 others earn more", () => {
  assert.deepEqual(report([...earning(), ...refused(30, "bad")]),
    { id: "bad", label: "bad", pending: 0, decided: 30, lost: 30, refunded: 0, lost_commission: 3000, overall_rate: 30 / 150 });
});

test("a settled line with every unit refunded and nothing paid is lost; a partial refund or a payment is not", () => {
  const found = report([...earning(), ...returned(6, "bad")]);
  assert.deepEqual([found.id, found.lost, found.refunded], ["bad", 6, 6]);
  assert.equal(report([...earning(), ...lines(6, "kept", "settled", { units_sold: 2, units_refunded: 1, final_received: 0 })]), null);
  assert.equal(report([...earning(), ...lines(6, "paid", "settled", { units_refunded: 1, final_received: 50 })]), null);
});

test("undecided lines count neither for the product nor for the overall share", () => {
  const found = report([...earning(), ...refused(6, "bad"), ...lines(2, "bad", "pending"), ...lines(1, "bad", "unknown"), ...lines(500, "good-0", "pending")]);
  assert.deepEqual([found.id, found.pending, found.decided, found.lost, found.overall_rate], ["bad", 2, 6, 6, 6 / 126]);
});

test("refusals arrive before the rest settle: a product mostly still waiting is not named", () => {
  // The shop loses a few lines elsewhere too, under five on any one product.
  const shop = () => [...earning(), ...Array.from({ length: 5 }, (_, index) => refused(2, `good-${index}`)).flat()];
  // Ten refused, 190 still waiting: every decided line is lost, but 10 of 200 is under the usual 20 of 330.
  assert.equal(report([...shop(), ...refused(10, "new"), ...lines(190, "new", "pending")]), null);
  assert.equal(report([...shop(), ...refused(10, "new"), ...lines(10, "new", "pending")]).id, "new");
});

test("a line sent back in full with money taken back is lost too", () => {
  assert.equal(report([...earning(), ...lines(6, "bad", "settled", { units_refunded: 1, final_received: -50 })]).lost, 6);
});

test("one lost line without an estimate hides the amount", () => {
  assert.equal(report([...earning(), ...refused(5, "bad"), ...lines(1, "bad", "ineligible", { estimated_commission: 0 })]).lost_commission, null);
});

test("no estimate in the export is no amount, not an amount of zero", () => {
  assert.equal(report([...earning(), ...lines(6, "bad", "ineligible", { estimated_commission: 0 })]).lost_commission, null);
});

test("four lost lines are not enough", () => {
  assert.equal(report([...earning(), ...refused(4, "bad")]), null);
});

test("a renamed product is one product under its latest name, and lines without a product are not named", () => {
  const found = report([...earning(), ...refused(3, "bad"), ...lines(3, "bad", "ineligible", { product_name: "New name", order_date: "2026-12-07 09:00:00" })]);
  assert.deepEqual([found.label, found.lost], ["New name", 6]);
  assert.equal(report([...earning(), ...refused(30, null)]), null);
});

test("a status filter leaves no share to compare", () => {
  // Only settled orders: the refused ones are gone from the view, so a share of the rest would mislead.
  assert.equal(report([...earning(), ...returned(30, "bad")], { status: ["settled"] }), null);
});
