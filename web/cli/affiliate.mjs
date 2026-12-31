#!/usr/bin/env node
// Command line entry: `node web/cli/affiliate.mjs <report> [options]`, or `mcp` to serve the same reports to an AI app.
import { parseArgs } from "node:util";
import * as z from "zod/v4";
import { REPORTS, report } from "./reports.mjs";

const NUMBERS = ["limit", "offset"];
const flag = (key) => (key === "accounts" ? "account" : key);

function help() {
  const lines = ["Usage: node cli/affiliate.mjs <report> [options]", "", "Reports, read from a backup file downloaded in the app (Settings > Cloud):"];
  for (const [name, { description, input }] of Object.entries(REPORTS)) {
    lines.push("", `  ${name}`, `      ${description}`);
    for (const [key, field] of Object.entries(input.shape)) lines.push(`      --${flag(key).padEnd(8)} ${field.description}`);
  }
  return [...lines, "", "  mcp", "      Serve the reports as MCP tools over stdio.", "", "Every report also takes:", "      --file     Backup file; default: AFFILIATE_REPORT_BACKUP, else the newest one in Downloads", "      --json     Print JSON instead of tables"].join("\n");
}

const isRow = (value) => value !== null && typeof value === "object";

/** Lists of objects as tables, the rest as `name: value`. */
function print(value, name = "") {
  if (Array.isArray(value)) {
    if (name) console.log(`\n${name}`);
    if (value.length) console.table(value);
    else console.log("(none)");
  } else if (isRow(value)) {
    if (name) console.log(`\n${name}`);
    const entries = Object.entries(value);
    for (const [key, item] of entries.filter(([, item]) => !isRow(item))) console.log(`${key}: ${item ?? "-"}`);
    for (const [key, item] of entries.filter(([, item]) => isRow(item))) print(item, name ? `${name}.${key}` : key);
  } else console.log(name ? `${name}: ${value ?? "-"}` : value);
}

async function main() {
  const text = { type: "string" };
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { account: { type: "string", multiple: true }, start: text, end: text, by: text, limit: text, offset: text, search: text, status: text, file: text, json: { type: "boolean" }, help: { type: "boolean", short: "h" } },
  });
  const [name, ...extra] = positionals;
  if (values.help || !name) return console.log(help());
  const { file, json, account, ...rest } = values;
  // An option the server ignored would read as a limit it keeps, such as `mcp --account A`.
  if (name === "mcp" && (extra.length || json || account || Object.keys(rest).length)) throw new Error("mcp takes no option but --file.");
  if (name === "mcp") return void (await import("./mcp.mjs")).serve(file);
  if (!Object.hasOwn(REPORTS, name) || extra.length) throw new Error(`Unknown report "${positionals.join(" ")}". Run with --help for the list.`);
  const args = Object.fromEntries(Object.entries(rest).map(([key, value]) => [key, NUMBERS.includes(key) ? Number(value) : value]));
  const answer = report(name, account ? { ...args, accounts: account } : args, { file });
  if (json) return console.log(JSON.stringify(answer, null, 2));
  console.log(`Data from the backup of ${answer.backup_created_at}`);
  print(answer.result);
}

main().catch((error) => {
  console.error(error instanceof z.ZodError ? z.prettifyError(error) : error.message);
  process.exitCode = 1;
});
