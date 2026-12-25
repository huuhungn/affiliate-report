// Which shops' samples paid, and what else of those shops already sold. Not part of the Python oracle.
import { productNameKey } from "../samples.ts";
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
 * A shop is its `shop_id`; a line without one joins the only shop that carries its name, over every line of the model.
 * A name two ids share credits neither.
 */
function shopIdentity(lines: readonly Line[]) {
  const keys = new Map<string, string>();
  const keyOf = (name: string) => keys.get(name) ?? keys.set(name, productNameKey(name)).get(name)!;
  const byName = new Map<string, string | null>(); // null: shared by several ids
  const names = new Map<string, string>();
  for (const { shop_id, shop_name } of lines) {
    if (shop_id === null || shop_name === null) continue;
    if (!names.has(shop_id)) names.set(shop_id, shop_name);
    const key = keyOf(shop_name);
    const found = byName.get(key);
    byName.set(key, found === undefined || found === shop_id ? shop_id : null);
  }
  const shopOf = ({ shop_id, shop_name }: Line): string | null => {
    if (shop_id !== null) return shop_id;
    if (shop_name === null) return null;
    const key = keyOf(shop_name);
    const found = byName.get(key);
    return found === undefined ? `name:${key}` : found;
  };
  return { shopOf, names };
}

/**
 * `returned`: the samples in view. `sampleNames`: every sample of the viewed accounts, open or returned. `accounts`: the
 * viewed accounts as `resolveAccounts` lists them, so an archived one adds nothing to `more`. A shop is named by the order lines of a sample's own product under its video.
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
  const { shopOf, names } = shopIdentity(model.lines);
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
