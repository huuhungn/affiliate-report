// Which product to film again: one its videos earned on, that has rested and still sells. Not part of the Python oracle.
// Like the other engine modules it reads no clock: `today` is the Vietnam date of the request.
import { FRESH_DAYS, MIN_RECENT_ORDERS, MIN_VIDEOS, RECENT_DAYS, REST_DAYS } from "../film-next-limits.ts";
import { importCoverage, importReach } from "./analytics.ts";
import { identity } from "./identity.ts";
import { keepRate, refunded, worth, WORTH_DAYS } from "./race.ts";
import { addDays, compareText, daysBetween, median, type Line, type ReportModel } from "./report-model.ts";
import { isVideo, postedAt } from "./video-life.ts";

export interface FilmNext {
  account: string;
  /** The key of identity(): the product's id, or its name. */
  product_id: string;
  /** The name on its latest order. */
  product_name: string;
  /** Videos in the median. */
  videos: number;
  /** Median of what the product earned in the first 30 days of those videos. */
  per_video: number;
  /** Day of the newest video that sold it. */
  last_posted: string;
  /** Days from `last_posted` to `data_to`. */
  rested: number;
  recent_orders: number;
  data_to: string;
  /** Content id of the video in the median that earned most on it. */
  best_video: string;
  /** Accounts with data no older than FRESH_DAYS and no accepted order of it. */
  not_yet: string[];
}

const accepted = (line: Line) => !line.ineligible && !refunded(line);

function listed<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

interface Product {
  named: Line | null;
  orders: Set<number>;
  last: string;
  videos: { content_id: string; value: number }[];
}

/** `accounts` is the resolved (active) scope. One row per product: the account it earns most on. */
export function filmNext(model: ReportModel, accounts: readonly string[], today: string, top = 3): FilmNext[] {
  const scope = new Set(accounts);
  const lines = model.lines.filter((line) => scope.has(line.account));
  const productOf = identity(lines, "product_id", "product_name");
  const coverage = importCoverage(model, accounts, "2016-01-01", today);
  // Nothing is said of an account that never had an import, or whose data is too old to say what it sells now.
  const current = [...importReach(model, coverage)].filter(([, { reach }]) => daysBetween(reach, today) <= FRESH_DAYS);

  const byAccount = new Map<string, Line[]>();
  const sellers = new Map<string, Set<string>>(); // product -> accounts with an accepted order of it
  for (const line of lines) {
    listed(byAccount, line.account, line);
    const key = accepted(line) ? productOf(line) : null;
    if (!key) continue;
    const own = sellers.get(key);
    if (own) own.add(line.account);
    else sellers.set(key, new Set([line.account]));
  }

  const found: FilmNext[] = [];
  for (const [account, { reach: data_to }] of current) {
    const own = byAccount.get(account) ?? [];
    const keep = keepRate(own, today);
    const since = addDays(data_to, 1 - RECENT_DAYS);
    const spans = coverage.get(account)!;

    const products = new Map<string, Product>();
    const videos = new Map<string, Line[]>();
    for (const line of own) {
      if (isVideo(line)) listed(videos, line.content_id!, line);
      const key = productOf(line);
      if (!key) continue;
      let product = products.get(key);
      if (!product) products.set(key, (product = { named: null, orders: new Set(), last: "", videos: [] }));
      if (line.product_name && (line.order_date ?? "") >= (product.named?.order_date ?? "")) product.named = line;
      if (line.day !== null && line.day >= since && line.day <= data_to && accepted(line)) product.orders.add(line.order_no);
    }

    const shares: number[] = []; // what each whole video earned in its first 30 days, on each of its products
    for (const [content_id, ofVideo] of videos) {
      const posted = postedAt(content_id, ofVideo)?.slice(0, 10);
      if (posted === undefined) continue;
      const through = addDays(posted, WORTH_DAYS - 1);
      // The same videos contentWorth() of race.ts reads: the first 30 days are over and imported.
      const whole = daysBetween(posted, today) >= WORTH_DAYS && spans.some(([from, to]) => from <= posted && through <= to);
      const values = new Map<string, number>(); // what this video's first 30 days earned, per product
      for (const line of ofVideo) {
        const key = productOf(line);
        if (key) values.set(key, (values.get(key) ?? 0) + (line.day !== null && line.day <= through ? worth(line, keep) : 0));
      }
      for (const [key, value] of values) {
        const product = products.get(key)!;
        if (posted > product.last) product.last = posted;
        if (!whole) continue;
        product.videos.push({ content_id, value });
        shares.push(value);
      }
    }

    // What a product usually earns in one of the account's videos, however few they are. Like with like: a video that
    // sold several products is not held against each of them as one sum.
    const usual = median(shares);
    for (const [key, { named, orders, last, videos: counted }] of products) {
      if (counted.length < MIN_VIDEOS || orders.size < MIN_RECENT_ORDERS) continue;
      const rested = daysBetween(last, data_to);
      const per_video = median(counted.map((video) => video.value));
      if (rested < REST_DAYS || per_video <= 0 || per_video < usual) continue;
      const best = counted.reduce((high, video) => (video.value > high.value ? video : high));
      found.push({
        account,
        product_id: key,
        product_name: named?.product_name ?? key,
        videos: counted.length,
        per_video,
        last_posted: last,
        rested,
        recent_orders: orders.size,
        data_to,
        best_video: best.content_id,
        not_yet: current.map(([other]) => other).filter((other) => !sellers.get(key)?.has(other)),
      });
    }
  }
  found.sort((a, b) => b.per_video - a.per_video || compareText(a.last_posted, b.last_posted) || compareText(a.product_id, b.product_id) || compareText(a.account, b.account));
  return found.filter((item, at) => found.findIndex((other) => other.product_id === item.product_id) === at).slice(0, top);
}
