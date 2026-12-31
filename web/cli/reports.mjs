// The read-only reports of the command line tool and the MCP server, over a backup file downloaded from the app. They
// call the engine the pages use, so the figures are the app's own. Nothing here signs in, writes or uses the network.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as z from "zod/v4";

import { parsePayload } from "../src/lib/cloud/migrate-model.ts";
import { bangkokToday } from "../src/lib/engine/analytics.ts";
import { appAnalytics } from "../src/lib/engine/app-analytics.ts";
import { cashflow } from "../src/lib/engine/cashflow.ts";
import { filmNext } from "../src/lib/engine/film-next.ts";
import { payoutForecast } from "../src/lib/engine/payout-forecast.ts";
import { bestRace, race } from "../src/lib/engine/race.ts";
import { buildReportModel, resolveAccounts } from "../src/lib/engine/report-model.ts";
import { orders, overview } from "../src/lib/engine/reports.ts";
import { sampleUrgency } from "../src/lib/samples.ts";

const BACKUP_RE = /^affiliate-report-backup-.*\.ndjson$/;

/** The file asked for, else AFFILIATE_REPORT_BACKUP, else the newest backup in the Downloads folder. */
export function findBackup(file = process.env.AFFILIATE_REPORT_BACKUP, folder = join(homedir(), "Downloads")) {
  if (file) return file;
  let names = [];
  try {
    names = readdirSync(folder).filter((name) => BACKUP_RE.test(name));
  } catch {
    // No such folder: the message below says what to do.
  }
  const newest = names.map((name) => join(folder, name)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  if (!newest) throw new Error(`No backup found in ${folder}. In the app, open Settings > Cloud and download a backup, or pass --file.`);
  return newest;
}

export function readBackup(text) {
  const { header, accounts, targets, samples, batches } = parsePayload(text);
  if (header.source !== "cloud") throw new Error("This is an export of the old local data, not a backup of the cloud data.");
  const settings = { accounts: Object.fromEntries(accounts.map(({ code, displayName, displayOrder, active }) => [code, { displayName, displayOrder, active }])), targets: {} };
  for (const { account, month, value } of targets) (settings.targets[account] ??= {})[month] = { value };
  const metas = batches.map(({ id, account, filename, order, stats, uploadedBy }) => ({ id, account, filename, order, stats, uploadedByLabel: uploadedBy?.label ?? null }));
  const model = buildReportModel({ batches: batches.map(({ id, order, rows }) => ({ id, order, rows })) }, metas, settings);
  return { createdAt: header.createdAt, model, samples };
}

let kept = null;
/** Read again only when the file changed, so a running MCP server answers from a newer backup without a restart. */
export function loadBackup(file) {
  const path = findBackup(file);
  const { mtimeMs, size } = statSync(path);
  if (kept?.path !== path || kept.mtimeMs !== mtimeMs || kept.size !== size) kept = { path, mtimeMs, size, data: readBackup(readFileSync(path, "utf8")) };
  return kept.data;
}

const accounts = z.array(z.string()).optional().describe("Account codes; leave out for every active account");
const start = z.iso.date().optional().describe("First order day, YYYY-MM-DD; default: the first day of this month (Vietnam time)");
const end = z.iso.date().optional().describe("Last order day, YYYY-MM-DD; default: today (Vietnam time)");
const limit = (max, usual) => z.number().int().min(1).max(max).default(usual).describe(`Rows to return, 1-${max}`);

const period = ({ accounts, start, end }, now) => {
  const today = bangkokToday(now);
  // An end in an earlier month alone means that month, not an empty range.
  return { account: accounts ?? null, start: start ?? `${(end ?? today).slice(0, 7)}-01`, end: end ?? today };
};
const iso = (ms) => (ms === null ? null : new Date(ms).toISOString());

export const REPORTS = {
  info: {
    description: "What the backup holds: accounts, first and last order day, the last imports. Start here to see how fresh the data is.",
    input: z.strictObject({}),
    run: ({ model, samples }) => {
      const days = model.lines.map((line) => line.day).filter(Boolean).sort();
      return {
        accounts: Object.entries(model.settings.accounts).map(([code, { displayName, active }]) => ({ code, name: displayName, active })),
        order_lines: model.lines.length,
        samples: samples.filter((sample) => sample.status !== "deleted").length,
        first_order_day: days[0] ?? null,
        last_order_day: days.at(-1) ?? null,
        last_imports: model.batches.slice(-5).reverse().map(({ account, filename, order }) => ({ account, filename, imported_at: iso(order) })),
      };
    },
  },
  summary: {
    description: "Orders, GMV, commission, target and settlement of a period against the period before, per account, with rate and refusal alerts.",
    input: z.strictObject({ accounts, start, end }),
    run: ({ model }, args, now) => {
      const asked = period(args, now);
      const { summary, previous_period, target, settlement, rate_cut, rate_rise, refused_product } = appAnalytics(model, asked, now);
      const perAccount = overview(model, asked).items.filter((row) => row.account !== "ALL");
      return { start: asked.start, end: asked.end, summary, previous_period, target, settlement, rate_cut, rate_rise, refused_product, accounts: perAccount };
    },
  },
  daily: {
    description: "Orders, GMV and commission day by day (or by week or month for a long period).",
    input: z.strictObject({ accounts, start, end }),
    run: ({ model }, args, now) => appAnalytics(model, period(args, now), now).trend,
  },
  top: {
    description: "Products, shops or videos ranked by the commission they earned in a period.",
    input: z.strictObject({ by: z.enum(["products", "shops", "content"]).default("products").describe("What to rank; content = videos"), limit: limit(20, 10), accounts, start, end }),
    run: ({ model }, args, now) => appAnalytics(model, period(args, now), now)[args.by].slice(0, args.limit),
  },
  orders: {
    description: "Order lines of a period, newest first, found by order id, product or shop.",
    input: z.strictObject({
      search: z.string().max(200).optional().describe("Order id, product or shop text"),
      status: z.enum(["settled", "pending", "ineligible"]).optional().describe("Settlement status"),
      limit: limit(200, 20),
      offset: z.number().int().min(0).default(0).describe("Rows to skip"),
      accounts, start, end,
    }),
    run: ({ model }, args, now) => orders(model, { ...period(args, now), search: args.search ?? null, status: args.status ? [args.status] : null, limit: args.limit, offset: args.offset }),
  },
  samples: {
    description: "Product samples by deadline: which ones still need a video or a LIVE, and how urgent each is.",
    input: z.strictObject({ status: z.enum(["open", "returned"]).default("open").describe("open = still to return"), limit: limit(200, 50), accounts }),
    run: ({ model, samples }, args, now) => {
      // As in the app, samples of archived accounts count until an account is named.
      const only = args.accounts ? new Set(resolveAccounts(model.settings, args.accounts)) : null;
      const open = args.status === "open";
      return samples
        .filter((sample) => sample.status !== "deleted" && (sample.status === "posted") !== open && (!only || only.has(sample.account)))
        .sort((a, b) => (open ? (a.deadlineAt ?? Infinity) - (b.deadlineAt ?? Infinity) : (b.postedAt ?? 0) - (a.postedAt ?? 0)))
        .slice(0, args.limit)
        .map(({ account, productName, deadlineAt, postedAt, videoUrl, status }) => ({
          account, product: productName, deadline: iso(deadlineAt), posted: iso(postedAt), video: videoUrl,
          urgency: deadlineAt === null ? null : sampleUrgency({ status: status === "posted" ? "posted" : "todo", deadline_at: iso(deadlineAt) }, new Date(now)),
        }));
    },
  },
  "film-next": {
    description: "Products worth filming again: they earned well, still get orders and have had no new selling video for two weeks. Looks back; not a forecast.",
    input: z.strictObject({ limit: limit(20, 5), accounts }),
    run: ({ model }, args, now) => filmNext(model, resolveAccounts(model.settings, args.accounts), bangkokToday(now), args.limit),
  },
  payouts: {
    description: "Commission still waiting for settlement, when it should arrive, and what was received per month.",
    input: z.strictObject({ accounts }),
    run: ({ model }, args, now) => {
      const scope = resolveAccounts(model.settings, args.accounts);
      return { forecast: payoutForecast(model, scope, bangkokToday(now)), received: cashflow(model, scope) };
    },
  },
  race: {
    description: "This month against the seller's own best month, up to the same day.",
    input: z.strictObject({ accounts }),
    run: ({ model }, args, now) => {
      const run = race(model, resolveAccounts(model.settings, args.accounts), bangkokToday(now));
      const month = (m) => m && { month: m.month, total: m.total };
      return { month: run.month, counted_to: run.cutoff, so_far: run.current.at(-1) ?? 0, best: month(run.best), last: month(run.last), against_best: bestRace(run), days_without_import: run.gaps };
    },
  },
};

/** `args` is checked here for both callers; every answer says how old its data is. */
export function report(name, args, { file, now = Date.now() } = {}) {
  const input = REPORTS[name].input.parse(args);
  const backup = loadBackup(file);
  return { backup_created_at: backup.createdAt, result: REPORTS[name].run(backup, input, now) };
}
