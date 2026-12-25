// Videos that already sold the product of an open sample: that sample looks returned. Not part of the Python oracle.
import { productNameKey } from "../samples.ts";
import type { Line, ReportModel } from "./report-model.ts";
import { videoKey } from "./sample-earnings.ts";
import { isVideo, postedAt } from "./video-life.ts";

export interface OpenSample {
  id: number;
  account: string;
  product_name: string;
  /** When a video for this sample can have gone up. */
  from_ms: number;
  to_ms: number;
}

export interface LikelyReturn {
  content_id: string;
  /** ISO time, read from the content id. */
  posted_at: string;
  /** Distinct orders of the product through the video; a refused one also shows that the video is up. */
  orders: number;
}

/**
 * By sample id: the first video of the account that sold a product of the same whole name and went up in the sample's
 * own days. `used` are the videos (`videoKey`) other samples were already returned with.
 */
export function likelyReturns(model: ReportModel, samples: readonly OpenSample[], used: readonly string[]): Record<number, LikelyReturn> {
  const productKey = (account: string, name: string) => `${account}|${productNameKey(name)}`;
  const wanted = new Map<string, Map<string, Line[]>>(samples.map((sample) => [productKey(sample.account, sample.product_name), new Map()]));
  const taken = new Set(used);
  const keys = new Map<string, string>();
  for (const line of model.lines) {
    if (!line.product_name || !isVideo(line) || taken.has(videoKey(line.account, line.content_id!))) continue;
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
      const local = postedAt(content_id, lines);
      const at = local === null ? NaN : Date.parse(`${local}+07:00`);
      if (!(at >= sample.from_ms && at <= sample.to_ms && at < first)) continue;
      first = at;
      found[sample.id] = { content_id, posted_at: new Date(at).toISOString(), orders: new Set(lines.map((line) => line.order_no)).size };
    }
  }
  return found;
}
