import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { filmNext } from "./film-next.ts";
import { addDays, buildReportModel, resolveAccounts } from "./report-model.ts";

const account = (displayOrder, active = true) => ({ displayName: "x", displayOrder, active });
const settings = { accounts: { A: account(0), B: account(1), C: account(2), OLD: account(3, false) }, targets: {} };
const ALL = resolveAccounts(settings, null);
const TODAY = "2026-12-27";

let number = 0;
const sale = (day, commission, product = "P1", extra = {}) =>
  row(`x|O-${++number}|S-1`, 0, { order_date: `${day} 12:00:00`, status: "settled", estimated_commission: commission, final_received: commission, settlement_date: null, content_id: null, product_id: product, product_name: `name of ${product}`, ...extra });
/** A video posted at 09:00 of `day`, named apart by `n`. */
const idAt = (day, n = 0) => String((BigInt(Date.parse(`${day}T09:00:00+07:00`) / 1000) << 32n) | BigInt(n));
const video = (day, commission, product = "P1", extra = {}) => sale(day, commission, product, { content_type: "Video", content_id: idAt(day), ...extra });
const refused = { status: "ineligible", final_received: 0 };
/** One batch per [account, rows, importedAt]; the rows become that account's. It covers its first to its last order day and was imported the day after. */
const modelOf = (...batches) => buildReportModel(
  { batches: batches.map(([owner, rows], at) => ({ id: `b${at}`, order: at + 1, rows: rows.map((item) => ({ ...item, business_key: item.business_key.replace(/^x/, owner) })) })) },
  batches.map(([owner, rows, imported], at) => ({ id: `b${at}`, account: owner, filename: "x.xlsx", order: Date.parse(`${imported ?? addDays(rows.map((item) => item.order_date.slice(0, 10)).sort().at(-1), 1)}T12:00:00+07:00`), stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" })),
  settings,
);

/** Three videos of P1 long rested, and two orders of it in the last days of a file that ends yesterday. */
const videos = () => [video("2026-10-01", 100), video("2026-10-08", 300), video("2026-10-15", 200)];
const recent = () => [sale("2026-12-20", 50), sale("2026-12-26", 50)];
const run = (rows, ...others) => filmNext(modelOf(["A", rows], ...others), ALL, TODAY);
const products = (found) => found.map((item) => item.product_id);

test("a product that earned on its videos, rested and still sells is suggested with what the row says", () => {
  assert.deepEqual(run([...videos(), ...recent()], ["B", [sale("2026-12-26", 10, "P2")]]), [{
    account: "A", product_id: "P1", product_name: "name of P1", videos: 3, per_video: 200, last_posted: "2026-10-15", rested: 72, recent_orders: 2,
    data_to: "2026-12-26", best_video: idAt("2026-10-08"), not_yet: ["B"],
  }]);
});

test("two videos are too few for a median", () => {
  assert.deepEqual(run([...videos().slice(1), ...recent()]), []);
});

test("it has to still sell: two accepted orders in the 14 days up to the data", () => {
  assert.deepEqual(run([...videos(), sale("2026-12-26", 50)]), [], "one recent order");
  assert.deepEqual(run([...videos(), sale("2026-12-12", 50), sale("2026-12-26", 50)]), [], "the older one is 15 days back");
  assert.deepEqual(products(run([...videos(), sale("2026-12-13", 50), sale("2026-12-26", 50)])), ["P1"], "the 14th day counts");
  assert.deepEqual(run([...videos(), sale("2026-12-20", 50, "P1", refused), sale("2026-12-26", 50, "P1", refused)]), [], "refused");
  const returned = { units_sold: 1, units_refunded: 1, final_received: 0 };
  assert.deepEqual(run([...videos(), sale("2026-12-20", 50, "P1", returned), sale("2026-12-26", 50, "P1", returned)]), [], "refunded in full");
});

test("two lines of one order are one recent order", () => {
  const first = sale("2026-12-26", 50);
  assert.deepEqual(run([...videos(), first, { ...first, business_key: `${first.business_key}-2`, sku_id: "S-2" }]), []);
});

test("the newest video has rested 14 days: 13 is too soon, and a video of any age counts", () => {
  const filmed = (day) => run([...videos(), video(day, 1), ...recent()]);
  assert.deepEqual(filmed("2026-12-21"), [], "5 days");
  assert.deepEqual(filmed("2026-12-13"), [], "13 days");
  assert.equal(filmed("2026-12-12")[0].rested, 14);
  assert.equal(filmed("2026-12-12")[0].videos, 3, "too young for the median, not too young to count as filmed");
});

test("an account whose data ended more than 7 days ago is not judged", () => {
  const until = (day) => run([...videos(), sale("2026-12-10", 50), sale(day, 50)]);
  assert.deepEqual(until("2026-12-19"), []);
  assert.equal(until("2026-12-20")[0].data_to, "2026-12-20");
});

test("videos that were all refused earned nothing, so nothing is suggested", () => {
  assert.deepEqual(run([video("2026-10-01", 100, "P1", refused), video("2026-10-08", 300, "P1", refused), video("2026-10-15", 200, "P1", refused), ...recent()]), []);
});

test("only videos whose first 30 days are imported enter the median, and only their orders of those days", () => {
  // Posted before the first file's first order day: a later order of it says nothing about its first 30 days.
  const uncovered = video("2026-09-01", 900, "P1", { order_date: "2026-10-05 12:00:00" });
  const late = video("2026-10-01", 5_000, "P1", { order_date: "2026-10-31 12:00:00" });
  const last = video("2026-10-15", 10, "P1", { order_date: "2026-11-13 12:00:00" });
  const [found] = run([...videos(), uncovered, late, last, ...recent()]);
  assert.deepEqual([found.videos, found.per_video], [3, 210]);
});

test("a video whose 30th day is today is not over", () => {
  const [found] = run([...videos(), video("2026-11-28", 9_000), sale("2026-12-20", 50), sale(TODAY, 50)]);
  assert.deepEqual([found.videos, found.last_posted], [3, "2026-11-28"]);
});

test("a video that sold several products counts only this product's lines", () => {
  const [found] = run([...videos(), video("2026-10-08", 9_000, "P2"), ...recent()]);
  assert.deepEqual([found.product_id, found.per_video], ["P1", 200]);
});

test("a video that cannot be dated is ignored", () => {
  const undated = (day) => sale(day, 9_000, "P1", { content_type: "Video", content_id: "42" });
  const [found] = run([...videos(), undated("2026-10-02"), undated("2026-12-25"), ...recent()]);
  assert.deepEqual([found.videos, found.per_video, found.rested], [3, 200, 72]);
});

test("pending orders count for what is expected to be kept", () => {
  // 20 decided lines, half of the estimate refused: a keep rate of one half.
  const history = Array.from({ length: 20 }, (_, n) => sale("2026-09-30", 100, "P9", n % 2 ? refused : {}));
  const pending = videos().map((item) => ({ ...item, status: "pending" }));
  assert.equal(run([...history, ...pending, ...recent()])[0].per_video, 100);
});

test("a product under the account's usual video is left out", () => {
  const others = (commission) => Array.from({ length: 10 }, (_, n) => video(addDays("2026-10-02", n * 2 + 1), commission, `Q${n}`));
  assert.deepEqual(run([...videos(), ...others(500), ...recent()]), []);
  assert.deepEqual(products(run([...videos(), ...others(150), ...recent()])), ["P1"]);
});

test("a renamed product keeps one suggestion, under the name of its latest order", () => {
  const [found] = run([...videos(), sale("2026-12-20", 50), sale("2026-12-26", 50, "P1", { product_name: "new name" }), sale("2026-12-25", 50, "P1", { product_name: null })]);
  assert.equal(found.product_name, "new name");
  assert.equal(found.recent_orders, 3);
});

test("accounts that have not sold it: only those with data, and a refused order is not a sale", () => {
  const model = modelOf(
    ["A", [...videos(), ...recent()]],
    ["B", [sale("2026-12-26", 10, "P1", refused)]],
    ["OLD", [sale("2026-12-26", 10, "P2")]],
  );
  assert.deepEqual(filmNext(model, ALL, TODAY)[0].not_yet, ["B"], "C never had an import, OLD is archived");
  assert.deepEqual(filmNext(model, ["A"], TODAY)[0].not_yet, []);
  const sold = modelOf(["A", [...videos(), ...recent()]], ["B", [sale("2026-12-26", 10)]]);
  assert.deepEqual(filmNext(sold, ALL, TODAY)[0].not_yet, []);
});

test("best median first, then the longest rested, the product and the account; three at most", () => {
  const made = (product, commission, days) => [...days.map((day) => video(day, commission, product)), sale("2026-12-20", 50, product), sale("2026-12-26", 50, product)];
  const early = ["2026-10-01", "2026-10-02", "2026-10-03"];
  const later = ["2026-10-04", "2026-10-05", "2026-10-06"];
  const rows = [...made("P4", 100, early), ...made("P3", 100, later), ...made("P2", 100, later), ...made("P1", 300, later)];
  assert.deepEqual(products(run(rows)), ["P1", "P4", "P2"]);
  assert.deepEqual(filmNext(modelOf(["A", rows]), ALL, TODAY, 4).map((item) => item.product_id), ["P1", "P4", "P2", "P3"]);
  const both = filmNext(modelOf(["B", made("P1", 100, early)], ["A", made("P1", 100, early)]), ["B", "A"], TODAY);
  assert.deepEqual(both.map((item) => item.account), ["A", "B"]);
});
