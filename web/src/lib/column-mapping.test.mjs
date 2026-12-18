import assert from "node:assert/strict";
import test from "node:test";

import { aliasesFromChoice, needsMapping, nameTokens, rememberableAliases, similarity, suggestColumns, validateMapping } from "./column-mapping.ts";

const field = (name, { required = true, money = false, descriptive = false } = {}) => ({ field: name, required, money, descriptive });
const column = (header, samples = [], stable = true) => ({ header, samples, stable });
const plan = (missing, unmatched) => ({ missing, unmatched, applied: [] });

test("names compare without case, diacritics, punctuation or spaces", () => {
  assert.deepEqual(nameTokens("Đơn  hàng (VND)!"), ["don", "hang", "vnd"]);
  assert.equal(similarity("Tên sản phẩm", "ten san pham"), 1);
  assert.equal(similarity("ID đơn hàng", "Id-don-hang"), 1);
  assert.equal(similarity("OrderID", "order id"), 1);
  assert.equal(similarity("Tên sản phẩm", "Tên cửa hàng"), 0.2);
  assert.equal(similarity("Tên sản phẩm", "Ngày đặt hàng"), 0);
  assert.equal(similarity("", "Giá"), 0);
});

test("a close column is suggested and preselected for a text field", () => {
  const suggestions = suggestColumns(plan([field("Tên sản phẩm", { descriptive: true })], [column("Ghi chú"), column("Tên sản phẩm (mới)")]));
  assert.deepEqual(suggestions, { "Tên sản phẩm": { column: "Tên sản phẩm (mới)", preselect: true } });
});

test("an amount field is suggested as a hint but never preselected", () => {
  const money = ["GMV", "Giá", "Hoa hồng tiêu chuẩn", "Thuế - PIT", "Tổng số tiền nhận được cuối cùng"];
  for (const name of money) {
    const suggestions = suggestColumns(plan([field(name, { money: true })], [column(name)]));
    assert.deepEqual(suggestions, { [name]: { column: name, preselect: false } }, name);
  }
});

test("an id, date, currency, status or count field is a hint too, never preselected", () => {
  const names = ["ID đơn hàng", "ID SKU", "Ngày đặt hàng", "Ngày quyết toán hoa hồng", "Đơn vị tiền tệ", "Trạng thái quyết toán đơn hàng", "Số món bán ra", "Agency"];
  for (const name of names) {
    const suggestions = suggestColumns(plan([field(name)], [column(name)]));
    assert.deepEqual(suggestions, { [name]: { column: name, preselect: false } }, name);
  }
});

test("a column is suggested for one field only, the better match first", () => {
  const suggestions = suggestColumns(plan(
    [field("Tên sản phẩm", { descriptive: true }), field("Tên cửa hàng", { descriptive: true })],
    [column("Tên sản phẩm"), column("Tên")],
  ));
  assert.deepEqual(suggestions, { "Tên sản phẩm": { column: "Tên sản phẩm", preselect: true } });
});

test("two equally good candidates are no suggestion", () => {
  assert.deepEqual(suggestColumns(plan([field("Tên sản phẩm")], [column("Tên sản phẩm 1"), column("Tên sản phẩm 2")])), {});
  assert.deepEqual(suggestColumns(plan([field("Giá trị A"), field("Giá trị B")], [column("Giá trị")])), {});
});

test("an unrelated column is never suggested", () => {
  assert.deepEqual(suggestColumns(plan([field("Tên sản phẩm")], [column("Ghi chú"), column("Ngày")])), {});
});

test("the dialog only helps when every required field can get a column", () => {
  assert.equal(needsMapping(plan([field("GMV", { money: true })], [column("Doanh số")])), true);
  assert.equal(needsMapping(plan([field("GMV"), field("Giá")], [column("Doanh số")])), false);
  assert.equal(needsMapping(plan([field("GMV"), field("PIT", { required: false })], [column("Doanh số")])), true);
  assert.equal(needsMapping(plan([field("PIT", { required: false })], [column("Doanh số")])), false);
  assert.equal(needsMapping(plan([], [column("Doanh số")])), false);
});

test("every required field needs a column, optional fields may stay empty", () => {
  const p = plan([field("GMV"), field("Giá"), field("PIT", { required: false })], [column("A"), column("B")]);
  assert.deepEqual(Object.keys(validateMapping(p, {})), ["GMV", "Giá"]);
  assert.deepEqual(validateMapping(p, { GMV: "A", "Giá": "B" }), {});
  assert.deepEqual(validateMapping(p, { GMV: "A", "Giá": "B", PIT: "" }), {});
});

test("one column cannot serve two fields", () => {
  const p = plan([field("GMV"), field("Giá"), field("PIT", { required: false })], [column("A"), column("B")]);
  const errors = validateMapping(p, { GMV: "A", "Giá": "A", PIT: "B" });
  assert.deepEqual(Object.keys(errors), ["GMV", "Giá"]);
  assert.match(errors.GMV, /«Giá»/);
  assert.match(errors["Giá"], /«GMV»/);
  // An optional field takes a column away from a required one just the same.
  assert.deepEqual(Object.keys(validateMapping(p, { GMV: "A", "Giá": "B", PIT: "B" })), ["Giá", "PIT"]);
});

test("a column that is not in the file is refused", () => {
  const p = plan([field("GMV")], [column("A")]);
  assert.match(validateMapping(p, { GMV: "Z" }).GMV, /không có trong tệp/);
});

test("the pairs to import with are the chosen fields only", () => {
  const p = plan([field("GMV"), field("PIT", { required: false })], [column("A"), column("B")]);
  assert.deepEqual(aliasesFromChoice(p, { GMV: "A", PIT: "" }), [{ header: "A", field: "GMV" }]);
  assert.deepEqual(aliasesFromChoice(p, {}), []);
});

test("only columns with a fixed header text are worth remembering", () => {
  const p = plan([field("GMV"), field("Giá"), field("Tên sản phẩm")], [column("Doanh số"), column("Unnamed: 5", [], false), column("Tên.1", [], false)]);
  const chosen = [{ header: "Doanh số", field: "GMV" }, { header: "Unnamed: 5", field: "Giá" }, { header: "Tên.1", field: "Tên sản phẩm" }];
  assert.deepEqual(rememberableAliases(p, chosen), [{ header: "Doanh số", field: "GMV" }]);
});
