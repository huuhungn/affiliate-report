// The LIVEs of the viewed range, seen through their orders. Not part of the Python oracle.
import { compareText, filterLines, type Line, type ReportModel } from "./report-model.ts";
import { scope, type Request } from "./reports.ts";
import { videoKey } from "./sample-earnings.ts";
import { isLive } from "./video-life.ts";

export interface LiveSession {
  account: string;
  content_id: string;
  /** Order time of the first and last order, as exported (Vietnam time); not the start and end of the LIVE. */
  first_at: string | null;
  last_at: string | null;
  /** Distinct orders, refused ones too, as in the other sections of the page. */
  orders: number;
  actual_commission: number;
  products: number;
  /** The product that earned most; null = none earned. */
  best_product: { name: string; actual_commission: number } | null;
}

export interface LiveSessions {
  /** Newest first, at most `top`. */
  sessions: LiveSession[];
  /** Of every LIVE of the viewed range, listed or not. */
  total: number;
  actual_commission: number;
}

export function liveSessions(model: ReportModel, request: Request, top = 10): LiveSessions {
  const lives = new Map<string, Line[]>();
  for (const line of filterLines(model.lines, scope(model, request).query)) {
    if (!isLive(line)) continue;
    const key = videoKey(line.account, line.content_id!);
    const lines = lives.get(key);
    if (lines) lines.push(line);
    else lives.set(key, [line]);
  }

  const sessions = [...lives.values()].map((lines): LiveSession => {
    const dates = lines.flatMap((line) => line.order_date ?? []).sort();
    const products = new Map<string, { name: string; actual_commission: number }>();
    for (const line of lines) {
      const id = line.product_id ?? line.product_name;
      if (id === null) continue;
      const product = products.get(id) ?? { name: line.product_name ?? id, actual_commission: 0 };
      product.actual_commission += line.actual_commission;
      products.set(id, product);
    }
    return {
      account: lines[0].account,
      content_id: lines[0].content_id!,
      first_at: dates[0] ?? null,
      last_at: dates[dates.length - 1] ?? null,
      orders: new Set(lines.map((line) => line.order_no)).size,
      actual_commission: lines.reduce((sum, line) => sum + line.actual_commission, 0),
      products: products.size,
      best_product: [...products.values()].filter((product) => product.actual_commission > 0).sort((a, b) => b.actual_commission - a.actual_commission || compareText(a.name, b.name))[0] ?? null,
    };
  });
  sessions.sort((a, b) => compareText(b.first_at ?? "", a.first_at ?? "") || compareText(a.content_id, b.content_id) || compareText(a.account, b.account));
  return { sessions: sessions.slice(0, top), total: sessions.length, actual_commission: sessions.reduce((sum, session) => sum + session.actual_commission, 0) };
}
