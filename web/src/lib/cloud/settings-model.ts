// `meta/settings` on plain data: accounts, targets, UI preferences and saved views with the validation of
// accounts.py and api.py. No SDK, so it runs under `node --test`.
import type { AccountItem, SavedReportView, SavedViewRoute, TargetRow, UiPreferences } from "../api.ts";
import { CloudError } from "./sample-model.ts";

export const STATUSES = ["settled", "ineligible", "pending", "unknown"];
export const ACCOUNT_CODE_RE = /^[A-Z0-9_.-]{1,64}$/;
export const MAX_VIEWS = 200;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DASHBOARD_WIDGETS = ["today_pulse", "target_progress", "action_alerts", "trend", "streaks", "account_contribution", "settlement", "data_freshness", "recent_imports"];
// Widgets added after schema 1 shipped: a layout stored before them lacks them and gets them back, right after "trend".
const ADDED_WIDGETS = ["streaks"];

export interface StoredAccount {
  displayName: string;
  displayOrder: number;
  active: boolean;
  createdAt?: number;
}

export interface StoredView {
  route: SavedViewRoute;
  name: string;
  filters: Record<string, unknown>;
  isDefault: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SettingsDoc {
  schema?: number;
  accounts?: Record<string, StoredAccount>;
  targets?: Record<string, Record<string, { value: number; at?: number }>>;
  prefs?: Record<string, unknown>;
  views?: Record<string, StoredView>;
}

export const EMPTY_SETTINGS = { schema: 1, accounts: {}, targets: {}, prefs: {}, views: {} };

const iso = (ms: number | undefined) => (ms === undefined ? null : `${new Date(ms).toISOString().slice(0, 19)}Z`);

// ---- accounts ------------------------------------------------------------------------------------

export function normalizeCode(code: string): string {
  const value = (code ?? "").trim().toUpperCase();
  if (value === "ALL") throw new CloudError("ALL là mã tổng hợp nội bộ, không được dùng làm affiliate account.");
  if (!ACCOUNT_CODE_RE.test(value)) throw new CloudError("Account code phải dài 1-64 ký tự và chỉ gồm A-Z, 0-9, _, - hoặc dấu chấm.");
  return value;
}

export function cleanDisplayName(value: string | null | undefined, code: string): string {
  const text = (value ?? code).trim() || (value == null ? code : "");
  if (!text) throw new CloudError("display_name không được để trống.");
  if ([...text].length > 128) throw new CloudError("display_name không được dài quá 128 ký tự.");
  return text;
}

export const nextOrder = (accounts: Record<string, StoredAccount>) => Math.max(0, ...Object.values(accounts).map((a) => a.displayOrder)) + 10;

export function accountItem(code: string, account: StoredAccount): AccountItem {
  return { code, display_name: account.displayName, active: account.active, display_order: account.displayOrder, created_at: iso(account.createdAt), updated_at: iso(account.createdAt) };
}

/** Every account, in display order (the order of `list_accounts`). */
export const accountItems = (accounts: Record<string, StoredAccount> = {}): AccountItem[] =>
  Object.entries(accounts)
    .sort(([a, x], [b, y]) => x.displayOrder - y.displayOrder || (a < b ? -1 : a > b ? 1 : 0))
    .map(([code, account]) => accountItem(code, account));

// ---- targets -------------------------------------------------------------------------------------

export function checkMonth(month: string): string {
  if (!MONTH_RE.test(month)) throw new CloudError("Tháng phải có dạng YYYY-MM.");
  return month;
}

export function checkTarget(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > 1_000_000_000_000) throw new CloudError("daily_target_commission phải là số nguyên từ 0 đến 1.000.000.000.000.");
  return value;
}

export function previousMonth(month: string): string {
  const [year, number] = month.split("-").map(Number);
  return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, "0")}`;
}

/** GET /api/v1/targets: rows ordered by month, then account. */
export function targetRows(settings: SettingsDoc, month?: string, accounts?: readonly string[]): TargetRow[] {
  const wanted = accounts?.length ? new Set(accounts.map((code) => code.trim().toUpperCase())) : null;
  const rows: TargetRow[] = [];
  for (const [account, months] of Object.entries(settings.targets ?? {})) {
    if (wanted && !wanted.has(account)) continue; // "ALL" is the scope-wide target and is listed like an account
    for (const [m, target] of Object.entries(months)) if (!month || m === month) rows.push({ account, month: m, daily_target_commission: Math.trunc(target.value) });
  }
  return rows.sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : a.account < b.account ? -1 : a.account > b.account ? 1 : 0));
}

// ---- preferences ---------------------------------------------------------------------------------

const DEFAULT_LAYOUT = { schema: 1 as const, order: DASHBOARD_WIDGETS, hidden: [] as string[] };

export function validateLayout(value: unknown): UiPreferences["dashboard_layout"] {
  const layout = value as { schema?: unknown; order?: unknown; hidden?: unknown } | null;
  if (!layout || typeof layout !== "object" || Object.keys(layout).sort().join() !== "hidden,order,schema" || layout.schema !== 1) {
    throw new CloudError("dashboard_layout không đúng schema 1.");
  }
  const { hidden } = layout;
  if (!Array.isArray(layout.order) || !Array.isArray(hidden)) throw new CloudError("dashboard_layout order/hidden phải là danh sách.");
  const order: string[] = [...layout.order];
  for (const id of ADDED_WIDGETS) if (!order.includes(id)) order.splice(order.indexOf("trend") + 1, 0, id);
  if (new Set(order).size !== order.length || order.length !== DASHBOARD_WIDGETS.length || !order.every((id) => DASHBOARD_WIDGETS.includes(id))) {
    throw new CloudError("dashboard_layout phải chứa đúng danh sách widget hỗ trợ.");
  }
  if (new Set(hidden).size !== hidden.length || !hidden.every((id) => DASHBOARD_WIDGETS.includes(id))) throw new CloudError("dashboard_layout hidden chứa widget không hợp lệ.");
  return { schema: 1, order: [...order], hidden: [...hidden] } as UiPreferences["dashboard_layout"];
}

/** Keep the eight-widget wire layout readable by older clients; store the new widget separately. */
export function storedLayout(value: unknown) {
  const layout = validateLayout(value);
  return {
    dashboard_layout: { schema: 1, order: layout.order.filter((id) => id !== "streaks"), hidden: layout.hidden.filter((id) => id !== "streaks") },
    streak_widget: { index: layout.order.indexOf("streaks"), hidden: layout.hidden.includes("streaks") },
  };
}

/** GET /api/v1/ui/preferences: a stored value that fails validation falls back to the default, as the API does. */
export function preferences(settings: SettingsDoc): UiPreferences {
  const prefs = settings.prefs ?? {};
  const theme = prefs.theme === "light" || prefs.theme === "dark" || prefs.theme === "system" ? prefs.theme : "system";
  let layout: UiPreferences["dashboard_layout"];
  try {
    layout = validateLayout(prefs.dashboard_layout ?? DEFAULT_LAYOUT);
  } catch {
    layout = validateLayout(DEFAULT_LAYOUT);
  }
  const streak = prefs.streak_widget as { index?: unknown; hidden?: unknown } | undefined;
  if (streak && Number.isInteger(streak.index) && Number(streak.index) >= 0 && Number(streak.index) < DASHBOARD_WIDGETS.length && typeof streak.hidden === "boolean") {
    layout.order = layout.order.filter((id) => id !== "streaks");
    layout.order.splice(Number(streak.index), 0, "streaks");
    layout.hidden = layout.hidden.filter((id) => id !== "streaks");
    if (streak.hidden) layout.hidden.push("streaks");
  }
  return {
    theme,
    sidebar_collapsed: typeof prefs.sidebar_collapsed === "boolean" ? prefs.sidebar_collapsed : false,
    dashboard_layout: layout,
    updated_at: typeof prefs.updated_at === "string" ? prefs.updated_at : null,
  };
}

// ---- saved views ---------------------------------------------------------------------------------

const COMMON = ["schema", "account", "status", "start", "end", "month"];
const VIEW_FILTERS: Record<SavedViewRoute, string[]> = {
  dashboard: COMMON,
  analytics: [...COMMON, "group_by", "top"],
  orders: [...COMMON, "search", "sort", "direction", "size", "product_id", "shop_id"],
};
const ORDER_SORT_FIELDS = ["account", "order_id", "sku_id", "product_name", "status", "order_date", "units_sold", "gmv", "estimated_commission"];
const list = (value: unknown) => (Array.isArray(value) ? value : [value]);
const validDate = (value: unknown, pattern: RegExp) => typeof value === "string" && pattern.test(value) && !Number.isNaN(Date.parse(value.length === 7 ? `${value}-01` : value));
const validIds = (value: unknown) => {
  const items = list(value);
  return items.length >= 1 && items.length <= 20 && items.every((item) => typeof item === "string" && item.trim() && item.length <= 128 && !item.includes("\0"));
};
const VALIDATORS: Record<string, (value: unknown) => boolean> = {
  schema: (v) => v === 1,
  account: (v) => list(v).length >= 1 && list(v).length <= 100 && list(v).every((item) => typeof item === "string" && item !== "ALL" && ACCOUNT_CODE_RE.test(item)),
  status: (v) => list(v).length >= 1 && new Set(list(v)).size === list(v).length && list(v).every((item) => STATUSES.includes(item as string)),
  start: (v) => validDate(v, /^\d{4}-\d{2}-\d{2}$/),
  end: (v) => validDate(v, /^\d{4}-\d{2}-\d{2}$/),
  month: (v) => validDate(v, /^\d{4}-\d{2}$/),
  search: (v) => typeof v === "string" && v.length <= 256,
  sort: (v) => typeof v === "string" && ORDER_SORT_FIELDS.includes(v),
  direction: (v) => v === "asc" || v === "desc",
  size: (v) => v === 50 || v === 100 || v === 200,
  group_by: (v) => v === "day" || v === "week" || v === "month",
  top: (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 100,
  product_id: validIds,
  shop_id: validIds,
};

/** `_sanitize_view_filters`: strict refuses unknown or invalid filters, otherwise they are dropped. */
export function sanitizeViewFilters(route: SavedViewRoute, values: Record<string, unknown>, strict: boolean): SavedReportView["filters"] {
  const allowed = VIEW_FILTERS[route];
  const unknown = Object.keys(values).filter((key) => !allowed.includes(key));
  if (strict && unknown.length) throw new CloudError(`Bộ lọc không hỗ trợ: ${unknown.sort().join(", ")}`);
  const output: Record<string, unknown> = { schema: 1 };
  for (const [key, value] of Object.entries(values)) {
    if (!allowed.includes(key)) continue;
    if (!VALIDATORS[key](value)) {
      if (strict) throw new CloudError(`Giá trị bộ lọc '${key}' không hợp lệ.`);
      continue;
    }
    if (key !== "schema") output[key] = value;
  }
  return output as SavedReportView["filters"];
}

export function viewItem(id: string, view: StoredView): SavedReportView {
  return {
    id: Number(id),
    route: view.route,
    name: view.name,
    filters: sanitizeViewFilters(view.route, view.filters ?? {}, false),
    is_default: Boolean(view.isDefault),
    created_at: iso(view.createdAt) ?? "",
    updated_at: iso(view.updatedAt) ?? "",
  };
}

/** The views of one route, the default first and then by name (the API's order). */
export function routeViews(settings: SettingsDoc, route: SavedViewRoute): SavedReportView[] {
  return Object.entries(settings.views ?? {})
    .filter(([, view]) => view.route === route)
    .map(([id, view]) => viewItem(id, view))
    .sort((a, b) => Number(b.is_default) - Number(a.is_default) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
