import assert from "node:assert/strict";
import test from "node:test";

process.env.NEXT_PUBLIC_API_URL = "https://example.test/";

const { ApiError, NETWORK_ERROR_MESSAGE, dailyReportExportUrl, loadServerMeta, periodOrdersHref, rowOrdersHref, visibleRejectedRows } = await import("./api.ts");

test("daily report export URL only keeps account status and date filters", () => {
  assert.equal(
    dailyReportExportUrl({
      accounts: ["CHIISTORE", "THAOBRA"],
      statuses: ["unknown"],
      start: "2026-08-01",
      end: "2026-08-31",
      month: "2026-08",
      search: "SKU123",
    }),
    "#cloud-export/daily?account=CHIISTORE&account=THAOBRA&status=unknown&start=2026-08-01&end=2026-08-31",
  );
});

test("app đã đóng thì báo cách mở lại, không phải 'Failed to fetch' của trình duyệt", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  try {
    await assert.rejects(loadServerMeta(), (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 0);
      assert.equal(error.message, NETWORK_ERROR_MESSAGE);
      assert.doesNotMatch(error.message, /Failed to fetch/);
      return true;
    });
  } finally {
    globalThis.fetch = original;
  }
});

test("visible rejected rows keeps only the first ten details", () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({ row_number: index + 2, reason: `Lỗi ${index + 1}` }));

  assert.deepEqual(visibleRejectedRows(rows), rows.slice(0, 10));
});

test("trend period links open the orders page for exactly that day, week or month", () => {
  const filters = { accounts: ["CHIISTORE"], statuses: ["settled", "pending"] };
  assert.equal(
    periodOrdersHref("2026-12-01", "day", filters),
    "/orders?month=2026-12&start=2026-12-01&end=2026-12-01&account=CHIISTORE&status=settled&status=pending",
  );
  assert.equal(periodOrdersHref("2026-11-30", "week"), "/orders?month=2026-11&start=2026-11-30&end=2026-12-06");
  assert.equal(periodOrdersHref("2028-02", "month"), "/orders?month=2028-02&start=2028-02-01&end=2028-02-29");
});

test("trend period links stay inside the viewed range", () => {
  const march = { start: "2026-03-01", end: "2026-03-31" };
  // A week that started in February only opens its March days.
  assert.equal(periodOrdersHref("2026-02-23", "week", {}, march), "/orders?month=2026-03&start=2026-03-01&end=2026-03-01");
  assert.equal(periodOrdersHref("2026-03-30", "week", {}, march), "/orders?month=2026-03&start=2026-03-30&end=2026-03-31");
  assert.equal(
    periodOrdersHref("2026-03", "month", {}, { start: "2026-03-05", end: "2026-03-20" }),
    "/orders?month=2026-03&start=2026-03-05&end=2026-03-20",
  );
  assert.equal(periodOrdersHref("2026-03-10", "day", {}, march), "/orders?month=2026-03&start=2026-03-10&end=2026-03-10");
  // The API echoes null when no range was sent: nothing to clip to.
  assert.equal(periodOrdersHref("2026-03", "month", {}, { start: null, end: null }), "/orders?month=2026-03&start=2026-03-01&end=2026-03-31");
});

test("ranked row links keep the date scope and narrow the orders to that account or status", () => {
  const scope = { month: "2026-03", start: "2026-03-01", end: "2026-03-31", accounts: ["CHIISTORE", "EMLINH"], statuses: ["settled", "pending"] };
  assert.equal(
    rowOrdersHref(scope, { account: "EMLINH" }),
    "/orders?month=2026-03&start=2026-03-01&end=2026-03-31&account=EMLINH&status=settled&status=pending",
  );
  assert.equal(
    rowOrdersHref(scope, { status: "pending" }),
    "/orders?month=2026-03&start=2026-03-01&end=2026-03-31&account=CHIISTORE&account=EMLINH&status=pending",
  );
});

test("product and shop rows link to their orders by exact id, not by name", () => {
  const scope = { month: "2026-03", start: "2026-03-01", end: "2026-03-31", accounts: ["CHIISTORE"], statuses: [] };
  assert.equal(
    rowOrdersHref(scope, { product_id: "1729384756" }),
    "/orders?month=2026-03&start=2026-03-01&end=2026-03-31&account=CHIISTORE&product_id=1729384756",
  );
  const id = "Set 2+1 & quà 100% #cotton";
  const shop = rowOrdersHref({ ...scope, accounts: [] }, { shop_id: id });
  assert.equal(shop, "/orders?month=2026-03&start=2026-03-01&end=2026-03-31&shop_id=Set+2%2B1+%26+qu%C3%A0+100%25+%23cotton");
  assert.equal(new URLSearchParams(shop.split("?")[1]).get("shop_id"), id);
});

// The root layout starts the bootstrap GETs from the HTML (window.__bootstrapRequests); request() takes each once.
async function withEarlyRequests(started, run) {
  const original = globalThis.fetch;
  const fetched = [];
  globalThis.fetch = (url, init) => {
    fetched.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
    return Promise.resolve(Response.json({ source: "fetch" }));
  };
  globalThis.window = { __bootstrapRequests: started };
  try {
    await run(fetched);
  } finally {
    globalThis.fetch = original;
    delete globalThis.window;
  }
}

test("bootstrap calls take a successful early response once, then fetch again", async () => {
  await withEarlyRequests({ "/api/v1/meta": Promise.resolve(Response.json({ source: "early" })) }, async (fetched) => {
    assert.deepEqual(await loadServerMeta(), { source: "early" });
    assert.deepEqual(fetched, []);
    assert.deepEqual(await loadServerMeta(), { source: "fetch" });
    assert.deepEqual(fetched, ["GET /api/v1/meta"]);
  });
});

test("a failed or 5xx early response is dropped and the call fetches as before", async () => {
  for (const early of [Promise.resolve(Response.json({ detail: "Server error" }, { status: 500 })), Promise.reject(new TypeError("Failed to fetch"))]) {
    await withEarlyRequests({ "/api/v1/meta": early }, async (fetched) => {
      assert.deepEqual(await loadServerMeta(), { source: "fetch" });
      assert.deepEqual(fetched, ["GET /api/v1/meta"]);
    });
  }
});

test("early responses the first bootstrap did not take are dropped, so a later call never gets old data", async () => {
  await withEarlyRequests({
    "/api/v1/meta": Promise.resolve(Response.json({ source: "early" })),
    "/auth/me": Promise.resolve(Response.json({ source: "early" })),
  }, async () => {
    assert.deepEqual(await loadServerMeta(), { source: "early" });
    assert.equal(globalThis.window.__bootstrapTaken, true);
    assert.equal(globalThis.window.__bootstrapRequests, undefined);
  });
});
