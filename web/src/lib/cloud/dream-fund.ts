// The one "quỹ ước mơ" of the race page, kept in `meta/settings` as `prefs.dream_fund.current` = {name, price, since, at},
// so it follows the seller to their other devices; a backup merges it by its own `at`, like a day note. Plain data, so
// it runs under `node --test`.
import { dayNumber, fromDayNumber } from "../engine/report-model.ts";
import { dreamFundPath, type Path } from "./field-paths.ts";
import { CloudError } from "./sample-model.ts";
import type { SettingsDoc } from "./settings-model.ts";

export const MAX_FUND_NAME_CHARS = 60;
export const MAX_FUND_PRICE = 1_000_000_000_000;
export const FUND_KEY = "current";

export interface DreamFund {
  name: string;
  price: number;
  /** "YYYY-MM-DD": money settled from this day on fills the jar. */
  since: string;
  /** The full jar has been celebrated, on whichever device saw it first. */
  cheered?: true;
}

const isDay = (day: unknown): day is string => typeof day === "string" && /^20\d{2}-\d{2}-\d{2}$/.test(day) && fromDayNumber(dayNumber(day)) === day;
const fitsName = (name: string) => name !== "" && [...name].length <= MAX_FUND_NAME_CHARS;
const fitsPrice = (price: unknown): price is number => Number.isInteger(price) && (price as number) > 0 && (price as number) <= MAX_FUND_PRICE;

/** A stored entry, or null when its name, price or day fails validation. */
export function readDreamFund(item: unknown): DreamFund | null {
  const { name, price, since, cheered } = (item ?? {}) as Partial<Record<keyof DreamFund, unknown>>;
  const text = typeof name === "string" ? name.trim() : "";
  return fitsName(text) && fitsPrice(price) && isDay(since) ? { name: text, price, since, ...(cheered === true && { cheered }) } : null;
}

export function storedDreamFund(settings: SettingsDoc): DreamFund | null {
  return readDreamFund((settings.prefs?.dream_fund as Record<string, unknown> | undefined)?.[FUND_KEY]);
}

/**
 * The field-path write of the fund; throws what the user has to correct. A new name keeps the cheer of the `stored` fund,
 * which a form opened just before the jar cheered does not know; a new price or start day is a new jar to fill.
 */
export function dreamFundWrite(fund: DreamFund, at: number, stored: DreamFund | null = null): [Path, DreamFund & { at: number }] {
  const name = fund.name.trim();
  if (!name) throw new CloudError("Nhập tên món bạn muốn mua.");
  if (!fitsName(name)) throw new CloudError(`Tên món dài tối đa ${MAX_FUND_NAME_CHARS} ký tự.`);
  if (!fitsPrice(fund.price)) throw new CloudError("Nhập giá là số tiền lớn hơn 0, tối đa 1.000.000.000.000 ₫.");
  if (!isDay(fund.since)) throw new CloudError("Chọn một ngày bắt đầu hợp lệ.");
  const cheered = fund.cheered || (stored?.cheered && stored.price === fund.price && stored.since === fund.since);
  return [dreamFundPath(FUND_KEY), { name, price: fund.price, since: fund.since, ...(cheered && { cheered: true as const }), at }];
}
