// One product of the ranking, opened on its own. Not part of the Python oracle.
import { summary, type Summary } from "./analytics.ts";
import { compareText, filterLines, type Line, type ReportModel } from "./report-model.ts";
import { scope, type Request } from "./reports.ts";
import { videoKey } from "./sample-earnings.ts";
import { contentDates, isVideo } from "./video-life.ts";

export interface ProductVideo {
  account: string;
  content_id: string;
  /** Vietnam time, "YYYY-MM-DDTHH:MM:SS"; null = the id does not tell. */
  posted_at: string | null;
  orders: number;
  actual_commission: number;
}

export interface ProductDetail {
  now: Summary;
  before: Summary | null;
  /** The product was sold under more than one name; its figures, like its one row of the ranking, cover them all. */
  renamed: boolean;
  /** Every name its orders of the range carry. */
  names: string[];
  /** Actual commission by order day; a day without orders is absent. */
  daily: Record<string, number>;
  videos: ProductVideo[];
  /** The videos after the listed ones. */
  more_videos: { videos: number; actual_commission: number };
  /** What no video brought: a LIVE, the shop tab, or a line whose source the export leaves out. */
  other_commission: number;
}

const commissionOf = (lines: readonly Line[]) => lines.reduce((sum, line) => sum + line.actual_commission, 0);

/** `previous` is the range analytics() compared with, or null when it was not fully imported. */
export function productDetail(model: ReportModel, request: Request, productId: string, previous: { start: string; end: string } | null, top = 5): ProductDetail {
  const { query } = scope(model, request);
  const linesOf = (range: { start?: string; end?: string }) => filterLines(model.lines, { ...query, ...range, productIds: [productId] });
  const lines = linesOf({});
  const daily: Record<string, number> = {};
  const byVideo = new Map<string, Line[]>();
  const others: Line[] = [];
  for (const line of lines) {
    if (line.day !== null) daily[line.day] = (daily[line.day] ?? 0) + line.actual_commission;
    if (!isVideo(line)) {
      others.push(line);
      continue;
    }
    const key = videoKey(line.account, line.content_id!);
    const sold = byVideo.get(key);
    if (sold) sold.push(line);
    else byVideo.set(key, [line]);
  }
  const ranked = [...byVideo.values()]
    .map((sold) => ({ account: sold[0].account, content_id: sold[0].content_id!, orders: new Set(sold.map((line) => line.order_no)).size, actual_commission: commissionOf(sold) }))
    .sort((a, b) => b.actual_commission - a.actual_commission || b.orders - a.orders || compareText(a.content_id, b.content_id) || compareText(a.account, b.account));
  const listed = ranked.slice(0, top);
  const rest = ranked.slice(top);
  const dates = contentDates(model, listed.map((video) => video.content_id));
  return {
    now: summary(lines),
    before: previous && summary(linesOf(previous)),
    renamed: new Set(lines.map((line) => line.product_name)).size > 1,
    names: [...new Set(lines.map((line) => line.product_name).filter((name) => name !== null))],
    daily,
    videos: listed.map((video) => ({ ...video, posted_at: dates[video.content_id].posted_at })),
    more_videos: { videos: rest.length, actual_commission: rest.reduce((sum, video) => sum + video.actual_commission, 0) },
    other_commission: commissionOf(others),
  };
}
