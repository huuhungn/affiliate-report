import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { buildReportModel } from "./report-model.ts";
import { productEarnings, sampleShops } from "./sample-shops.ts";

function model(lines) {
  const rows = lines.map(({ account = "A", ...line }, index) => row(`${account}|O-${index}|S-${index}`, 0, { status: "settled", estimated_commission: 10, content_type: "Video", content_id: "V1", product_name: "Đèn ngủ", shop_id: "1", shop_name: "Nhà Xinh", ...line }));
  const meta = { id: "b", account: "A", filename: "x.xlsx", order: 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" };
  return buildReportModel({ batches: [{ id: "b", order: 1, rows }] }, [meta], { accounts: { A: { displayName: "A", displayOrder: 0, active: true }, B: { displayName: "B", displayOrder: 1, active: true } }, targets: {} });
}
const sample = (product_name = "Đèn ngủ", video = "A|V1") => ({ product_name, video });
const shops = (lines, returned = [sample()], names = returned.map((task) => task.product_name), accounts = ["A", "B"]) => sampleShops(model(lines), returned, names, accounts);
const other = (product_name, estimated_commission, extra = {}) => ({ product_name, estimated_commission, content_id: "V9", ...extra });

test("only the lines of the sample's own product under its video name the shop and count", () => {
  const lines = [
    { product_name: "  ĐÈN   ngủ " },
    { status: "pending" },
    { status: "ineligible", estimated_commission: 99 },
    { status: "unknown", estimated_commission: 99 },
    { product_name: "Quạt", shop_id: "2", shop_name: "Tech", estimated_commission: 500 },
    { content_id: "V2", estimated_commission: 700 },
    { account: "B", estimated_commission: 700 },
  ];
  assert.deepEqual(shops(lines).map(({ id, name, samples, commission, average }) => ({ id, name, samples, commission, average })), [{ id: "1", name: "Nhà Xinh", samples: 1, commission: 20, average: 20 }]);
});

test("a sample's product earnings: its own account, its whole name, counted lines only", () => {
  const lines = [{}, { product_name: " ĐÈN  ngủ ", status: "pending", content_id: "V2" }, { status: "ineligible" }, { status: "unknown" }, { account: "B", estimated_commission: 70 }, { product_name: "Đèn ngủ mini" }];
  const open = [["A", "Đèn ngủ"], ["B", "Đèn ngủ"], ["A", "Quạt"]].map(([account, product_name], id) => ({ id, account, product_name }));
  assert.deepEqual(productEarnings(model(lines), open), { 0: 20, 1: 70 });
});

test("two samples of a product with one video count its commission once", () => {
  const [shop] = shops([{}], [sample(), sample()]);
  assert.deepEqual([shop.samples, shop.commission, shop.average], [2, 10, 5]);
});

test("a shop without commission is left out; at most three, by average, then total, then name", () => {
  const lines = [["a", 10], ["b", 30], ["c", 20], ["d", 20], ["e", 0]].map(([id, estimated_commission]) => ({ product_name: id, shop_id: id, shop_name: id, estimated_commission }));
  lines.push({ product_name: "d2", shop_id: "d", shop_name: "d", estimated_commission: 20 });
  const returned = ["a", "b", "c", "d", "d2", "e"].map((name) => sample(name));
  assert.deepEqual(shops(lines, returned).map((shop) => shop.name), ["b", "d", "c"]);
  assert.deepEqual(shops([{ status: "ineligible" }]), []);
  assert.deepEqual(shops([{ shop_id: null, shop_name: null }]), []);
});

test("other products of the shop: earned by the viewed accounts, no sample of that name, most first", () => {
  const lines = [
    {},
    other("Nồi", 40),
    other("Nồi", 5),
    other("Quạt", 60),
    other("Sách", 90),
    other("Bàn chải", 20),
    other("Khăn", 20),
    other("Ly", 1),
    other("Dép", 99, { status: "ineligible" }),
    other("Mũ", 99, { account: "B" }),
    other("Gối", 99, { shop_id: "2" }),
  ];
  const names = ["Đèn ngủ", "sách"];
  assert.deepEqual(shops(lines, [sample()], names, ["A"])[0].more, [{ name: "Quạt", actual_commission: 60 }, { name: "Nồi", actual_commission: 45 }, { name: "Bàn chải", actual_commission: 20 }]);
  assert.equal(shops(lines, [sample()], names)[0].more[0].name, "Mũ");
});

test("lines of one shop with and without an id are one shop under its name", () => {
  const lines = [{ shop_name: null }, { shop_id: null, shop_name: "  nhà   XINH " }, {}, other("Nồi", 40, { shop_id: null }), other("Quạt", 60, { shop_name: null })];
  const found = shops(lines);
  assert.deepEqual(found.map(({ id, name, commission }) => ({ id, name, commission })), [{ id: "1", name: "Nhà Xinh", commission: 30 }]);
  assert.deepEqual(found[0].more.map((product) => product.name), ["Quạt", "Nồi"]);
  assert.deepEqual(shops([{ shop_id: null }, { shop_id: null, shop_name: "NHÀ XINH".normalize("NFD") }]).map(({ name, commission }) => [name, commission]), [["Nhà Xinh", 20]]);
});

test("two ids with one name stay apart and a line with only that name is listed on its own", () => {
  const lines = [{}, { shop_id: "2", estimated_commission: 30 }, { shop_id: null, estimated_commission: 500 }, other("Nồi", 40, { shop_id: null })];
  assert.deepEqual(shops(lines).map(({ id, commission, more }) => [id, commission, more.length]), [["name:nhà xinh", 500, 1], ["2", 30, 0], ["1", 10, 0]]);
});
