// Which shops' samples paid, and what else of those shops already sold. Not part of the Python oracle.
import { productNameKey } from "../samples.ts";
import { identity } from "./identity.ts";
import { compareText, type Line, type ReportModel } from "./report-model.ts";
import { videoKey } from "./sample-earnings.ts";

const TOP_SHOPS = 3;
const TOP_MORE = 3;

/** A returned sample whose video has a full link; `video` is its `videoKey`. */
export interface ReturnedSample {
  video: string;
  product_name: string;
}

export interface SampleShop {
  id: string;
  name: string;
  /** Samples that sold through their video. */
  samples: number;
  commission: number;
  /** Per sample that sold. */
  average: number;
  /** Other products of the shop that already earned and have no sample of that name, most first. */
  more: { name: string; actual_commission: number }[];
}

const counts = (line: Line) => !line.ineligible && (line.status === "settled" || line.status === "pending");
const byCommission = (a: { name: string; actual_commission: number }, b: { name: string; actual_commission: number }) => b.actual_commission - a.actual_commission || compareText(a.name, b.name);

/**
 * By sample id: what the account's counted lines of a product with the sample's whole name have earned, over all
 * imported orders. A sample whose product earned nothing is absent.
 */
export function productEarnings(model: ReportModel, samples: readonly { id: number; account: string; product_name: string }[]): Record<number, number> {
  const keyOf = (account: string, name: string) => `${account}|${productNameKey(name)}`;
  const wanted = new Map(samples.map((sample) => [keyOf(sample.account, sample.product_name), 0]));
  const keys = new Map<string, string>(); // few names, many lines: each is normalized once
  for (const line of model.lines) {
    if (line.product_name === null || !counts(line)) continue;
    const raw = `${line.account}|${line.product_name}`;
    let key = keys.get(raw);
    if (key === undefined) keys.set(raw, key = keyOf(line.account, line.product_name));
    const sum = wanted.get(key);
    if (sum !== undefined) wanted.set(key, sum + line.actual_commission);
  }
  return Object.fromEntries(samples.flatMap((sample) => {
    const sum = wanted.get(keyOf(sample.account, sample.product_name))!;
    return sum > 0 ? [[sample.id, sum]] : [];
  }));
}

/**
 * `returned`: the samples in view. `sampleNames`: every sample of the viewed accounts, open or returned. `accounts`: the
 * viewed accounts as `resolveAccounts` lists them, so an archived one adds nothing to `more`. A shop is named by the order lines of a sample's own product under its video.
 * A line without a `shop_id` joins the only shop that carries its name (`identity`).
 */
export function sampleShops(model: ReportModel, returned: readonly ReturnedSample[], sampleNames: readonly string[], accounts: readonly string[]): SampleShop[] {
  // Samples of one product returned with one video are one entry: its commission counts once.
  const wanted = new Map<string, number>();
  const keyOf = (video: string, name: string) => JSON.stringify([video, productNameKey(name)]);
  for (const sample of returned) {
    const key = keyOf(sample.video, sample.product_name);
    wanted.set(key, (wanted.get(key) ?? 0) + 1);
  }
  const videos = new Set(returned.map((sample) => sample.video));
  const shopOf = identity(model.lines, "shop_id", "shop_name");
  const names = new Map<string, string>(); // for a shop whose counted lines carry only the id
  for (const { shop_id, shop_name } of model.lines) if (shop_id && shop_name && !names.has(shop_id)) names.set(shop_id, shop_name);
  const shops = new Map<string, { name: string; commission: number; sold: Set<string> }>();
  for (const line of model.lines) {
    const shop = shopOf(line);
    if (shop === null || line.content_id === null || line.product_name === null || !counts(line)) continue;
    const video = videoKey(line.account, line.content_id);
    if (!videos.has(video)) continue;
    const key = keyOf(video, line.product_name);
    if (!wanted.has(key)) continue;
    const found = shops.get(shop) ?? { name: names.get(shop) ?? line.shop_name ?? shop, commission: 0, sold: new Set<string>() };
    found.commission += line.actual_commission;
    found.sold.add(key);
    shops.set(shop, found);
  }
  const best = [...shops]
    .filter(([, shop]) => shop.commission > 0)
    .map(([id, { name, commission, sold }]) => {
      const samples = [...sold].reduce((sum, key) => sum + wanted.get(key)!, 0);
      return { id, name, samples, commission, average: commission / samples };
    })
    .sort((a, b) => b.average - a.average || b.commission - a.commission || compareText(a.name, b.name) || compareText(a.id, b.id))
    .slice(0, TOP_SHOPS);

  const sampled = new Set(sampleNames.map(productNameKey));
  const viewed = new Set(accounts);
  const keys = new Map<string, string>(); // a shop has few products and many lines
  const others = new Map(best.map((shop) => [shop.id, new Map<string, { name: string; actual_commission: number }>()]));
  for (const line of model.lines) {
    const products = others.get(shopOf(line) ?? "");
    if (!products || line.product_name === null || !counts(line) || !viewed.has(line.account)) continue;
    const key = keys.get(line.product_name) ?? productNameKey(line.product_name);
    keys.set(line.product_name, key);
    if (sampled.has(key)) continue;
    const product = products.get(key) ?? { name: line.product_name, actual_commission: 0 };
    product.actual_commission += line.actual_commission;
    products.set(key, product);
  }
  return best.map((shop) => ({ ...shop, more: [...others.get(shop.id)!.values()].filter((product) => product.actual_commission > 0).sort(byCommission).slice(0, TOP_MORE) }));
}
