// The column matches a user confirmed, kept in `meta/settings` as `prefs.column_aliases`: a list of {header, field}
// pairs, the exact header text of an export and the TikTok field it holds. Plain data, so it runs under `node --test`.
import { EXPECTED_HEADERS, type ColumnAlias, type ColumnAliases } from "../engine/parser.ts";
import { CloudError } from "./sample-model.ts";
import type { SettingsDoc } from "./settings-model.ts";

export const MAX_COLUMN_ALIASES = 100;
export const MAX_ALIAS_HEADER_CHARS = 200;

const FIELDS: ReadonlySet<string> = new Set(EXPECTED_HEADERS);

const valid = (item: unknown): item is ColumnAlias => {
  const { header, field } = (item ?? {}) as Partial<ColumnAlias>;
  return typeof header === "string" && header.length > 0 && header.length <= MAX_ALIAS_HEADER_CHARS && typeof field === "string" && FIELDS.has(field) && !FIELDS.has(header);
};

/** The stored list with every entry that fails validation dropped, and the last of two entries for one header kept. */
export function parseAliases(value: unknown): ColumnAlias[] {
  const byHeader = new Map<string, ColumnAlias>();
  for (const item of Array.isArray(value) ? value : []) if (valid(item)) byHeader.set(item.header, { header: item.header, field: item.field });
  return [...byHeader.values()].slice(-MAX_COLUMN_ALIASES);
}

export const storedAliases = (settings: SettingsDoc): ColumnAlias[] => parseAliases(settings.prefs?.column_aliases);

export const aliasMap = (aliases: readonly ColumnAlias[]): ColumnAliases => new Map(aliases.map(({ header, field }) => [header, field]));

/** `added` replaces the entry of the same header and goes last, so the oldest entries are the ones dropped at the cap. */
export function mergeAliases(stored: readonly ColumnAlias[], added: readonly ColumnAlias[]): ColumnAlias[] {
  const clean = parseAliases(added);
  if (clean.length !== added.length) throw new CloudError("Cách ghép cột không hợp lệ.");
  const headers = new Set(clean.map((item) => item.header));
  return [...stored.filter((item) => !headers.has(item.header)), ...clean].slice(-MAX_COLUMN_ALIASES);
}

export const withoutAlias = (stored: readonly ColumnAlias[], header: string): ColumnAlias[] => stored.filter((item) => item.header !== header);
