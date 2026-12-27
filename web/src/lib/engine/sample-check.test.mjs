import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { verdictText } from "../sample-check-text.ts";
import { buildReportModel } from "./report-model.ts";
import { sampleCheck } from "./sample-check.ts";

const NAME = "Đèn ngủ";
const TODAY = "2026-12-27";

/** Settled lines of other products, the usual share: they also make A and B imported from `first` to `last`. */
const usual = (first = "2026-11-01", last = "2026-12-20", count = 100) =>
  ["A", "B"].flatMap((account) => Array.from({ length: count / 2 }, (_, index) => ({ account, product_name: "Khác", order_date: `${index ? last : first} 10:00:00` })));
const lines = (count, extra = {}) => Array.from({ length: count }, () => ({ ...extra }));
const refusedLines = (count, extra = {}) => lines(count, { status: "ineligible", ...extra });

/** Each group is one import of one account per account it names, as real imports are; a line is its own order unless it names one. */
function model(...groups) {
  let next = 0;
  const accounts = Object.fromEntries(["A", "B"].map((code, at) => [code, { displayName: code, displayOrder: at, active: true }]));
  const imports = groups.flatMap((group, at) => Object.keys(accounts).map((account) => ({
    account,
    id: `b${at}${account}`,
    order: at + 1,
    rows: group.filter((line) => (line.account ?? "A") === account).map(({ order, ...line }) => {
      next++;
      return row(`${account}|${order ?? `O-${next}`}|S-${next}`, 0, { status: "settled", estimated_commission: 10, product_name: NAME, order_date: "2026-11-15 10:00:00", ...line });
    }),
  })));
  const stats = { inserted: 0, updated: 0, unchanged: 0, rejected: 0 };
  const metas = imports.map(({ id, order, account }) => ({ id, account, filename: "x.xlsx", order, stats, uploadedByLabel: "" }));
  return buildReportModel({ batches: imports }, metas, { accounts, targets: {} });
}

const back = (posted_day = "2026-11-01", account = "A", product_name = NAME) => ({ account, product_name, posted_day });
const check = (rows, returned = [], { names = [NAME], accounts = ["A", "B"], today = TODAY } = {}) => sampleCheck(model(rows), accounts, names, returned, today);
const one = (...args) => check(...args)[0];

test("refused: five lost lines, not four, over both accounts; a full refund is lost, a partial one is not", () => {
  const four = [...usual(), ...refusedLines(2), ...refusedLines(2, { account: "B" })];
  assert.equal(one(four).verdict, "unclear");
  const five = one([...four, ...refusedLines(1)]);
  assert.deepEqual([five.verdict, five.lost, five.decided, five.usual_lost], ["refused", 5, 5, 5 / 105]);
  const refunded = { units_sold: 2, units_refunded: 2, final_received: null };
  assert.equal(one([...four, refunded]).verdict, "refused");
  assert.equal(one([...four, { ...refunded, units_refunded: 1 }]).verdict, "unclear");
  // Pending and unknown lines are undecided, so they are no part of either share.
  const undecided = one([...four, ...refusedLines(1), ...lines(3, { status: "pending" }), ...lines(3, { status: "unknown" })]);
  assert.deepEqual([undecided.decided, undecided.orders, undecided.unknown, undecided.usual_lost], [5, 3, 3, 5 / 105]);
  // A line without a product name counts in the usual share only.
  const nameless = one([...usual(), ...refusedLines(1, { product_name: null })]);
  assert.deepEqual([nameless.decided, nameless.usual_lost], [0, 1 / 101]);
});

test("refused only against the usual share, and it comes before the other verdicts", () => {
  const rows = [...refusedLines(5), ...lines(3, { account: "B" })];
  // Everything else is refused as often: nothing stands out.
  assert.equal(one([...usual(), ...refusedLines(100, { product_name: "Khác" }), ...rows]).verdict, "sells");
  assert.equal(one([...usual(), ...rows]).verdict, "refused");
  // With two empty samples too.
  assert.equal(one([...usual(), ...refusedLines(5)], [back(), back()]).verdict, "refused");
});

test("nothing: two empty returned samples, not one, and only when no account sold the name", () => {
  assert.equal(one(usual(), [back()]).verdict, "unclear");
  const two = one(usual(), [back(), back("2026-11-02")]);
  assert.deepEqual([two.verdict, two.empty_samples, two.orders], ["nothing", 2, 0]);
  // Sold on A only: the samples of B are not empty either.
  const sold = [...usual(), ...lines(3)];
  const onB = one(sold, [back("2026-11-01", "B"), back("2026-11-01", "B")]);
  assert.deepEqual([onB.verdict, onB.empty_samples], ["sells", 0]);
  assert.equal(one(usual(), [back(), back()], { accounts: ["B"] }).empty_samples, 0);
  // An account out of view adds no order.
  assert.equal(one(sold, [], { accounts: ["B"] }).orders, 0);
});

test("an order that was not accepted leaves the sample empty", () => {
  const rows = [...usual(), ...refusedLines(1), { status: "unknown" }, { units_refunded: 1, final_received: null }];
  const empty = one(rows, [back(), back()]);
  assert.deepEqual([empty.verdict, empty.lost, empty.unknown], ["nothing", 2, 1]);
});

test("cancelled, refunded and unknown orders never read as no order at all", () => {
  const text = (rows, returned) => verdictText(one(rows, returned), TODAY);
  const none = /chưa thấy đơn nào|Chưa có đơn nào/;
  const cancelled = [...usual(), ...refusedLines(4)];
  assert.equal(text(cancelled), "Tên này có 4 dòng đơn đã có kết quả, tất cả đều bị huỷ hoặc hoàn.");
  // A file of that product alone: everything is refused, so nothing stands out.
  assert.equal(text(refusedLines(30)), "Tên này có 30 dòng đơn đã có kết quả, tất cả đều bị huỷ hoặc hoàn.");
  assert.equal(text(cancelled, [back(), back()]), "2 mẫu đã trả từ 30 ngày trước trở lên, mới chỉ thấy đơn bị huỷ hoặc hoàn.");
  const unknown = [...usual(), { status: "unknown" }];
  assert.doesNotMatch(text(unknown), none);
  assert.doesNotMatch(text(unknown, [back(), back()]), none);
});

test("a sample counts as empty only when its 30 days are past and imported", () => {
  // Imported past today, as a wrong date in an export would read: the 30 days are still not over.
  const late = usual("2026-11-01", "2026-12-31");
  assert.equal(one(late, [back("2026-11-28"), back("2026-11-28")]).verdict, "unclear");
  assert.equal(one(late, [back("2026-11-27"), back("2026-11-27")]).verdict, "nothing");
  // Imports end on 2026-11-30: one day short of 30 days after 2026-11-01.
  assert.equal(one(usual("2026-11-01", "2026-11-30"), [back(), back()]).empty_samples, 0);
  assert.equal(one(usual("2026-11-01", "2026-12-01"), [back(), back()]).empty_samples, 2);
  // A gap between two imports, and a return before the first one.
  const gapped = sampleCheck(model(usual("2026-11-01", "2026-11-10"), usual("2026-11-20", "2026-12-20")), ["A"], [NAME], [back(), back()], TODAY);
  assert.equal(gapped[0].empty_samples, 0);
  assert.equal(one(usual(), [back("2026-10-31"), back("2026-10-31")]).empty_samples, 0);
});

test("sells: three accepted orders, not two; lines of one order count once", () => {
  const two = [...usual(), ...lines(2, { order: "X" }), { order_date: "2026-12-03 09:00:00", status: "pending" }, ...refusedLines(1), { units_refunded: 1, final_received: null }];
  const unclear = one(two);
  assert.deepEqual([unclear.verdict, unclear.orders], ["unclear", 2]);
  const three = one([...two, { account: "B", estimated_commission: 25 }]);
  assert.deepEqual([three.verdict, three.orders, three.commission, three.last_order], ["sells", 3, 55, "2026-12-03"]);
});

test("one answer per name, whatever its spacing, case or composition, and never for a near name", () => {
  const typed = "  ĐÈN   NGỦ ".normalize("NFD");
  const found = check([...usual(), ...lines(3)], [back(), back()], { names: [typed, NAME, "Đèn ngủ mini", ""] });
  assert.deepEqual(found.map(({ name, verdict, orders }) => [name, verdict, orders]), [[typed, "sells", 3], ["Đèn ngủ mini", "unclear", 0]]);
  assert.equal(one([]).usual_lost, null);
});
