import assert from "node:assert/strict";
import test from "node:test";

process.env.NEXT_PUBLIC_API_URL = "https://example.test/";

const { ApiError, NETWORK_ERROR_MESSAGE, dailyReportExportUrl, exportSyncPackage, loadCurrentUser, loadMeta, loadSyncHistory, loadUiPreferences, periodOrdersHref, rowOrdersHref, saveUiPreferences, visibleRejectedRows } = await import("./api.ts");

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
    "https://example.test/api/v1/reports/daily.xlsx?account=CHIISTORE&account=THAOBRA&status=unknown&start=2026-08-01&end=2026-08-31",
  );
});

test("app đã đóng thì báo cách mở lại, không phải 'Failed to fetch' của trình duyệt", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  try {
    await assert.rejects(loadMeta(), (error) => {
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

test("sync export giữ đúng tên .affsync UTF-8 từ response", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://example.test/api/v1/sync/export");
    assert.equal(init.method, "POST");
    assert.deepEqual(JSON.parse(init.body), { passphrase: "mat-khau-rat-dai" });
    return new Response(new Uint8Array([65, 70, 70]), {
      headers: { "content-disposition": "attachment; filename*=UTF-8''AffiliateReport-Thi%E1%BA%BFt-b%E1%BB%8B.affsync" },
    });
  };
  try {
    const result = await exportSyncPackage("mat-khau-rat-dai");
    assert.equal(result.filename, "AffiliateReport-Thiết-bị.affsync");
    assert.equal(result.blob.size, 3);
  } finally {
    globalThis.fetch = original;
  }
});

test("sync history dùng package_id làm id ổn định khi backend không trả id riêng", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    items: [{
      package_id: "package-1",
      package_hash: "hash-1",
      source_device_id: "desktop-1",
      direction: "export",
      status: "exported",
      counts: { raw_rows: 15 },
      created_at: "2026-08-14T12:00:00Z",
    }],
    count: 1,
  }), { headers: { "content-type": "application/json" } });
  try {
    const result = await loadSyncHistory();
    assert.equal(result.items[0].id, "package-1");
    assert.deepEqual(result.items[0].counts, { raw_rows: 15 });
  } finally {
    globalThis.fetch = original;
  }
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
    assert.deepEqual(await loadMeta(), { source: "early" });
    assert.deepEqual(fetched, []);
    assert.deepEqual(await loadMeta(), { source: "fetch" });
    assert.deepEqual(fetched, ["GET /api/v1/meta"]);
  });
});

test("a failed, 401 or 5xx early response is dropped and the call fetches as before", async () => {
  await withEarlyRequests({
    "/auth/me": Promise.resolve(Response.json({ detail: "Authentication required" }, { status: 401 })),
    "/api/v1/meta": Promise.resolve(Response.json({ detail: "Server error" }, { status: 500 })),
    "/api/v1/ui/preferences": Promise.reject(new TypeError("Failed to fetch")),
  }, async (fetched) => {
    const results = await Promise.all([loadCurrentUser(), loadMeta(), loadUiPreferences()]);
    assert.deepEqual(results, [{ source: "fetch" }, { source: "fetch" }, { source: "fetch" }]);
    assert.deepEqual(fetched.sort(), ["GET /api/v1/meta", "GET /api/v1/ui/preferences", "GET /auth/me"]);
  });
});

test("early responses the first bootstrap did not take are dropped, so a later call never gets old data", async () => {
  await withEarlyRequests({
    "/api/v1/meta": Promise.resolve(Response.json({ source: "early" })),
    "/api/v1/ui/preferences": Promise.resolve(Response.json({ source: "early" })),
  }, async (fetched) => {
    assert.deepEqual(await loadMeta(), { source: "early" });
    assert.deepEqual(await loadUiPreferences(), { source: "fetch" });
    assert.deepEqual(fetched, ["GET /api/v1/ui/preferences"]);
    assert.equal(globalThis.window.__bootstrapTaken, true);
  });
});

test("a request with options (the preferences PATCH) never takes an early GET response", async () => {
  await withEarlyRequests({ "/api/v1/ui/preferences": Promise.resolve(Response.json({ source: "early" })) }, async (fetched) => {
    assert.deepEqual(await saveUiPreferences({ theme: "dark" }), { source: "fetch" });
    assert.deepEqual(fetched, ["PATCH /api/v1/ui/preferences"]);
  });
});
