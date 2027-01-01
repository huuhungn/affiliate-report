// The read-only reports of the command line tool and the MCP server, over a backup file downloaded from the app. They
// call the engine the pages use, so the figures are the app's own. Nothing here signs in, writes or uses the network.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as z from "zod/v4";

import { parsePayload } from "../src/lib/cloud/migrate-model.ts";
import { ACCOUNT_CODE_RE, checkMonth, checkTarget } from "../src/lib/cloud/settings-model.ts";
import { bangkokToday } from "../src/lib/engine/analytics.ts";
import { appAnalytics } from "../src/lib/engine/app-analytics.ts";
import { cashflow } from "../src/lib/engine/cashflow.ts";
import { filmNext } from "../src/lib/engine/film-next.ts";
import { payoutForecast } from "../src/lib/engine/payout-forecast.ts";
import { bestRace, race } from "../src/lib/engine/race.ts";
import { activeAccountCodes, buildReportModel, daysBetween, resolveAccounts } from "../src/lib/engine/report-model.ts";
import { orders, overview } from "../src/lib/engine/reports.ts";
import { lastDayOfMonth } from "../src/lib/format.ts";
import { sampleUrgency } from "../src/lib/samples.ts";

// The app counts the days to a deadline on the seller's own clock; here the computer may be set to another zone.
process.env.TZ = "Asia/Ho_Chi_Minh";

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
  if (!newest) throw new Error(`No backup found in the Downloads folder. In the app, open Settings > Cloud and download a backup, or pass --file.`);
  return newest;
}

export function readBackup(text) {
  const { header, accounts, targets, samples, batches } = parsePayload(text);
  if (header.source !== "cloud") throw new Error("This is an export of the old local data, not a backup of the cloud data.");
  // The codes become object keys, so they are checked like the app checks them on a restore.
  for (const code of [...accounts.map((item) => item.code), ...targets.map((item) => item.account)]) if (typeof code !== "string" || !ACCOUNT_CODE_RE.test(code)) throw new Error("The backup holds an account code the app does not accept.");
  const settings = { accounts: Object.fromEntries(accounts.map(({ code, displayName, displayOrder, active }) => [code, { displayName, displayOrder, active }])), targets: Object.create(null) };
  for (const { account, month, value } of targets) (settings.targets[account] ??= {})[checkMonth(month)] = { value: checkTarget(value) };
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
const end = z.iso.date().optional().describe("Last order day, YYYY-MM-DD; default: the last day of this month, as the dashboard, so that the target is the whole month");
const limit = (max, usual) => z.number().int().min(1).max(max).default(usual).describe(`Rows to return, 1-${max}`);

/** The scope the dashboard opens with: the whole month, and the only account by its name, so its own target counts. */
const period = (model, args, now) => {
  const today = bangkokToday(now);
  const start = args.start ?? `${(args.end ?? today).slice(0, 7)}-01`;
  const end = args.end ?? lastDayOfMonth((start > today ? start : today).slice(0, 7));
  if (start > end) throw new Error("start must not be after end");
  const active = activeAccountCodes(model.settings);
  return { account: args.accounts?.length ? args.accounts : active.length === 1 ? active : null, start, end };
};
const vietnamTime = (ms) => (ms === null ? null : `${new Date(ms + 7 * 3_600_000).toISOString().slice(0, 19)}+07:00`);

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
        last_imports: model.batches.slice(-5).reverse().map(({ account, filename, order }) => ({ account, filename, imported_at: vietnamTime(order) })),
      };
    },
  },
  summary: {
    description: "Orders, GMV, commission, target and settlement of a period against the period before, per account, with rate and refusal alerts. missing_imports names the accounts whose viewed days are not all imported: their zeros are unknown, not zero.",
    input: z.strictObject({ accounts, start, end }),
    run: ({ model }, args, now) => {
      const asked = period(model, args, now);
      const { summary, previous_period, target, settlement, rate_cut, rate_rise, refused_product, viewed_gap, data_quality } = appAnalytics(model, asked, now);
      const perAccount = overview(model, asked).items.filter((row) => row.account !== "ALL");
      return { start: asked.start, end: asked.end, summary, previous_period, target, settlement, rate_cut, rate_rise, refused_product, accounts: perAccount, missing_imports: viewed_gap ?? null, last_imports: data_quality.account_freshness };
    },
  },
  daily: {
    description: "Orders, GMV and commission day by day; by week past three months, by month past a year.",
    input: z.strictObject({ accounts, start, end }),
    run: ({ model }, args, now) => {
      const asked = period(model, args, now);
      const days = daysBetween(asked.start, asked.end);
      return appAnalytics(model, { ...asked, group_by: days > 366 ? "month" : days > 92 ? "week" : "day" }, now).trend;
    },
  },
  top: {
    description: "Products, shops or content ranked by the commission they earned in a period.",
    input: z.strictObject({ by: z.enum(["products", "shops", "content"]).default("products").describe("What to rank; content = videos, LIVEs and showcase together, 'unknown' = orders without a content id"), limit: limit(20, 10), accounts, start, end }),
    run: ({ model }, args, now) => appAnalytics(model, period(model, args, now), now)[args.by].slice(0, args.limit),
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
    run: ({ model }, args, now) => {
      const found = orders(model, { ...period(model, args, now), search: args.search ?? null, status: args.status ? [args.status] : null, limit: args.limit, offset: args.offset });
      // `created_at` is the import time in UTC, easily read as the order's own time.
      return { ...found, items: found.items.map((item) => ({ ...item, created_at: undefined })) };
    },
  },
  samples: {
    description: "Product samples by deadline: which ones still need a video or a LIVE, and how urgent each is.",
    input: z.strictObject({ status: z.enum(["open", "returned"]).default("open").describe("open = still to return"), limit: limit(200, 50), accounts: z.array(z.string()).optional().describe("Account codes; leave out for all, archived ones included as in the app") }),
    run: ({ model, samples }, args, now) => {
      const only = args.accounts?.length ? new Set(args.accounts.map((code) => code.trim().toUpperCase())) : null;
      for (const code of only ?? []) if (!Object.hasOwn(model.settings.accounts, code)) throw new Error(`Unknown account ${code}`);
      const open = args.status === "open";
      return samples
        .filter((sample) => sample.status !== "deleted" && (sample.status === "posted") !== open && (!only || only.has(sample.account)))
        .sort((a, b) => (open ? (a.deadlineAt ?? Infinity) - (b.deadlineAt ?? Infinity) : (b.postedAt ?? 0) - (a.postedAt ?? 0)))
        .slice(0, args.limit)
        .map(({ account, productName, deadlineAt, postedAt, videoUrl, status }) => ({
          account, product: productName, deadline: vietnamTime(deadlineAt), posted: vietnamTime(postedAt), video: videoUrl,
          urgency: deadlineAt === null ? null : sampleUrgency({ status: status === "posted" ? "posted" : "todo", deadline_at: vietnamTime(deadlineAt) }, new Date(now)),
        }));
    },
  },
  "film-next": {
    description: "Products worth filming again: they earned well, still get orders and have had no new selling video for two weeks. Looks back; not a forecast.",
    input: z.strictObject({ limit: limit(20, 5), accounts }),
    run: ({ model }, args, now) => filmNext(model, resolveAccounts(model.settings, args.accounts), bangkokToday(now), args.limit),
  },
  payouts: {
    description: "Commission still waiting for settlement, when it should arrive, and what was received per month. `withheld_share` is the part of the newest settled commission TikTok kept back (usually tax).",
    input: z.strictObject({ accounts }),
    run: ({ model }, args, now) => {
      const scope = resolveAccounts(model.settings, args.accounts);
      return { forecast: payoutForecast(model, scope, bangkokToday(now)), received: cashflow(model, scope) };
    },
  },
  race: {
    description: "This month against the seller's own best month, up to the same day. Refunded lines are left out and pending commission counts at `pending_counted_at` (the share of older orders that was kept; null = in full), so it differs from summary.",
    input: z.strictObject({ accounts }),
    run: ({ model }, args, now) => {
      const run = race(model, resolveAccounts(model.settings, args.accounts), bangkokToday(now));
      const month = (m) => m && { month: m.month, total: m.total };
      return { month: run.month, counted_to: run.cutoff, so_far: run.cutoff === null ? null : run.current.at(-1), pending: run.pending, pending_counted_at: run.keep, best: month(run.best), last: month(run.last), against_best: bestRace(run), days_without_import: run.gaps, accounts_behind: run.holding, accounts_without_orders_this_month: run.absent };
    },
  },
};

/** `args` is checked here for both callers; every answer says how old its data is. */
export function report(name, args, { file, now = Date.now() } = {}) {
  const input = REPORTS[name].input.parse(args);
  const backup = loadBackup(file);
  return { backup_created_at: backup.createdAt, result: REPORTS[name].run(backup, input, now) };
}
