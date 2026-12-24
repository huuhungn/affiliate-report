/** A product line of the analytics answer, as far as this check reads it. */
export interface RefusalRow {
  id: string;
  label: string;
  order_lines: number;
  ineligible_rate: number | null;
}

/** Fewer refused lines than this are bad luck, whatever the share. */
const MIN_REFUSED = 5;
/** Standard deviations above the overall share. Three, because every listed product is tested at once. */
const SIGMAS = 3;
/** With very many orders a tiny difference is certain and still not worth a warning. */
const MIN_RATIO = 1.5;

/** The product that lost the most lines beyond what the overall refused share explains, or null. */
export function mostRefusedProduct<T extends RefusalRow>(products: readonly T[], overallRate: number | null | undefined): T | null {
  if (!overallRate || overallRate >= 1) return null;
  let worst: T | null = null;
  let worstExcess = 0;
  for (const row of products) {
    const rate = row.ineligible_rate ?? 0;
    const refused = rate * row.order_lines;
    const expected = overallRate * row.order_lines;
    const excess = refused - expected;
    // Rounded: the rate is a rounded share, so 5 refused lines can come back as 4.9999.
    if (Math.round(refused) < MIN_REFUSED || rate < MIN_RATIO * overallRate) continue;
    if (excess < SIGMAS * Math.sqrt(expected * (1 - overallRate)) || excess <= worstExcess) continue;
    worst = row;
    worstExcess = excess;
  }
  return worst;
}
