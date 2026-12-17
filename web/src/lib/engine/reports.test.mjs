// Report tests: hand-built unit cases for the helpers, then the oracle.
//
// The oracle (scripts/dev/export_golden.py -> report-cases.json) builds SQLite databases through Python's real import
// path, asks the real FastAPI app for every endpoint and filter combination of tests/test_api.py (and the standard set
// the web client uses) with a frozen "now", and records each response. This file folds the same files with the
// TypeScript engine, runs the same request through the TypeScript report and deep-equals the JSON.
// Comparison policy: money, counts and dates exact; a rate within 1e-9.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { GOLDEN, ORACLE_REQUIRED, assertSameJson, batch, loadRows } from "./engine-testkit.mjs";
import { analytics, bangkokToday, orderHours } from "./analytics.ts";
import { KPI_DEFINITIONS, KPI_HELP } from "./kpi-definitions.ts";
import { ReportError, addDays, buildReportModel, dayNumber, daysBetween, daysInMonth, instant, parseDateRange, pyRound, resolveAccounts, weekday } from "./report-model.ts";
import { compact } from "./compact.ts";
import { daily, dailySheet, importHistory, monthlyKpi, orderIds, orders, ordersSheet, overview } from "./reports.ts";

const REPORT_CASES = `${GOLDEN}report-cases.json`;
const ready = existsSync(REPORT_CASES);

const settings = {
  accounts: { A: { displayName: "A", displayOrder: 0, active: true }, "S.R": { displayName: "S.R", displayOrder: 1, active: true }, Z: { displayName: "Z", displayOrder: 2, active: false } },
  targets: {},
};
const meta = (id, order, account = "A") => ({ id, account, filename: `${id}.xlsx`, order, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: null });

test("Python's round() sends halves to the even integer", () => {
  assert.deepStrictEqual([0.5, 1.5, 2.5, 3.5, -0.5, -1.5, 2.4999, 2.5001].map(pyRound), [0, 2, 2, 4, 0, -2, 2, 3]);
});

test("today is the Asia/Bangkok date of the instant, whatever the machine's time zone", () => {
  // 16:59:59 UTC is 23:59:59 in Bangkok, one second later it is the next day.
  assert.equal(bangkokToday(Date.UTC(2026, 11, 16, 16, 59, 59)), "2026-12-16");
  assert.equal(bangkokToday(Date.UTC(2026, 11, 16, 17, 0, 0)), "2026-12-17");
  assert.equal(bangkokToday(Date.UTC(2026, 11, 31, 17, 0, 0)), "2027-01-01");
});

test("weekdays count from Monday = 0", () => {
  assert.deepStrictEqual(["2026-12-14", "2026-12-15", "2026-12-20", "2026-12-21", "1970-01-01"].map(weekday), [0, 1, 6, 0, 3]);
});

test("years 0-99 are years 0-99: Date.UTC would read them as 1900-1999", () => {
  // Values of Python's datetime for the same dates.
  assert.equal(weekday("0099-03-01"), 6);
  assert.equal(daysBetween("0098-03-01", "0099-03-01"), 365);
  assert.equal(dayNumber("0099-03-01") - dayNumber("0001-01-01") + 1, 35854);
  assert.equal(instant("0050-01-02 10:00:00") - instant("0050-01-01 04:00:00"), 108_000_000);
  assert.equal(weekday("0004-02-28"), 5);
  assert.equal(addDays("0004-02-28", 1), "0004-02-29");
  assert.equal(daysInMonth(4, 2), 29);
  assert.equal(daysInMonth(99, 2), 28);
  assert.equal(daysInMonth(2028, 2), 29);
});

test("start and end are validated like FastAPI's date parameters", () => {
  assert.deepStrictEqual(parseDateRange(undefined, null), { start: null, end: null });
  assert.deepStrictEqual(parseDateRange("2028-02-29", "0099-03-01T00:00:00"), { start: "2028-02-29", end: "0099-03-01" });
  const bad = (start, end) => {
    try {
      parseDateRange(start, end);
    } catch (error) {
      assert.ok(error instanceof ReportError && error.status === 422);
      return error.detail;
    }
    throw new Error(`${start} ${end} was accepted`);
  };
  assert.deepStrictEqual(bad("2027-02-29")[0].ctx.error, "day value is outside expected range");
  assert.deepStrictEqual(bad("2026-12-01", "x").map((item) => item.loc), [["query", "end"]]);
  assert.deepStrictEqual(bad("", "2026-13-01").map((item) => item.loc[1]), ["start", "end"]);
  assert.equal(bad("2026-12-01T01:00:00")[0].type, "date_from_datetime_inexact");
});

test("account scope: ALL stands alone, unknown accounts are refused, inactive ones are not in scope", () => {
  assert.deepStrictEqual(resolveAccounts(settings, null), ["A", "S.R"]);
  assert.deepStrictEqual(resolveAccounts(settings, ["ALL"]), ["A", "S.R"]);
  assert.deepStrictEqual(resolveAccounts(settings, [" s.r , a", "A"]), ["S.R", "A"]);
  assert.throws(() => resolveAccounts(settings, ["ALL", "A"]), (e) => e instanceof ReportError && e.status === 422 && e.message === "ALL must be the only account filter");
  assert.throws(() => resolveAccounts(settings, ["Z"]), (e) => e instanceof ReportError && e.status === 403 && e.message === "Account access denied");
});

test("the reports never read the clock: running them with Date.now and new Date() poisoned", () => {
  const model = buildReportModel({ batches: [batch("b1", 1_800_000_000_000, [["A|O-1|S-1", 0], ["A|O-2|S-1", 1]])] }, [meta("b1", 1_800_000_000_000)], settings);
  const RealDate = Date;
  globalThis.Date = new Proxy(RealDate, {
    construct(target, args) {
      if (!args.length) throw new Error("new Date() reads the clock");
      return Reflect.construct(target, args);
    },
    get(target, key) {
      if (key === "now") throw new Error("Date.now() reads the clock");
      return Reflect.get(target, key);
    },
  });
  try {
    const query = { start: "2026-12-01", end: "2026-12-31" };
    analytics(model, query, Date.UTC(2026, 11, 17));
    orderHours(model, query);
    overview(model, query);
    daily(model, query);
    monthlyKpi(model, query);
    orders(model, query);
    orderIds(model, query);
    importHistory(model, {});
  } finally {
    globalThis.Date = RealDate;
  }
});

test("a line's id follows the replay, so equal sort values page in a stable order", () => {
  const model = buildReportModel(
    { batches: [batch("b2", 2, [["A|O-3|S-1", 0], ["A|O-1|S-1", 0]]), batch("b1", 1, [["A|O-2|S-1", 0]])] },
    [meta("b1", 1), meta("b2", 2)],
    settings,
  );
  // All three lines tie on status: b1's line first, then b2's in file order.
  assert.deepStrictEqual(orders(model, { sort: "status", direction: "asc" }).items.map((item) => item.order_id), ["O-2", "O-3", "O-1"]);
  assert.deepStrictEqual(orders(model, { sort: "status", direction: "desc" }).items.map((item) => item.order_id), ["O-2", "O-3", "O-1"]);
});

test("the KPI texts are the Python ones, byte for byte", { skip: !ready && !ORACLE_REQUIRED && "no oracle" }, () => {
  assert.ok(ready, `ENGINE_ORACLE=1 but ${REPORT_CASES} is missing`);
  const constants = JSON.parse(readFileSync(`${GOLDEN}constants.json`, "utf8"));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(KPI_DEFINITIONS)), constants.KPI_DEFINITIONS);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(KPI_HELP)), constants.KPI_HELP);
});

// ---- Oracle -------------------------------------------------------------------------------------

test("oracle: report-cases.json exists when ENGINE_ORACLE=1", () => {
  if (ORACLE_REQUIRED) assert.ok(ready, `ENGINE_ORACLE=1 but ${REPORT_CASES} is missing`);
});

/** `input` with the batches in `covered` folded into a snapshot, the way the cloud layer stores them. */
function compactedInput(input, covered) {
  const cover = new Set(covered);
  return { batches: input.batches.map((b) => (cover.has(b.id) ? { id: b.id, order: b.order } : b)), snapshot: compact(input, covered) };
}

const array = (value) => (value === undefined ? null : Array.isArray(value) ? value : [value]);

const columnLetter = (n) => (n > 26 ? columnLetter(Math.floor((n - 1) / 26)) : "") + String.fromCharCode(65 + ((n - 1) % 26));

/** An export sheet in the shape the oracle records an .xlsx in: sheet, frozen cell, filter range, header, date columns, rows. */
function sheetPayload(sheet) {
  return {
    sheet: sheet.name,
    freeze: "A2",
    filter: `A1:${columnLetter(sheet.columns.length)}${sheet.rows.length + 1}`,
    columns: sheet.columns,
    // openpyxl flags a column as dates only where a cell holds one
    date_columns: sheet.dateColumns.filter((name) => sheet.rows.some((row) => row[sheet.columns.indexOf(name)] !== null)).sort(),
    rows: sheet.rows,
  };
}

/** The Excel order export leaves full ties unordered like the list; both sides are put in one order inside each tie. */
function exportTies({ path, json }) {
  if (path !== "/api/v1/orders/export.xlsx" || !json.rows) return json;
  const at = (name) => json.columns.indexOf(name);
  const nulls = (a, b, sign) => (a === null || b === null ? (a === b ? 0 : a === null ? 1 : -1) : sign * (a < b ? -1 : a > b ? 1 : 0));
  const rows = [...json.rows].sort((a, b) => nulls(a[at("order_date")], b[at("order_date")], -1) || nulls(a[at("order_id")], b[at("order_id")], 1) || nulls(a[at("sku_id")], b[at("sku_id")], 1) || nulls(a[0], b[0], 1) || (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  return { ...json, rows };
}

/** The TypeScript answer to a recorded request: the report function of the endpoint with the same query string. */
function answer(model, { path, params, now_ms }) {
  const request = { account: array(params.account), status: array(params.status), start: params.start, end: params.end, search: params.search, product_id: array(params.product_id), shop_id: array(params.shop_id) };
  switch (path) {
    case "/api/v1/overview": return overview(model, request);
    case "/api/v1/daily": return daily(model, request);
    case "/api/v1/monthly-kpi": return monthlyKpi(model, { ...request, month: params.month });
    case "/api/v1/analytics": return analytics(model, { ...request, group_by: params.group_by, top: params.top }, now_ms);
    case "/api/v1/analytics/order-hours": return orderHours(model, request);
    case "/api/v1/orders": return orders(model, { ...request, limit: params.limit, offset: params.offset, sort: params.sort, direction: params.direction });
    case "/api/v1/orders/ids": return orderIds(model, request);
    case "/api/v1/imports": {
      // `batch_id` is the one field the legacy shape lacks: the manifest's id next to the replay-rank `id`.
      const result = importHistory(model, { account: request.account, limit: params.limit });
      return { ...result, items: result.items.map(({ batch_id, ...item }) => (assert.equal(typeof batch_id, "string"), item)) };
    }
    case "/api/v1/orders/export.xlsx": return sheetPayload(ordersSheet(model, request));
    case "/api/v1/reports/daily.xlsx": return sheetPayload(dailySheet(model, request));
    default: throw new Error(`no report for ${path}`);
  }
}

/**
 * api.py's `_clean` turns a pandas NaT into the string "NaT" (NaT is a datetime subclass), so the order list of the
 * Python app says "NaT" for a missing order date, and for a missing settlement date when the page has a dated one.
 * The UI never reads that string; the engine answers null, which is what the type says.
 */
function legacyNaT({ path, json }) {
  if (path !== "/api/v1/orders" || !json.items) return json;
  const fix = (value) => (value === "NaT" ? null : value);
  return { ...json, items: json.items.map((item) => ({ ...item, order_date: fix(item.order_date), settlement_date: fix(item.settlement_date) })) };
}

/**
 * The default order of the legacy query (newest, order id, SKU) leaves full ties unordered, and SQLite settles them
 * differently per filter. Both sides are put in (account, business key) order inside each run of tied lines.
 */
function tiesInKeyOrder(request, json) {
  if (request.path !== "/api/v1/orders" || request.params.sort || !json.items) return json;
  const tie = (item) => `${item.order_date}|${item.order_id}|${item.sku_id}`;
  const items = [];
  for (let start = 0; start < json.items.length; ) {
    let end = start + 1;
    while (end < json.items.length && tie(json.items[end]) === tie(json.items[start])) end++;
    items.push(...json.items.slice(start, end).sort((a, b) => (a.account < b.account ? -1 : a.account > b.account ? 1 : a.business_key < b.business_key ? -1 : a.business_key > b.business_key ? 1 : 0)));
    start = end;
  }
  return { ...json, items };
}

if (ready) {
  const cases = JSON.parse(readFileSync(REPORT_CASES, "utf8"));
  test(`oracle: ${cases.length} databases, ${cases.reduce((sum, c) => sum + c.requests.length, 0)} endpoint requests`, async (t) => {
    for (const testCase of cases) {
      await t.test(testCase.name, async () => {
        const skipped = new Set([...testCase.undone, ...testCase.duplicates]);
        const batches = [];
        for (const step of testCase.steps) {
          if (!skipped.has(step.id)) batches.push({ id: step.id, order: step.order, rows: await loadRows(step.file, step.account) });
        }
        const metas = testCase.batches.map((b) => ({ id: b.id, account: b.account, filename: b.filename, order: b.order, stats: b.stats, uploadedByLabel: b.uploaded_by_label }));
        // The same answer from the uncompacted batches, from everything compacted into one snapshot and from the
        // older half compacted with the newer half left as plain batches.
        const input = { batches };
        const models = [
          ["plain", buildReportModel(input, metas, testCase.settings)],
          ["compacted", buildReportModel(compactedInput(input, batches.map((b) => b.id)), metas, testCase.settings)],
          ["half compacted", buildReportModel(compactedInput(input, batches.slice(0, Math.ceil(batches.length / 2)).map((b) => b.id)), metas, testCase.settings)],
        ];
        for (const request of testCase.requests) {
          const label = `${testCase.name} ${request.path} ${JSON.stringify(request.params)}`;
          assert.equal(bangkokToday(request.now_ms), request.today, `${label}: today`);
          for (const [kind, model] of models) {
            if (request.status === 200) {
              assertSameJson(exportTies({ path: request.path, json: tiesInKeyOrder(request, answer(model, request)) }), exportTies({ path: request.path, json: tiesInKeyOrder(request, legacyNaT(request)) }), `${kind} ${label}`);
              // Compaction must not move anything, ties included.
              if (kind !== "plain") assert.deepStrictEqual(answer(model, request), answer(models[0][1], request), `${kind} ${label}: differs from the uncompacted answer`);
            } else {
              assert.throws(() => answer(model, request), (error) => {
                assert.ok(error instanceof ReportError, `${kind} ${label}: ${error}`);
                assert.equal(error.status, request.status, label);
                // The app's own errors have a text; FastAPI's validation answers with a list, which the engine mirrors for
                // the start and end dates (the other lists, limit and top among them, are matched on the status).
                if (typeof request.json.detail === "string") assert.equal(error.message, request.json.detail, label);
                else if (request.json.detail.every((item) => item.loc[1] === "start" || item.loc[1] === "end")) assert.deepStrictEqual(error.detail, request.json.detail, label);
                return true;
              }, label);
            }
          }
        }
      });
    }
  });
}
