// The LIVEs of the viewed range, seen through their orders, and LIVE against video. Not part of the Python oracle.
import { MIN_COMPARE_ORDERS } from "../selling-lead.ts";
import { identity } from "./identity.ts";
import { compareText, filterLines, type Line, type ReportModel } from "./report-model.ts";
import { scope, type Request } from "./reports.ts";
import { videoKey } from "./sample-earnings.ts";
import { isLive, isVideo } from "./video-life.ts";

const TOP_COMPARED = 5;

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

export interface SellingSide {
  /** Distinct LIVEs or videos with an order of the product. */
  contents: number;
  /** Distinct orders, refused ones too. */
  orders: number;
  actual_commission: number;
}

export interface ComparedProduct {
  id: string;
  name: string;
  live: SellingSide;
  video: SellingSide;
}

export interface LiveSessions {
  /** Newest first, at most `top`. */
  sessions: LiveSession[];
  /** Of every LIVE of the viewed range, listed or not. */
  total: number;
  actual_commission: number;
  /** Products of the viewed range with enough orders both ways, most commission first. */
  compared: ComparedProduct[];
}

function comparedProducts(lines: readonly Line[], productOf: (line: Line) => string | null): ComparedProduct[] {
  const side = () => ({ contents: new Set<string>(), orders: new Set<number>(), actual_commission: 0 });
  const products = new Map<string, { name: string; live: ReturnType<typeof side>; video: ReturnType<typeof side> }>();
  for (const line of lines) {
    const id = productOf(line) ?? line.product_name;
    const way = isLive(line) ? "live" : isVideo(line) ? "video" : null;
    if (id === null || way === null) continue;
    let product = products.get(id);
    if (!product) products.set(id, (product = { name: line.product_name ?? id, live: side(), video: side() }));
    product[way].contents.add(videoKey(line.account, line.content_id!));
    product[way].orders.add(line.order_no);
    product[way].actual_commission += line.actual_commission;
  }
  const count = ({ contents, orders, actual_commission }: ReturnType<typeof side>): SellingSide => ({ contents: contents.size, orders: orders.size, actual_commission });
  return [...products]
    .filter(([, { live, video }]) => live.orders.size >= MIN_COMPARE_ORDERS && video.orders.size >= MIN_COMPARE_ORDERS)
    .map(([id, { name, live, video }]) => ({ id, name, live: count(live), video: count(video) }))
    .sort((a, b) => b.live.actual_commission + b.video.actual_commission - (a.live.actual_commission + a.video.actual_commission) || compareText(a.name, b.name) || compareText(a.id, b.id))
    .slice(0, TOP_COMPARED);
}

export function liveSessions(model: ReportModel, request: Request, top = 10): LiveSessions {
  const viewed = filterLines(model.lines, scope(model, request).query);
  const productOf = identity(model.lines, "product_id", "product_name");
  const lives = new Map<string, Line[]>();
  for (const line of viewed) {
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
      const id = productOf(line) ?? line.product_name;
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
  return { sessions: sessions.slice(0, top), total: sessions.length, actual_commission: sessions.reduce((sum, session) => sum + session.actual_commission, 0), compared: comparedProducts(viewed, productOf) };
}
