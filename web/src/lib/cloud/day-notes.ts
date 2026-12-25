// The notes on days of the trend chart, kept in `meta/settings` as `prefs.day_notes.<yyyy-mm-dd>` = {text, at}: each is
// written and removed on its own field path, for all accounts together. Plain data, so it runs under `node --test`.
import { dayNumber, fromDayNumber } from "../engine/report-model.ts";
import { NOTE_DAYS } from "../trend.ts";
import { dayNotePath, type Path } from "./field-paths.ts";
import { CloudError } from "./sample-model.ts";
import type { SettingsDoc } from "./settings-model.ts";

export const MAX_DAY_NOTES = 300;
export const MAX_DAY_NOTE_CHARS = 120;

export interface DayNote {
  day: string;
  text: string;
}

/** A calendar day that exists (2026-02-30 has the shape but is refused), within NOTE_DAYS: a half-typed year reads as 0202. */
export const isDay = (day: unknown): day is string => typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= NOTE_DAYS.first && day <= NOTE_DAYS.last && fromDayNumber(dayNumber(day)) === day;

const fits = (text: string) => text !== "" && [...text].length <= MAX_DAY_NOTE_CHARS;

/** One stored entry, or null when its day or text fails validation. */
export function readDayNote(day: string, item: unknown): DayNote | null {
  const stored = (item as { text?: unknown } | null)?.text;
  const text = typeof stored === "string" ? stored.trim() : "";
  return isDay(day) && fits(text) ? { day, text } : null;
}

/** The stored notes by day; an entry that fails validation is dropped. */
export function storedDayNotes(settings: SettingsDoc): DayNote[] {
  const map = settings.prefs?.day_notes;
  if (!map || typeof map !== "object" || Array.isArray(map)) return [];
  return Object.entries(map as Record<string, unknown>)
    .flatMap(([day, item]) => readDayNote(day, item) ?? [])
    .sort((a, b) => (a.day < b.day ? -1 : 1));
}

/** The field-path write of one day's note; throws what the user has to correct. */
export function dayNoteWrite(settings: SettingsDoc, day: string, text: string, at: number): [Path, { text: string; at: number }] {
  if (!isDay(day)) throw new CloudError("Chọn một ngày hợp lệ.");
  const cleaned = text.trim();
  if (!cleaned) throw new CloudError("Nhập nội dung ghi chú.");
  if (!fits(cleaned)) throw new CloudError(`Ghi chú dài tối đa ${MAX_DAY_NOTE_CHARS} ký tự.`);
  const notes = storedDayNotes(settings);
  if (notes.length >= MAX_DAY_NOTES && !notes.some((note) => note.day === day)) {
    throw new CloudError(`Chỉ lưu được tối đa ${MAX_DAY_NOTES} ghi chú. Hãy xoá bớt ghi chú cũ.`, 409);
  }
  return [dayNotePath(day), { text: cleaned, at }];
}
