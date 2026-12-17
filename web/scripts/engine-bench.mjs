// Times the cloud engine on 60k synthetic order lines: fold, building the report model, then what the dashboard opens
// with (overview and daily report) and what the other pages ask for (analytics, the orders table, order hours).
// Run from web/: `node scripts/engine-bench.mjs` (Node >= 24 strips the types).
// Budgets: fold + model + overview + daily + analytics under 300 ms (the path of opening the app) and analytics alone
// under 150 ms; the exit code is 1 when the median of the runs is over either. A shared machine makes single runs
// noisy, so the best run is printed too.
import { performance } from "node:perf_hooks";

import { prng, row } from "../src/lib/engine/engine-testkit.mjs";
import { fold } from "../src/lib/engine/fold.ts";
import { buildReportModel } from "../src/lib/engine/report-model.ts";
import { analytics, orderHours } from "../src/lib/engine/analytics.ts";
import { daily, orders, overview } from "../src/lib/engine/reports.ts";

const ROWS = 60_000;
const BATCHES = 6;
const BUDGET_MS = 300;
const ANALYTICS_BUDGET_MS = 150;
const RUNS = 5;
const ACCOUNTS = ["SARAH.REIGN", "CHIISTORE", "EMLINHNOIY", "THAOBRA"];
const START = Date.UTC(2026, 5, 1);

const random = prng(2026);
const settings = {
  accounts: Object.fromEntries(ACCOUNTS.map((code, index) => [code, { displayName: code, displayOrder: index, active: true }])),
  targets: Object.fromEntries(ACCOUNTS.map((code) => [code, { "2026-06": { value: 5_000_000 }, "2026-07": { value: 5_000_000 } }])),
};
const stamp = (ms) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

// Each batch is one account's export of ~10k lines; the later batches re-export earlier keys with changed content.
const metas = [];
const batches = [];
const per = ROWS / BATCHES;
for (let b = 0; b < BATCHES; b++) {
  const account = ACCOUNTS[b % ACCOUNTS.length];
  const rows = [];
  for (let i = 0; i < per; i++) {
    const n = b < 2 ? i : Math.floor(random() * per * 1.5);
    const when = START + Math.floor(random() * 60 * 86_400_000);
    rows.push(row(`${account}|ORD-${String(n).padStart(6, "0")}|SKU-${n % 7}`, b < 2 ? i : n + b, { order_date: stamp(when), shop_id: `SH-${n % 9}`, shop_name: `Shop ${n % 9}`, product_id: `P-${n % 500}`, product_name: `Product ${n % 500}` }));
  }
  const id = `b${b + 1}`;
  batches.push({ id, order: 1_790_000_000_000 + b * 1000, rows });
  metas.push({ id, account, filename: `${id}.xlsx`, order: 1_790_000_000_000 + b * 1000, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: null });
}

const timed = (fn) => {
  const t0 = performance.now();
  const value = fn();
  return [value, performance.now() - t0];
};

const runs = [];
for (let run = 0; run < RUNS; run++) {
  const [result, foldMs] = timed(() => fold({ batches }));
  const [model, modelMs] = timed(() => buildReportModel({ batches }, metas, settings, result));
  const request = { start: "2026-06-01", end: "2026-07-31" };
  const [, overviewMs] = timed(() => overview(model, request));
  const [, dailyMs] = timed(() => daily(model, request));
  const [, analyticsMs] = timed(() => analytics(model, request, Date.UTC(2026, 7, 1)));
  const [, ordersMs] = timed(() => orders(model, { ...request, limit: 25, sort: "gmv" }));
  const [, hoursMs] = timed(() => orderHours(model, request));
  runs.push({ foldMs, modelMs, overviewMs, dailyMs, analyticsMs, ordersMs, hoursMs, total: foldMs + modelMs + overviewMs + dailyMs + analyticsMs, lines: model.lines.length });
}

const round = (value) => Math.round(value * 10) / 10;
for (const [index, run] of runs.entries()) {
  console.log(`run ${index + 1}: fold ${round(run.foldMs)} ms, model ${round(run.modelMs)} ms, overview ${round(run.overviewMs)} ms, daily ${round(run.dailyMs)} ms, analytics ${round(run.analyticsMs)} ms, orders ${round(run.ordersMs)} ms, hours ${round(run.hoursMs)} ms, total with analytics ${round(run.total)} ms (${run.lines} current lines)`);
}
const middle = (key) => [...runs].map((run) => run[key]).sort((a, b) => a - b)[Math.floor(RUNS / 2)];
const best = (key) => Math.min(...runs.map((run) => run[key]));
console.log(`best run: total ${round(best("total"))} ms, analytics ${round(best("analyticsMs"))} ms`);
console.log(`median total with analytics ${round(middle("total"))} ms (budget ${BUDGET_MS}), analytics ${round(middle("analyticsMs"))} ms (budget ${ANALYTICS_BUDGET_MS}), orders ${round(middle("ordersMs"))} ms, hours ${round(middle("hoursMs"))} ms, ${ROWS} rows`);
if (middle("total") > BUDGET_MS || middle("analyticsMs") > ANALYTICS_BUDGET_MS) process.exit(1);
