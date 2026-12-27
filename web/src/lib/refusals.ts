/** The statuses of a line whose fate is known: only these are judged, and only these does the alert link to. */
export const DECIDED_STATUSES = ["settled", "ineligible"];

/** A product's decided lines and how many of them were lost. */
export interface RefusalRow {
  id: string;
  label: string;
  decided: number;
  lost: number;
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
    const expected = overallRate * row.decided;
    const excess = row.lost - expected;
    if (row.lost < MIN_REFUSED || row.lost / row.decided < MIN_RATIO * overallRate) continue;
    if (excess < SIGMAS * Math.sqrt(expected * (1 - overallRate)) || excess <= worstExcess) continue;
    worst = row;
    worstExcess = excess;
  }
  return worst;
}
