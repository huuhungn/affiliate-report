// The column matches a user confirmed, kept in `meta/settings` as `prefs.column_aliases.<key>` = {header, field, at}:
// `header` is the exact header text of an export, `field` the TikTok field it holds, and the key a hash of the header,
// so each match is written and removed on its own field path. Plain data, so it runs under `node --test`.
import { EXPECTED_HEADERS, inspectTable, type ColumnAlias, type ColumnAliases, type ColumnPlan, type ExportTable } from "../engine/parser.ts";
import { needsMapping, rememberableAliases } from "../column-mapping.ts";
import { sha256Hex } from "../engine/sha256.ts";
import { columnAliasPath, type Path } from "./field-paths.ts";
import { CloudError } from "./sample-model.ts";
import type { SettingsDoc } from "./settings-model.ts";

export const MAX_COLUMN_ALIASES = 100;
export const MAX_ALIAS_HEADER_CHARS = 200;

const FIELDS: ReadonlySet<string> = new Set(EXPECTED_HEADERS);
// What pandas makes of a blank header cell (`Unnamed: 5`) or a repeated one (`Name.1`): the name follows the column's
// position, so a later file could put another column there.
const POSITIONAL = /^Unnamed: \d+$|\.\d+$/;

export const aliasKey = (header: string): string => sha256Hex(new TextEncoder().encode(header)).slice(0, 16);

export const valid = (item: unknown): item is ColumnAlias => {
  const { header, field } = (item ?? {}) as Partial<ColumnAlias>;
  return typeof header === "string" && header.length > 0 && header.length <= MAX_ALIAS_HEADER_CHARS && !POSITIONAL.test(header) && typeof field === "string" && FIELDS.has(field) && !FIELDS.has(header);
};

/** One stored match, or null when it fails validation or sits under another header's key. */
export const readAlias = (key: string, item: unknown): ColumnAlias | null => (valid(item) && aliasKey(item.header) === key ? { header: item.header, field: item.field } : null);

/** The stored matches, oldest first; an entry that fails validation or sits under another header's key is dropped. */
export function storedAliases(settings: SettingsDoc): ColumnAlias[] {
  const map = settings.prefs?.column_aliases;
  if (!map || typeof map !== "object" || Array.isArray(map)) return [];
  return Object.entries(map as Record<string, unknown>)
    .flatMap(([key, item]) => {
      const alias = readAlias(key, item);
      return alias ? [{ ...alias, at: Number((item as { at?: unknown }).at) || 0 }] : [];
    })
    .sort((a, b) => a.at - b.at || (a.header < b.header ? -1 : 1))
    .slice(-MAX_COLUMN_ALIASES)
    .map(({ header, field }) => ({ header, field }));
}

export const aliasMap = (aliases: readonly ColumnAlias[]): ColumnAliases => new Map(aliases.map(({ header, field }) => [header, field]));

/** The field-path writes that remember `added` (a header matched again replaces its entry); throws on an invalid match. */
export function aliasWrites(added: readonly ColumnAlias[], at: number): [Path, unknown][] {
  if (!added.every(valid)) throw new CloudError("Cách ghép cột không hợp lệ.");
  return added.map(({ header, field }) => [columnAliasPath(aliasKey(header)), { header, field, at }]);
}

/** Headers to forget so the list stays within the cap once `added` is saved: the oldest first, never one of `added`. */
export function overflowHeaders(stored: readonly ColumnAlias[], added: readonly ColumnAlias[]): string[] {
  const keep = new Set(added.map((item) => item.header));
  const rest = stored.filter((item) => !keep.has(item.header));
  return rest.slice(0, Math.max(0, rest.length + new Set(added.map((item) => item.header)).size - MAX_COLUMN_ALIASES)).map((item) => item.header);
}

/** Names the matches a batch was read with, so a repair can refuse to rebuild it from different ones. Empty for none. */
export function matchesFingerprint(matches: readonly ColumnAlias[]): string {
  if (!matches.length) return "";
  const pairs = matches.map(({ header, field }) => [header, field]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return sha256Hex(new TextEncoder().encode(JSON.stringify(pairs))).slice(0, 16);
}

/**
 * Reads a sheet's column matches: the remembered ones, plus what `choose` returns when required columns are missing.
 * `rememberable` comes from the plan before the choice, where the confirmed headers are still unmatched columns and say
 * whether their text is fixed; after the choice they are fields and no longer in the plan. Null when `choose` cancels.
 */
export async function matchColumns(
  table: ExportTable,
  remembered?: ColumnAliases,
  choose?: (plan: ColumnPlan) => Promise<ColumnAlias[] | null>,
): Promise<{ plan: ColumnPlan; chosen?: ColumnAliases; columnMatches: (ColumnAlias & { confirmed: boolean })[]; rememberable: ColumnAlias[] } | null> {
  const first = inspectTable(table, remembered);
  const confirmed = choose && needsMapping(first) ? await choose(first) : [];
  if (!confirmed) return null;
  const chosen = confirmed.length ? new Map(confirmed.map(({ header, field }) => [header, field] as const)) : undefined;
  const plan = chosen ? inspectTable(table, remembered, chosen) : first;
  const keyOf = (match: ColumnAlias) => `${match.header}\0${match.field}`;
  const keys = new Set(confirmed.map(keyOf));
  const used = plan.applied.filter((match) => keys.has(keyOf(match)));
  return { plan, chosen, columnMatches: plan.applied.map((match) => ({ ...match, confirmed: keys.has(keyOf(match)) })), rememberable: rememberableAliases(first, used) };
}
