import assert from "node:assert/strict";
import test from "node:test";

import { orderIdQuery, orderSearchHref, periodHref } from "./filter-query.ts";

test("long digit strings read as order ids, spaces from a paste are dropped", () => {
  assert.equal(orderIdQuery("585341095462143090"), "585341095462143090");
  assert.equal(orderIdQuery("  1234567890123456789 "), "1234567890123456789");
  assert.equal(orderIdQuery("5853 4109 5462 1430 90"), "585341095462143090");
});

test("page names, short numbers and mixed text are not order ids", () => {
  for (const text of ["", "đơn hàng", "2026", "12345678901234", "585341095462143090x", "E2E-O1", "123456789012345678901", "5853-4109-5462-1430"]) {
    assert.equal(orderIdQuery(text), null, text);
  }
});

test("the order jump searches the orders page by the real search parameter", () => {
  assert.equal(orderSearchHref("585341095462143090", ""), "/orders?search=585341095462143090");
});

test("the order jump keeps the viewed period but not the account, status or other filters", () => {
  const href = orderSearchHref("585341095462143090", "account=SHOP_A&status=settled&search=%C3%A1o&product_id=P1&page=2&month=2026-03&start=2026-03-01&end=2026-03-31");
  assert.equal(href, "/orders?month=2026-03&start=2026-03-01&end=2026-03-31&search=585341095462143090");
});

test("a period switch keeps every other filter and drops the page number", () => {
  const href = periodHref("/orders/", "account=SHOP_A&account=SHOP_B&status=settled&search=%C3%A1o&product_id=P1&sort=gmv&size=200&page=3&month=2026-03&start=2026-03-01&end=2026-03-31", {
    month: "2026-11",
    start: "2026-11-01",
    end: "2026-11-30",
  });
  const [pathname, query] = href.split("?");
  const params = new URLSearchParams(query);
  assert.equal(pathname, "/orders/");
  assert.deepEqual(params.getAll("account"), ["SHOP_A", "SHOP_B"]);
  assert.deepEqual([params.get("status"), params.get("search"), params.get("product_id"), params.get("sort"), params.get("size")], ["settled", "áo", "P1", "gmv", "200"]);
  assert.deepEqual([params.get("month"), params.get("start"), params.get("end")], ["2026-11", "2026-11-01", "2026-11-30"]);
  assert.equal(params.has("page"), false);
});

test("a period switch from a page without filters sets only the period", () => {
  assert.equal(periodHref("/", "", { month: "2026-12", start: "2026-12-01", end: "2026-12-31" }), "/?month=2026-12&start=2026-12-01&end=2026-12-31");
});
