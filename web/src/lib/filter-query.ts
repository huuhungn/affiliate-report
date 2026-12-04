export type FilterQuery = {
  month: string;
  start: string;
  end: string;
  accounts: string[];
  statuses: string[];
  search: string;
  productIds?: string[];
  shopIds?: string[];
};

export const ORDER_PAGE_SIZES = [50, 100, 200];
export const NARROW_VIEWPORT_QUERY = "(max-width: 760px)";

// Order cards on a phone are several times taller than table rows: 100 per page made the page
// over 30,000px tall, so narrow screens default to 50. An explicit valid `size` always wins.
export function orderPageSize(sizeParam: string | null, narrowViewport: boolean) {
  const size = Number(sizeParam);
  if (ORDER_PAGE_SIZES.includes(size)) return size;
  return narrowViewport ? 50 : 100;
}

export function buildFilterHref(pathname: string, filters: FilterQuery, accounts: string[], statuses: string[]) {
  const query = new URLSearchParams();
  query.set("month", filters.month);
  query.set("start", filters.start);
  query.set("end", filters.end);
  if (filters.accounts.length !== accounts.length) filters.accounts.forEach((account) => query.append("account", account));
  if (statuses.length && filters.statuses.length !== statuses.length) filters.statuses.forEach((status) => query.append("status", status));
  if (filters.search.trim()) query.set("search", filters.search.trim());
  // Exact id filters come from analytics links and have no form field: changing the dates keeps them.
  filters.productIds?.forEach((id) => query.append("product_id", id));
  filters.shopIds?.forEach((id) => query.append("shop_id", id));
  return `${pathname}?${query.toString()}`;
}

/** The same page and filters over another period, back on the first page of results. */
export function periodHref(pathname: string, params: string, range: { month: string; start: string; end: string }) {
  const query = new URLSearchParams(params);
  query.set("month", range.month);
  query.set("start", range.start);
  query.set("end", range.end);
  query.delete("page");
  return `${pathname}?${query.toString()}`;
}

/** Text typed in the command palette that reads as a TikTok order or SKU id (15-20 digits; real ones have 18-19), or null. */
export function orderIdQuery(text: string) {
  const id = text.replace(/\s+/g, "");
  return /^\d{15,20}$/.test(id) ? id : null;
}

/**
 * Orders matching an id over the period being viewed; without one the orders page shows this month and,
 * when that is empty, says on which days the matching order is. Account and status filters are dropped:
 * an id is unique, and a narrowed scope would hide the order with no such hint.
 */
export function orderSearchHref(id: string, params: string) {
  const current = new URLSearchParams(params);
  const query = new URLSearchParams();
  for (const key of ["month", "start", "end"]) {
    const value = current.get(key);
    if (value) query.set(key, value);
  }
  query.set("search", id);
  return `/orders?${query.toString()}`;
}
