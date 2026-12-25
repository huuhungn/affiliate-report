// Videos and LIVEs that already sold the product of an open sample: that sample looks returned. Not part of the Python oracle.
import { productNameKey } from "../samples.ts";
import type { Line, ReportModel } from "./report-model.ts";
import { videoKey } from "./sample-earnings.ts";
import { isLive, isVideo, orderMs, postedAt } from "./video-life.ts";

export interface OpenSample {
  id: number;
  account: string;
  product_name: string;
  /** When a video or a LIVE can have returned this sample. */
  from_ms: number;
  to_ms: number;
  /** A video that went up before this may be the unnamed one another sample of the product was returned with. */
  video_after_ms?: number;
  /** A LIVE whose first order of the product is before this already returned a sample of it. */
  live_after_ms?: number;
}

export interface LikelyReturn {
  content_id: string;
  live: boolean;
  /** ISO time: of a video read from its content id, of a LIVE that of its first order of the product. */
  posted_at: string;
  /** Distinct orders of the product through it; a refused one also shows that it was up. */
  orders: number;
}

/**
 * By sample id: the first video or LIVE of the account that sold a product of the same whole name and went up in the
 * sample's own days. `used` are the videos (`videoKey`) other samples were already returned with; one LIVE can return
 * samples of several products, so only `live_after_ms` holds it back.
 */
export function likelyReturns(model: ReportModel, samples: readonly OpenSample[], used: readonly string[]): Record<number, LikelyReturn> {
  const productKey = (account: string, name: string) => `${account}|${productNameKey(name)}`;
  const wanted = new Map<string, Map<string, Line[]>>(samples.map((sample) => [productKey(sample.account, sample.product_name), new Map()]));
  const taken = new Set(used);
  const keys = new Map<string, string>();
  for (const line of model.lines) {
    if (!line.product_name || (isVideo(line) ? taken.has(videoKey(line.account, line.content_id!)) : !isLive(line))) continue;
    // Few names, many lines: each name is normalized once.
    const raw = `${line.account}|${line.product_name}`;
    let key = keys.get(raw);
    if (key === undefined) keys.set(raw, key = productKey(line.account, line.product_name));
    const videos = wanted.get(key);
    if (!videos) continue;
    const lines = videos.get(line.content_id!);
    if (lines) lines.push(line);
    else videos.set(line.content_id!, [line]);
  }

  const found: Record<number, LikelyReturn> = {};
  for (const sample of samples) {
    let first = Infinity;
    for (const [content_id, lines] of wanted.get(productKey(sample.account, sample.product_name))!) {
      const live = isLive(lines[0]);
      let at = NaN;
      if (live) {
        // The id of a LIVE is no trusted time of it.
        at = lines.reduce((earliest, line) => (line.order_date === null ? earliest : Math.min(earliest, orderMs(line.order_date))), Infinity);
      } else {
        const local = postedAt(content_id, lines);
        if (local !== null) at = Date.parse(`${local}+07:00`);
      }
      const after = (live ? sample.live_after_ms : sample.video_after_ms) ?? 0;
      if (!(at >= sample.from_ms && at >= after && at <= sample.to_ms && at < first)) continue;
      first = at;
      found[sample.id] = { content_id, live, posted_at: new Date(at).toISOString(), orders: new Set(lines.map((line) => line.order_no)).size };
    }
  }
  return found;
}
