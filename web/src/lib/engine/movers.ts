// Products and shops whose commission rose, fell or is new against the range before. Not part of the Python oracle.
import { filterLines, type ReportModel } from "./report-model.ts";
import { scope, type Request } from "./reports.ts";

export interface Mover {
  id: string;
  label: string;
  before: number;
  after: number;
  /** "new" = no order at all in the range before; "gone" = none in this one. */
  kind: "up" | "down" | "new" | "gone";
}

export interface Movers {
  products: Mover[];
  shops: Mover[];
}

function ranked(model: ReportModel, request: Request, previous: { start: string; end: string }, id: "product_id" | "shop_id", name: "product_name" | "shop_name", top: number): Mover[] {
  const { query } = scope(model, request);
  const found = new Map<string, { label: string; named: string; before: number; after: number; earlier: boolean; now: boolean }>();
  const add = (range: { start?: string | null; end?: string | null }, side: "before" | "after") => {
    for (const line of filterLines(model.lines, { ...query, ...range })) {
      const key = line[id];
      if (!key) continue; // lines without an id cannot be told apart, so they cannot be compared
      let entry = found.get(key);
      if (!entry) found.set(key, (entry = { label: key, named: "", before: 0, after: 0, earlier: false, now: false }));
      // A renamed product carries the name of its latest order, whichever file came last.
      if (line[name] && line.day! >= entry.named) {
        entry.label = line[name];
        entry.named = line.day!;
      }
      entry[side] += line.actual_commission;
      entry[side === "before" ? "earlier" : "now"] = true;
    }
  };
  add(previous, "before");
  add({}, "after");
  return [...found]
    .filter(([, entry]) => entry.after !== entry.before)
    .map(([key, { label, before, after, earlier, now }]): Mover => ({ id: key, label, before, after, kind: !earlier ? "new" : !now ? "gone" : after > before ? "up" : "down" }))
    .sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before) || (a.id < b.id ? -1 : 1))
    .slice(0, top);
}

/** `previous` is the range analytics() compared with. Ask only when it was fully imported: a gap there would read as growth. */
export function movers(model: ReportModel, request: Request, previous: { start: string; end: string }, top = 6): Movers {
  return {
    products: ranked(model, request, previous, "product_id", "product_name", top),
    shops: ranked(model, request, previous, "shop_id", "shop_name", top),
  };
}
