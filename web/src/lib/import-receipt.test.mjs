import assert from "node:assert/strict";
import test from "node:test";

import { confirmRecordMonth, importReceipt } from "./import-receipt.ts";

const row = (order_id, estimated_commission, status = "pending", order_date = "2026-03-10T08:00:00", final_received = null) => ({ order_id, status, estimated_commission, final_received, order_date });
/** history([key, [batch, row], ...]) with every version oldest first. */
const history = (...lines) => new Map(lines.map(([key, ...versions]) => [key, versions.map(([batchId, value]) => ({ batchId, row: value }))]));
const receipt = (lines, batches) => importReceipt(lines, new Set(batches), "2026-01-01", "2026-12-31");

test("an upload that changed nothing has nothing to report", () => {
  const result = receipt(history(["a|1|x", ["old", row("1", 100)]]), ["new"]);
  assert.deepEqual(result, { changedLines: 0, newOrders: 0, settledOrders: 0, settledMoney: 0, commissionChange: 0, ineligibleOrders: 0, ineligibleMoney: 0, unsettledOrders: 0, unsettledMoney: 0, reopenedOrders: 0, reopenedMoney: 0, recordDay: null, recordMonth: null, milestone: null });
});

test("new orders count orders, not lines, and a new line of a known order is not a new order", () => {
  const result = receipt(
    history(
      ["a|1|x", ["new", row("1", 100)]],
      ["a|1|y", ["new", row("1", 50)]],
      ["a|2|x", ["old", row("2", 10)]],
      ["a|2|y", ["new", row("2", 20)]],
      // The same order number under another account is another order.
      ["b|2|x", ["new", row("2", 5)]],
    ),
    ["new"],
  );
  assert.equal(result.newOrders, 2);
  assert.equal(result.changedLines, 4);
  assert.equal(result.commissionChange, 175);
});

test("settled and ineligible moves bring and lose the money of exactly those lines", () => {
  const result = receipt(
    history(
      ["a|1|x", ["old", row("1", 100)], ["new", row("1", 90, "settled", undefined, 80)]],
      ["a|1|y", ["old", row("1", 40)], ["new", row("1", 40, "settled", undefined, 35)]],
      ["a|2|x", ["old", row("2", 70)], ["new", row("2", 70, "ineligible")]],
      // Already settled before: an adjustment is not a new settlement.
      ["a|3|x", ["old", row("3", 30, "settled", undefined, 30)], ["new", row("3", 30, "settled", undefined, 25)]],
      // New and settled at once: a new order, not one that just settled.
      ["a|4|x", ["new", row("4", 10, "settled", undefined, 10)]],
    ),
    ["new"],
  );
  assert.equal(result.settledOrders, 1);
  assert.equal(result.settledMoney, 115);
  assert.equal(result.ineligibleOrders, 1);
  assert.equal(result.ineligibleMoney, 70);
  assert.equal(result.commissionChange, -10 - 70 + 10);
  assert.equal(result.newOrders, 1);
});

test("two files of one upload are measured from before the first to after the last", () => {
  const result = receipt(
    history(["a|1|x", ["f1", row("1", 100)], ["f2", row("1", 100, "settled", undefined, 90)]], ["a|2|x", ["old", row("2", 50)], ["f1", row("2", 60)], ["f2", row("2", 0, "ineligible")]]),
    ["f1", "f2"],
  );
  assert.equal(result.newOrders, 1);
  assert.equal(result.settledOrders, 0);
  assert.equal(result.commissionChange, 50);
  assert.equal(result.ineligibleMoney, 50);
});

const past = [
  ["a|1|x", ["old", row("1", 100, "pending", "2026-02-01T00:00:00")]],
  ["a|2|x", ["old", row("2", 80, "pending", "2026-02-02T00:00:00")]],
];

test("a record is one that beats every earlier day and month", () => {
  const result = receipt(history(...past, ["a|3|x", ["new", row("3", 300, "pending", "2026-03-05T00:00:00")]]), ["new"]);
  assert.deepEqual(result.recordDay, { period: "2026-03-05", value: 300 });
  assert.deepEqual(result.recordMonth, { period: "2026-03", value: 300 });
  // Equal to the best day is no record, and the record month growing is no new record month.
  const same = receipt(history(...past, ["a|3|x", ["new", row("3", 100, "pending", "2026-02-03T00:00:00")]]), ["new"]);
  assert.equal(same.recordDay, null);
  assert.equal(same.recordMonth, null);
});

test("a first import claims no records, and days outside the span do not count", () => {
  const first = receipt(history(["a|1|x", ["new", row("1", 100, "pending", "2026-02-01T00:00:00")]], ["a|2|x", ["new", row("2", 200, "pending", "2026-02-02T00:00:00")]]), ["new"]);
  assert.equal(first.recordDay, null);
  const old = receipt(history(...past, ["a|3|x", ["new", row("3", 999, "pending", "2025-12-31T00:00:00")]]), ["new"]);
  assert.equal(old.recordDay, null);
});

test("a month record needs every earlier month imported in full, as on the dashboard", () => {
  const month = (period, from, length, each) => Array.from({ length }, (_, day) => ({ period: `${period}-${String(day + from).padStart(2, "0")}`, orders: 1, actual_commission: each, coverage: "covered" }));
  const claimed = { recordMonth: { period: "2026-04", value: 194 } };
  const april = month("2026-04", 1, 2, 97);
  assert.equal(confirmRecordMonth(claimed, [...month("2026-03", 30, 2, 95), ...april]).recordMonth, null);
  assert.deepEqual(confirmRecordMonth(claimed, [...month("2026-03", 1, 31, 5), ...april]).recordMonth, claimed.recordMonth);
});

test("an archived account neither sets nor inflates a record", () => {
  const lines = history(
    ["a|1|x", ["old", row("1", 100, "pending", "2026-03-10T08:00:00")]],
    ["a|0|x", ["old", row("0", 90, "pending", "2026-03-09T08:00:00")]],
    ["gone|9|x", ["old", row("9", 500, "pending", "2026-03-11T08:00:00")]],
    ["a|2|x", ["new", row("2", 200, "pending", "2026-03-12T08:00:00")]],
  );
  const result = importReceipt(lines, new Set(["new"]), "2026-01-01", "2026-12-31", new Set(["a"]));
  assert.deepEqual(result.recordDay, { period: "2026-03-12", value: 200 });
  assert.equal(result.changedLines, 1);
});

test("an upload that takes lifetime commission past a step names the highest one, over every imported day", () => {
  const before = row("1", 900_000, "settled", "2024-01-05T08:00:00"); // older than the record window, still lifetime
  const result = receipt(history(["a|1|x", ["old", before]], ["a|2|x", ["new", row("2", 9_500_000)]]), ["new"]);
  assert.equal(result.milestone, 10_000_000);
  assert.equal(receipt(history(["a|1|x", ["old", before]], ["a|2|x", ["new", row("2", 50_000)]]), ["new"]).milestone, null);
});

test("settled lines an upload put back to pending are counted with the money they take away", () => {
  const result = receipt(
    history(
      ["a|1|x", ["mid", row("1", 100, "settled", undefined, 90)], ["late", row("1", 100)]],
      ["a|1|y", ["mid", row("1", 50, "settled", undefined, 45)], ["late", row("1", 50)]],
      // Put back by one file of the upload and settled again by the next: nothing is lost.
      ["a|2|x", ["old", row("2", 10, "settled", undefined, 9)], ["late", row("2", 10)], ["later", row("2", 10, "settled", undefined, 9)]],
      // A newer import still wins over the upload's version: nothing on screen changed.
      ["a|3|x", ["old", row("3", 10, "settled", undefined, 9)], ["late", row("3", 10)], ["newer", row("3", 10, "settled", undefined, 9)]],
    ),
    ["late", "later"],
  );
  assert.equal(result.unsettledOrders, 1);
  assert.equal(result.unsettledMoney, 135);
});

test("ineligible lines an upload put back to pending are counted with the commission they add back", () => {
  const result = receipt(
    history(
      ["a|1|x", ["mid", row("1", 100, "ineligible")], ["late", row("1", 100)]],
      ["a|1|y", ["mid", row("1", 50, "ineligible")], ["late", row("1", 50)]],
      ["a|2|x", ["mid", row("2", 10, "ineligible")], ["late", row("2", 10, "settled")]],
    ),
    ["late"],
  );
  assert.equal(result.reopenedOrders, 1);
  assert.equal(result.reopenedMoney, 150);
  assert.equal(result.unsettledOrders, 0);
});

// An undone file imported again keeps its old place, so a newer import may still be the one on screen.
test("lines a newer import still wins are not reported as changed by the upload", () => {
  const nothing = { changedLines: 0, newOrders: 0, settledOrders: 0, settledMoney: 0, commissionChange: 0, ineligibleOrders: 0, ineligibleMoney: 0, unsettledOrders: 0, unsettledMoney: 0, reopenedOrders: 0, reopenedMoney: 0, recordDay: null, recordMonth: null, milestone: null };
  assert.deepEqual(receipt(history(["a|1|x", ["again", row("1", 100)], ["newer", row("1", 200)]]), ["again"]), nothing);
  // A line only the upload has is new; its order was already there with the newer import's line.
  const result = receipt(history(["a|1|x", ["again", row("1", 100)], ["newer", row("1", 200)]], ["a|1|y", ["again", row("1", 50)]]), ["again"]);
  assert.equal(result.changedLines, 1);
  assert.equal(result.newOrders, 0);
  assert.equal(result.commissionChange, 50);
});
