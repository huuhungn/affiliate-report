/**
 * Where a runner's label stands beside its mark at day `at` of `days`. The upper runner is named above, the lower one below.
 * In the first days both marks sit on the axis line and below is where the day numbers are, so the lower name goes to the
 * right of its mark instead.
 */
export function markerLabel(at: number, days: number, above: boolean): { dx: number; dy: number; anchor: "start" | "middle" | "end" } {
  const early = at < days * 0.15;
  if (early && !above) return { dx: 13, dy: 4, anchor: "start" };
  // Kept inside the plot near either end.
  return { dx: 0, dy: above ? -13 : 22, anchor: early ? "start" : at > days * 0.85 ? "end" : "middle" };
}
