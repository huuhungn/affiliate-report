/**
 * Where a runner's label stands beside its mark at day `at` of `days`: the upper runner above its mark, the lower one below.
 * `low` = the mark is so near the axis line that below are the day numbers; the lower name then goes beside its mark.
 */
export function markerLabel(at: number, days: number, above: boolean, low: boolean): { dx: number; dy: number; anchor: "start" | "middle" | "end" } {
  const late = at > days * 0.85;
  if (low && !above) return { dx: late ? -13 : 13, dy: 4, anchor: late ? "end" : "start" };
  // Kept inside the plot near either end.
  return { dx: 0, dy: above ? -13 : 22, anchor: at < days * 0.15 ? "start" : late ? "end" : "middle" };
}
