// Matching the columns of a TikTok export whose headers were renamed, on plain data (no React, no SDK). The import page
// shows what this module suggests and checks; nothing here ever decides for the user.
import type { ColumnAlias, ColumnPlan } from "./engine/parser.ts";

/** The user's choice: TikTok field -> exact header of a column of the file, "" while nothing is chosen. */
export type MappingChoice = Record<string, string>;
export type Suggestion = { column: string; preselect: boolean };

// Below this token overlap a column is too different from the field to be worth suggesting.
const MIN_SIMILARITY = 0.4;

/** Lower case, no diacritics or punctuation: "Hoa hồng (VND)" and "hoa hong vnd" give the same tokens. */
export function nameTokens(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/đ/g, "d")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter(Boolean);
}

/** 1 when the names are the same ignoring spaces, otherwise the share of tokens the two names have in common. */
export function similarity(a: string, b: string): number {
  const left = nameTokens(a);
  const right = nameTokens(b);
  if (!left.length || !right.length) return 0;
  if (left.join("") === right.join("")) return 1;
  const shared = new Set(left.filter((token) => right.includes(token))).size;
  return shared / new Set([...left, ...right]).size;
}

/**
 * The most likely column for each missing field, best match first and each column used once. Two equally good
 * candidates for one field (or one column) are no suggestion at all. Only a free-text name is preselected; for an
 * amount, id, date, currency, status or other classifying field the suggestion is a hint (`preselect` false) and the
 * select stays empty until the user picks a column.
 */
export function suggestColumns(plan: ColumnPlan): Record<string, Suggestion> {
  const pairs = plan.missing.flatMap(({ field, descriptive }, order) =>
    plan.unmatched.map(({ header }, at) => ({ field, descriptive, column: header, score: similarity(field, header), order: order * plan.unmatched.length + at })),
  ).filter((pair) => pair.score >= MIN_SIMILARITY);
  const tied = (pair: (typeof pairs)[number]) => pairs.some((other) => other !== pair && other.score === pair.score && (other.field === pair.field || other.column === pair.column));
  const taken = new Set<string>();
  const columns = new Set<string>();
  const suggestions: Record<string, Suggestion> = {};
  for (const pair of pairs.sort((a, b) => b.score - a.score || a.order - b.order)) {
    if (taken.has(pair.field) || columns.has(pair.column) || tied(pair)) continue;
    taken.add(pair.field);
    columns.add(pair.column);
    suggestions[pair.field] = { column: pair.column, preselect: pair.descriptive };
  }
  return suggestions;
}

/** Whether the dialog can help: every required field has a column left to take. Otherwise the import fails as before. */
export function needsMapping(plan: ColumnPlan): boolean {
  const required = plan.missing.filter((item) => item.required).length;
  return required > 0 && plan.unmatched.length >= required;
}

/**
 * Field -> message for everything that blocks the import: a required field without a column, a column that is not in
 * the file, or one column given to two fields. Optional fields may stay empty. An empty result means go on.
 */
export function validateMapping(plan: ColumnPlan, choice: MappingChoice): Record<string, string> {
  const errors: Record<string, string> = {};
  const columns = new Set(plan.unmatched.map((item) => item.header));
  const users = new Map<string, string[]>();
  for (const { field, required } of plan.missing) {
    const column = choice[field] ?? "";
    if (!column) {
      if (required) errors[field] = "Chọn một cột cho trường bắt buộc này.";
    } else if (!columns.has(column)) {
      errors[field] = "Cột này không có trong tệp.";
    } else {
      users.set(column, [...(users.get(column) ?? []), field]);
    }
  }
  for (const [, fields] of users) {
    if (fields.length < 2) continue;
    for (const field of fields) errors[field] = `Mỗi cột chỉ dùng cho một trường; cột này cũng đang chọn cho «${fields.filter((other) => other !== field).join("», «")}».`;
  }
  return errors;
}

/** The pairs to read the file with: only fields with a column, in the order of the plan. */
export function aliasesFromChoice(plan: ColumnPlan, choice: MappingChoice): ColumnAlias[] {
  return plan.missing.flatMap(({ field }) => (choice[field] ? [{ header: choice[field], field }] : []));
}

/** The pairs worth remembering: only columns whose header text is the same in any file, never `Unnamed: 5` or `Name.1`. */
export function rememberableAliases(plan: ColumnPlan, aliases: readonly ColumnAlias[]): ColumnAlias[] {
  const stable = new Set(plan.unmatched.filter((item) => item.stable).map((item) => item.header));
  return aliases.filter((alias) => stable.has(alias.header));
}
