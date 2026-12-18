// The column matches a user confirmed, kept in `meta/settings` as `prefs.column_aliases.<key>` = {header, field, at}:
// `header` is the exact header text of an export, `field` the TikTok field it holds, and the key a hash of the header,
// so each match is written and removed on its own field path. Plain data, so it runs under `node --test`.
import { EXPECTED_HEADERS, type ColumnAlias, type ColumnAliases } from "../engine/parser.ts";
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

/** The stored matches, oldest first; an entry that fails validation or sits under another header's key is dropped. */
export function storedAliases(settings: SettingsDoc): ColumnAlias[] {
  const map = settings.prefs?.column_aliases;
  if (!map || typeof map !== "object" || Array.isArray(map)) return [];
  return Object.entries(map as Record<string, unknown>)
    .flatMap(([key, item]) => (valid(item) && aliasKey(item.header) === key ? [{ header: item.header, field: item.field, at: Number((item as { at?: unknown }).at) || 0 }] : []))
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
