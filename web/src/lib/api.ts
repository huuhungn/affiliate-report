import { androidRuntime, type AndroidRuntime } from "./android-native.ts";
import { CLOUD_EXPORT_PREFIX } from "./cloud-export.ts";
import type { ColumnAlias, ColumnPlan } from "./engine/parser.ts";
import type { Cashflow } from "./engine/cashflow.ts";
import type { PayoutForecast } from "./engine/payout-forecast.ts";
import type { FilmNext } from "./engine/film-next.ts";
import type { Mover, Movers } from "./engine/movers.ts";
import type { PreviousDay } from "./engine/previous-days.ts";
import type { ProductDetail } from "./engine/product-detail.ts";
import type { LikelyReturn, OpenSample } from "./engine/likely-returns.ts";
import type { VideoEarnings } from "./engine/sample-earnings.ts";
import type { PostingSlot, VideoLife, VideoLifeRow } from "./engine/video-life.ts";
import type { LiveSession, LiveSessions } from "./engine/live-sessions.ts";
import type { ReturnedSample, SampleShop } from "./engine/sample-shops.ts";
import type { CheckedReturn, SampleCheck } from "./engine/sample-check.ts";
import type { SampleTask } from "./samples";

export type OverviewRow = {
  account: string;
  orders: number;
  order_lines: number;
  gmv: number;
  units_sold: number;
  cancelled_gmv: number;
  cancelled_commission?: number;
  actual_gmv: number;
  actual_commission: number;
  final_received?: number;
};

export type TargetRow = {
  account: string;
  month: string;
  daily_target_commission: number;
};

export type MonthlyKpiRow = {
  month: string;
  account: string;
  daily_target: number | null;
  days_in_scope: number;
  monthly_target: number | null;
  actual_commission: number;
  gap: number | null;
  target_achievement: number | null;
  /** The app's addition for the targets page: the achievement its pace colour reads (engine/days-left.ts). */
  pace_achievement?: number | null;
  // "Hiệu suất gộp" — kể cả đơn Không đủ điều kiện. Chỉ để theo dõi sức bán, KHÔNG dùng thay
  // actual_commission/target_achievement khi quyết định đã đạt mục tiêu hay chưa.
  combined_commission: number;
  combined_gap: number | null;
  combined_target_achievement: number | null;
  ineligible_commission: number;
  ineligible_rate: number | null;
  order_lines: number;
};

export type OrderRow = {
  business_key: string;
  account: string;
  order_id: string | null;
  sku_id: string | null;
  product_id: string | null;
  product_name: string | null;
  shop_id: string | null;
  shop_name: string | null;
  content_type: string | null;
  content_id: string | null;
  order_type: string | null;
  commission_type: string | null;
  currency: string | null;
  status: string | null;
  order_date: string | null;
  settlement_date: string | null;
  gmv: number | null;
  actual_gmv: number | null;
  units_sold: number | null;
  units_refunded: number | null;
  estimated_commission: number | null;
  actual_commission: number | null;
  final_received: number | null;
  version: number | null;
  created_at: string | null;
};

export type ImportHistoryRow = {
  id: number;
  filename: string;
  account: string;
  uploaded_by_label: string | null;
  inserted: number;
  updated: number;
  unchanged: number;
  rejected: number;
  created_at: string;
};

export type UndoImportPreview = {
  batch_id: number;
  account: string;
  filename: string;
  created_at: string | null;
  uploaded_by_label: string | null;
  is_latest: boolean;
  newer_batches: number;
  removed_versions: number;
  removed_raw_rows: number;
  removed_lines: number;
  restored_lines: number;
  confirmation: string;
  /** Sent back with the confirmation: SQLite can give an undone batch's id to a newer import. */
  identity: string;
  warning: string | null;
};

export type UndoImportResult = {
  batch_id: number;
  account: string;
  filename: string;
  removed_versions: number;
  removed_raw_rows: number;
  removed_lines: number;
  restored_lines: number;
  backup_path: string | null;
};

export type OrderVersionRow = {
  version: number;
  is_current: boolean;
  account: string;
  order_id: string | null;
  sku_id: string | null;
  status: string | null;
  gmv: number | null;
  units_sold: number | null;
  units_refunded: number | null;
  estimated_commission: number | null;
  final_received: number | null;
  order_date: string | null;
  settlement_date: string | null;
  recorded_at: string | null;
  batch_id: number | null;
  filename: string | null;
  uploaded_by_label: string | null;
};

export type UploadResponse = {
  batch_id?: number | string | null;
  duplicate: boolean;
  inserted: number;
  updated: number;
  unchanged: number;
  rejected: number;
  rejected_rows?: RejectedRow[];
  warnings?: ImportWarning[];
  /** Extra column matches the file was read with: a remembered one, one the user just saved, or one used but not saved. */
  column_matches?: { header: string; field: string; status: "remembered" | "saved" | "unsaved" }[];
};

export type ImportWarning = {
  code: "cross_account_overlap" | string;
  severity: "warning" | string;
  other_account?: string;
  overlap_count?: number;
  incoming_count?: number;
  overlap_ratio?: number;
  message: string;
};

export type RejectedRow = {
  row_number: number;
  reason: string;
};

export type DashboardWidget =
  | "today_pulse"
  | "target_progress"
  | "action_alerts"
  | "trend"
  | "streaks"
  | "account_contribution"
  | "settlement"
  | "data_freshness"
  | "recent_imports";

export type UiPreferences = {
  theme: "system" | "light" | "dark";
  sidebar_collapsed: boolean;
  dashboard_layout: {
    schema: 1;
    order: DashboardWidget[];
    hidden: DashboardWidget[];
  };
  updated_at?: string | null;
};

export type SavedViewRoute = "dashboard" | "analytics" | "orders";

export type SavedReportView = {
  id: number;
  route: SavedViewRoute;
  name: string;
  filters: Record<string, unknown> & { schema: 1 };
  is_default: boolean;
  created_at: string;
  updated_at: string;
};

export type UpdateStatus = {
  current_version: string;
  latest_version: string;
  available: boolean;
  installable: boolean;
  automatic_install_supported: boolean;
  release_name: string | null;
  release_url: string | null;
  published_at: string | null;
  notes: string | null;
  source_repo: string | null;
  feed_url?: string | null;
  installer_name?: string | null;
  installer_size?: number | null;
  bootstrap_protocol?: number | null;
  bootstrap_version?: string | null;
};

export type InstallUpdateResponse = {
  version: string;
  status: string;
  release_url: string;
};

export type UpdateProgressPhase = "idle" | "downloading" | "verifying" | "waiting_for_exit" | "installing" | "restarting" | "installed" | "failed";

export type UpdateProgress = {
  schema: string;
  phase: UpdateProgressPhase;
  current_version: string;
  target_version: string | null;
  bytes_downloaded: number;
  bytes_total: number;
  percent: number | null;
  error: string | null;
  error_action: string | null;
  updated_at: string | null;
};

/** GET /api/v1/meta of the server on this machine; the Android app (no server after 3.2) answers it itself. */
export type ServerMeta = {
  app_version?: string;
  /** Nền tảng đang phục vụ UI. Bỏ trống ở backend cũ và được xem như web/desktop. */
  runtime_platform?: "windows" | "android" | "web";
  capabilities: RuntimeCapabilities;
};

/** The server facts plus the signed-in user's accounts and the fixed import and KPI facts (cloud/api.ts). */
export type MetaResponse = ServerMeta & {
  accounts: string[];
  account_items?: AccountItem[];
  statuses: string[];
  max_upload_mb: number;
  /** "How calculated" text per analytics field (engine/kpi-definitions.ts). */
  kpi_definitions?: Record<string, KpiDefinition>;
};

export type KpiDefinition = {
  label: string;
  definition: string;
  formula: string;
};

export type CapabilityState = {
  available: boolean;
  reason: string | null;
};

export type RuntimeCapabilities = {
  update_check: CapabilityState;
  update_install: CapabilityState;
  android_update?: CapabilityState;
  /** Business data from v2.x is still on this machine and was never moved to the cloud: install v3.1.0 first. */
  legacy_unmigrated?: boolean;
};

export type UserRole = "viewer" | "operator" | "owner";

export type CurrentUser = {
  email: string;
  role: UserRole;
  accounts?: string[];
  auth_method?: string;
  desktop_app?: boolean;
  desktop_control_token?: string | null;
};

export type AccountItem = {
  code: string;
  display_name: string;
  active: boolean;
  display_order: number;
  created_at?: string | null;
  updated_at?: string | null;
};

export type AccountsResponse = ListResponse<AccountItem>;

export type AnalyticsSummary = {
  orders: number;
  order_lines: number;
  gross_gmv: number;
  actual_gmv: number;
  initial_commission: number;
  actual_commission: number;
  final_received: number;
  units_sold: number;
  units_refunded: number;
  effective_commission_rate: number | null;
  refund_rate: number | null;
  ineligible_rate: number | null;
  final_received_variance: number;
  latest_order_date: string | null;
};

// A dated day trend has one row per day (reports._dense_day_trend): null values mean the day was
// not imported, never 0. Rows without `coverage` (week, month, mocks) count as covered.
export type AnalyticsTrendRow = {
  period: string;
  orders: number | null;
  order_lines: number | null;
  gross_gmv: number | null;
  actual_gmv: number | null;
  actual_commission: number | null;
  final_received: number | null;
  coverage?: "covered" | "partial" | "not_imported" | "open";
  missing_accounts?: string[];
  // The scope's daily target and the API's verdict (reports._with_daily_targets): target_met is
  // null on every day it does not judge (partial, not imported, open, no target); target_shortfall
  // is how much a missed day fell short, null otherwise.
  daily_target?: number | null;
  target_met?: boolean | null;
  target_shortfall?: number | null;
  /** The day at the same position of the period before, null past its end; missing when that period was not fully imported. */
  previous?: PreviousDay | null;
};

export type AnalyticsBreakdownRow = {
  orders: number;
  order_lines: number;
  gross_gmv: number;
  initial_commission: number;
  actual_gmv: number;
  actual_commission: number;
  order_share: number;
  gmv_share: number | null;
  commission_share: number | null;
  share: number | null;
  status?: string;
  account?: string;
};

export type AnalyticsDimensionRow = {
  id: string;
  label: string;
  orders: number;
  order_lines: number;
  units_sold: number;
  units_refunded: number;
  gross_gmv: number;
  actual_gmv: number;
  actual_commission: number;
  ineligible_rate: number | null;
  cancelled_orders: number;
  cancellation_rate: number | null;
};

export type AnalyticsResponse = {
  /** The product losing far more of its decided lines than the scope; lost_commission is the export's estimate for them, null when one of them has none. */
  refused_product: { id: string; label: string; pending: number; decided: number; lost: number; refunded: number; lost_commission: number | null; overall_rate: number } | null;
  /** The product whose commission rate dropped lately, as shares of GMV; `orders` counts the orders since the drop. Never from the rate columns of the export. */
  rate_cut: { id: string; label: string; account: string; order_type: string | null; old_rate: number; new_rate: number; since: string; orders: number } | null;
  /** The same for a rate that rose. */
  rate_rise: AnalyticsResponse["rate_cut"];
  filters: {
    accounts: string[];
    start: string | null;
    end: string | null;
    statuses: string[];
    group_by: "day" | "week" | "month";
    top: number;
  };
  summary: AnalyticsSummary;
  // partial: some scope account has days in the range that were never imported (listed in missing).
  /** Accounts with compared days of the viewed range and no file; `empty` = nothing of the range at all, `all` = none of them has. */
  viewed_gap?: { all: boolean; accounts: string[]; empty: string[] };
  previous_period: {
    range: { start: string; end: string };
    summary: AnalyticsSummary;
    partial: boolean;
    missing: { account: string; start: string; end: string }[];
  } | null;
  /** The last days of a longer previous month: in its totals, but beside no row of the trend. */
  previous_rest?: { start: string; end: string } | null;
  target: {
    monthly_target: number | null;
    actual_commission: number;
    remaining: number | null;
    achievement: number | null;
    elapsed_days: number;
    scope_days: number;
    remaining_days: number;
    required_per_remaining_day: number | null;
    projected_month_end: number | null;
    /** The app's additions (engine/days-left.ts): the share a pace rule reads, and today's commission by account. */
    pace_achievement: number | null;
    unfinished_commission: Record<string, number>;
    finished_days: number;
    projected_achievement: number | null;
  } | null;
  trend: AnalyticsTrendRow[];
  // Import coverage behind a dated day trend; null for week/month, missing in older mocks.
  coverage?: {
    estimated: boolean;
    basis: string;
    never_imported: string[];
    accounts: { account: string; spans: { start: string; end: string }[] }[];
  } | null;
  status_breakdown: AnalyticsBreakdownRow[];
  account_breakdown: AnalyticsBreakdownRow[];
  products: AnalyticsDimensionRow[];
  shops: AnalyticsDimensionRow[];
  content: AnalyticsDimensionRow[];
  settlement: {
    median_lag_days: number | null;
    settled_lines: number;
    pending_lines: number;
    pending_aging: Array<{ bucket: string; count: number }>;
  };
  data_quality: DataQuality;
};

export type DataQuality = {
  unknown_status_rows: number;
  non_vnd_rows: number;
  missing_order_date_rows: number;
  /** Bao gồm mọi đơn chưa quyết toán — là thông tin, KHÔNG phải vấn đề. Xem lib/data-quality.ts */
  missing_settlement_date_rows: number;
  settled_missing_settlement_rows: number;
  negative_settlement_lag_rows: number;
  import_batches: number;
  import_inserted: number;
  import_updated: number;
  import_unchanged: number;
  import_rejected: number;
  latest_import_at: string | null;
  /** All-time per account in scope, in scope order; null means never imported, not zero. */
  account_freshness: AccountFreshness[];
  /** The viewed range per scope account that imported a file, in scope order (reports._range_coverage); null without both dates. */
  range_coverage: RangeCoverage[] | null;
};

export type RangeCoverage = {
  account: string;
  /** Days before today the account's imports do not cover, an estimate from their order dates. */
  not_imported: { start: string; end: string }[];
  /** Closed range, fully imported, nothing pending or unknown: a later import should not change it. */
  final: boolean;
};

export type AccountFreshness = {
  account: string;
  last_import_at: string | null;
  /** YYYY-MM-DD of the newest current order line. */
  latest_order_date: string | null;
};

export const NETWORK_ERROR_MESSAGE =
  "Không kết nối được tới ứng dụng. Nếu bạn vừa chọn Thoát ứng dụng thì hãy mở lại Affiliate Report từ Desktop hoặc Start Menu, rồi tải lại trang này.";

export class ApiError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}


type CloudApi = typeof import("./cloud/api");

// CloudError and ReportError carry an HTTP-like status and the Vietnamese text to show.
function cloudFailure(error: unknown) {
  const failure = error as { name?: string; status?: unknown; message?: string };
  if (error instanceof Error && typeof failure.status === "number" && (failure.name === "CloudError" || failure.name === "ReportError")) {
    return new ApiError(failure.message || httpFallbackMessage(failure.status), failure.status);
  }
  return error;
}

/** Runs a read or write on the user's Firestore data, loading the cloud code on first use. */
async function viaCloud<T>(run: (cloud: CloudApi) => Promise<T>): Promise<T> {
  try {
    return await run(await import("./cloud/api"));
  } catch (error) {
    throw cloudFailure(error);
  }
}

/** Where a signed-out user goes to sign in. */
export function loginUrl() {
  return "/login/";
}

export type ListResponse<T> = {
  items: T[];
  count: number;
};

export type PageResponse<T> = ListResponse<T> & {
  total: number;
  limit: number;
  offset: number;
};

// First/last imported order day for the selected accounts and statuses, ignoring the date range.
// The API sends it only when the viewed scope has no rows (`null` otherwise).
export type DataRange = {
  first_order_date: string | null;
  last_order_date: string | null;
};

function browserOrigin() {
  return typeof window === "undefined" ? "" : window.location.origin;
}

export function apiUrl() {
  return (process.env.NEXT_PUBLIC_API_URL || browserOrigin()).replace(/\/$/, "");
}

// FastAPI/Pydantic trả `detail` dạng CHUỖI cho lỗi ứng dụng (HTTPException(detail=str)), nhưng
// dạng MẢNG {msg, loc, ...} khi Pydantic tự chặn request trước khi code app kịp chạy (ví dụ
// pattern không khớp). Trước đây request() chỉ giải mã dạng chuỗi, nên lỗi validate-pattern rơi
// vào httpFallbackMessage() chung chung — thông báo tiếng Việt cụ thể ở backend không bao giờ
// tới được người dùng dù nó tồn tại sẵn. Đây là điểm giải mã duy nhất nên fix áp dụng cho mọi
// form trong app, không riêng gì một chỗ.
function detailMessage(detail: unknown): string | undefined {
  if (typeof detail === "string" && detail) return detail;
  if (!Array.isArray(detail) || !detail.length) return undefined;
  const parts = detail
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const entry = item as { msg?: unknown; loc?: unknown };
      const msg = typeof entry.msg === "string" ? entry.msg : null;
      if (!msg) return null;
      const loc = Array.isArray(entry.loc) ? entry.loc.filter((part) => part !== "body").join(".") : null;
      return loc ? `${loc}: ${msg}` : msg;
    })
    .filter((part): part is string => Boolean(part));
  return parts.length ? `Dữ liệu không hợp lệ (${parts.join("; ")}).` : "Dữ liệu không hợp lệ.";
}

// "API trả về HTTP 500" không nói được người dùng phải làm gì — chỉ dùng khi backend không kèm
// `detail` đọc được (crash thật sự), nên vẫn giữ mã số để tra cứu hỗ trợ kỹ thuật nếu cần.
function httpFallbackMessage(status: number) {
  return `Hệ thống đang gặp sự cố (mã lỗi ${status}). Vui lòng thử lại sau ít phút.`;
}

// The GETs the root layout starts from the HTML after the first paint, while the app scripts download (see
// app/layout.tsx).
export const EARLY_BOOTSTRAP_PATHS = ["/auth/me", "/api/v1/meta"];

type EarlyBootstrapWindow = { __bootstrapRequests?: Record<string, Promise<Response> | undefined>; __bootstrapTaken?: boolean };

// Each early response is taken once, and only when it succeeded: a failed, 401 or 5xx one is dropped and the
// caller fetches as before, so the early start never changes what the app ends up showing.
async function earlyResponse(path: string, init?: RequestInit) {
  if (init || typeof window === "undefined") return undefined;
  const early = window as EarlyBootstrapWindow;
  if (!early.__bootstrapTaken) {
    // Once the app asks, the layout script starts nothing more (its first paint may come after hydration), and
    // whatever the bootstrap's calls (all made in this same task) did not take is dropped right after, so no later
    // caller (the error page's retry, a page that never bootstraps) gets a response from the page load.
    early.__bootstrapTaken = true;
    queueMicrotask(() => {
      early.__bootstrapRequests = undefined;
    });
  }
  const started = early.__bootstrapRequests;
  const pending = started?.[path];
  if (!started || !pending) return undefined;
  delete started[path];
  const response = await pending.catch(() => undefined);
  return response?.ok ? response : undefined;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("Accept", "application/json");
  if (init?.body) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = (await earlyResponse(path, init)) ?? (await fetch(`${apiUrl()}${path}`, { ...init, credentials: "include", headers }));
  } catch {
    // fetch chỉ ném khi không nối được tới server. Với app desktop này, lý do thường gặp nhất là
    // người dùng đã Thoát ứng dụng từ tray mà tab trình duyệt vẫn còn mở. "Failed to fetch" của
    // trình duyệt không nói được điều đó, nên thay bằng câu chỉ đúng việc cần làm.
    throw new ApiError(NETWORK_ERROR_MESSAGE, 0);
  }
  if (!response.ok) {
    let message = httpFallbackMessage(response.status);
    try {
      const payload = (await response.json()) as { detail?: unknown };
      message = detailMessage(payload.detail) ?? message;
    } catch {
      // Keep HTTP fallback.
    }
    throw new ApiError(message, response.status);
  }
  return response.json() as Promise<T>;
}

export function queryString(params: Record<string, string | string[] | number | undefined | null>) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (Array.isArray(value)) value.filter(Boolean).forEach((item) => query.append(key, item));
    else if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
  });
  const text = query.toString();
  return text ? `?${text}` : "";
}

/** Orders page link for one trend period ("YYYY-MM-DD" day or week start, "YYYY-MM" month), clipped to the viewed range. */
export function periodOrdersHref(
  period: string,
  groupBy: "day" | "week" | "month",
  filters: { accounts?: string[]; statuses?: string[] } = {},
  bounds: { start?: string | null; end?: string | null } = {},
) {
  const isoDay = (date: Date) => date.toISOString().slice(0, 10);
  let start = period;
  let end = period;
  if (groupBy === "month") {
    const [year, month] = period.split("-").map(Number);
    start = `${period}-01`;
    end = isoDay(new Date(Date.UTC(year, month, 0)));
  } else if (groupBy === "week") {
    end = isoDay(new Date(Date.parse(`${period}T00:00:00Z`) + 6 * 86_400_000));
  }
  // A week or month can run past the viewed range; open only its days inside it.
  if (bounds.start && start < bounds.start) start = bounds.start;
  if (bounds.end && end > bounds.end) end = bounds.end;
  return `/orders${queryString({ month: start.slice(0, 7), start, end, account: filters.accounts, status: filters.statuses })}`;
}

/** Orders page link for one ranked row: keeps the date, account and status scope, then narrows it to that row. */
export function rowOrdersHref(
  scope: { month: string; start: string; end: string; accounts: string[]; statuses: string[] },
  row: { account?: string; status?: string; product_id?: string; shop_id?: string },
) {
  return `/orders${queryString({
    month: scope.month,
    start: scope.start,
    end: scope.end,
    account: row.account ? [row.account] : scope.accounts,
    status: row.status ? [row.status] : scope.statuses,
    product_id: row.product_id,
    shop_id: row.shop_id,
  })}`;
}

export type ReportFilters = {
  accounts?: string[];
  statuses?: string[];
  start?: string;
  end?: string;
  month?: string;
};

/** Exact product and shop ids for the orders list and its export. */
export type OrderIdFilters = { productIds?: string[]; shopIds?: string[] };

function reportQuery(filters: ReportFilters & OrderIdFilters & { search?: string; limit?: number; offset?: number; sort?: string; direction?: string } = {}) {
  return queryString({
    account: filters.accounts,
    status: filters.statuses,
    start: filters.start,
    end: filters.end,
    month: filters.month,
    search: filters.search,
    product_id: filters.productIds,
    shop_id: filters.shopIds,
    limit: filters.limit,
    offset: filters.offset,
    sort: filters.sort,
    direction: filters.direction,
  });
}

export async function loadCurrentUser() {
  // The signed-in cloud user decides who you are; the desktop server on this machine only adds the exit button's token.
  // The Android app has no server to ask.
  const local = androidRuntime() ? Promise.resolve(null) : request<CurrentUser>("/auth/me").catch(() => null);
  const [user, localUser] = await Promise.all([viaCloud((cloud) => cloud.loadCurrentUser()), local]);
  return { ...user, desktop_app: localUser?.desktop_app, desktop_control_token: localUser?.desktop_control_token ?? null } satisfies CurrentUser;
}

export async function logout(force = false): Promise<Record<string, unknown>> {
  return viaCloud((cloud) => cloud.logout(force));
}

export async function exitApplication(controlToken: string) {
  return request<{ status: string }>("/api/v1/admin/shutdown", {
    method: "POST",
    headers: { "X-Desktop-Control-Token": controlToken },
  });
}

const NO_SERVER = { available: false, reason: "Không kết nối được tới ứng dụng trên máy này." };

// What the server on this machine would say if it cannot be reached: the cloud only needs it for the platform facts.
const OFFLINE_META: ServerMeta = {
  capabilities: { update_check: NO_SERVER, update_install: NO_SERVER },
};

const WINDOWS_ONLY = { available: false, reason: "Trình cập nhật Windows chỉ khả dụng trong ứng dụng Windows đã cài đặt." };

/** The meta the Android server used to serve (affiliate_report/api.py), from the app's own facts. */
export function androidServerMeta(android: AndroidRuntime): ServerMeta {
  return {
    app_version: android.version,
    runtime_platform: "android",
    capabilities: {
      update_check: WINDOWS_ONLY,
      update_install: WINDOWS_ONLY,
      android_update: { available: true, reason: null },
      legacy_unmigrated: android.legacyUnmigrated,
    },
  };
}

/** The server on this machine: version, platform and update facts, and whether old local data still waits to move. */
export async function loadServerMeta() {
  const android = androidRuntime();
  return android ? androidServerMeta(android) : request<ServerMeta>("/api/v1/meta");
}

export async function loadMeta() {
  const [local, cloud] = await Promise.all([loadServerMeta().catch(() => OFFLINE_META), viaCloud((c) => c.loadMeta())]);
  return { ...local, ...cloud } satisfies MetaResponse;
}

export async function loadUiPreferences() {
  return viaCloud((cloud) => cloud.loadUiPreferences());
}

export async function saveUiPreferences(changes: Partial<Pick<UiPreferences, "theme" | "sidebar_collapsed" | "dashboard_layout">>) {
  return viaCloud((cloud) => cloud.saveUiPreferences(changes));
}

export async function loadSavedViews(route: SavedViewRoute) {
  return viaCloud((cloud) => cloud.loadSavedViews(route));
}

export async function createSavedView(changes: { route: SavedViewRoute; name: string; filters: Record<string, unknown>; is_default?: boolean }) {
  return viaCloud((cloud) => cloud.createSavedView(changes));
}

export async function updateSavedView(viewId: number, changes: { name?: string; filters?: Record<string, unknown>; is_default?: boolean }) {
  return viaCloud((cloud) => cloud.updateSavedView(viewId, changes));
}

export async function deleteSavedView(viewId: number) {
  return viaCloud((cloud) => cloud.deleteSavedView(viewId));
}

export async function loadAccounts() {
  return viaCloud((cloud) => cloud.loadAccounts());
}

export async function createAccount(changes: { code: string; display_name: string; display_order?: number | null }) {
  return viaCloud((cloud) => cloud.createAccount(changes));
}

export async function updateAccount(code: string, changes: { display_name?: string; display_order?: number | null; active?: boolean }) {
  return viaCloud((cloud) => cloud.updateAccount(code, changes));
}

export async function loadDashboard(filters: ReportFilters) {
  return viaCloud((cloud) => cloud.loadDashboard(filters));
}

/** Months (YYYY-MM) with at least one order for the accounts, oldest first. */
export async function loadOrderMonths(accounts: string[]) {
  return viaCloud((cloud) => cloud.loadOrderMonths(accounts));
}

export async function loadAnalytics(filters: ReportFilters) {
  return viaCloud((cloud) => cloud.loadAnalytics(filters));
}

/** reports.order_hours: 168 cells, Monday (weekday 0) first, hours 0-23 by the export's own clock. */
export type OrderHoursCell = { weekday: number; hour: number; orders: number; actual_commission: number };
export type OrderHoursResponse = {
  cells: OrderHoursCell[];
  no_time: { orders: number; actual_commission: number };
  orders: number;
  actual_commission: number;
};

export type { Cashflow, FilmNext, SampleCheck, LikelyReturn, LiveSession, LiveSessions, Mover, Movers, PayoutForecast, PostingSlot, ProductDetail, SampleShop, VideoEarnings, VideoLife, VideoLifeRow };

/** Resolves once the cloud history is folded: a report asked for after this does not pay for that. */
export async function whenHistoryLoaded() {
  return viaCloud((cloud) => cloud.whenHistoryLoaded());
}

/** For the Android home screen widget. */
export async function loadWidgetCommission(today: string) {
  return viaCloud((cloud) => cloud.loadWidgetCommission(today));
}

export async function loadVideoWorth(accounts: string[], days: number) {
  return viaCloud((cloud) => cloud.loadVideoWorth(accounts, days));
}

export async function loadFilmNext(accounts: string[]) {
  return viaCloud((cloud) => cloud.loadFilmNext(accounts));
}

export async function loadPayoutForecast(accounts: string[]) {
  return viaCloud((cloud) => cloud.loadPayoutForecast(accounts));
}

export async function loadCashflow(accounts: string[]) {
  return viaCloud((cloud) => cloud.loadCashflow(accounts));
}

export async function loadSampleEarnings(videos: string[]) {
  return viaCloud((cloud) => cloud.loadSampleEarnings(videos));
}

export async function loadSampleShops(returned: ReturnedSample[], sampleNames: string[], accounts: string[]) {
  return viaCloud((cloud) => cloud.loadSampleShops(returned, sampleNames, accounts));
}

export async function loadSampleCheck(names: string[], returned: CheckedReturn[], today: string) {
  return viaCloud((cloud) => cloud.loadSampleCheck(names, returned, today));
}

export async function loadProductEarnings(samples: { id: number; account: string; product_name: string }[]) {
  return viaCloud((cloud) => cloud.loadProductEarnings(samples));
}

export async function loadLikelyReturns(samples: OpenSample[], used: string[]) {
  return viaCloud((cloud) => cloud.loadLikelyReturns(samples, used));
}

export async function loadMovers(filters: ReportFilters, previous: { start: string; end: string }) {
  return viaCloud((cloud) => cloud.loadMovers(filters, previous));
}

export async function loadProductDetail(filters: ReportFilters, productId: string, previous: { start: string; end: string } | null) {
  return viaCloud((cloud) => cloud.loadProductDetail(filters, productId, previous));
}

export async function loadVideoLife(filters: ReportFilters) {
  return viaCloud((cloud) => cloud.loadVideoLife(filters));
}

export async function loadLiveSessions(filters: ReportFilters) {
  return viaCloud((cloud) => cloud.loadLiveSessions(filters));
}

export async function loadOrderHours(filters: ReportFilters) {
  return viaCloud((cloud) => cloud.loadOrderHours(filters));
}

// Sums over every line of the filter, not one page. The API applies the KPI rule; the page only formats them.
export type OrderTotals = {
  actual_commission: number;
  actual_gmv: number;
  units_sold: number;
  ineligible_lines: number;
};

export async function loadOrders(filters: ReportFilters & OrderIdFilters & { search?: string; limit?: number; offset?: number; sort?: string; direction?: "asc" | "desc" }) {
  return viaCloud((cloud) => cloud.loadOrders(filters));
}

// Distinct order ids of the filter, newest first; `ids` stops at `limit` while `total` counts them all.
export async function loadOrderIds(filters: ReportFilters & OrderIdFilters & { search?: string }) {
  return viaCloud((cloud) => cloud.loadOrderIds(filters));
}

// The Excel files are built in the browser: the link carries a marker that components/cloud-exports.tsx answers.
export function ordersExportUrl(filters: ReportFilters & OrderIdFilters & { search?: string }) {
  return `${CLOUD_EXPORT_PREFIX}orders${reportQuery(filters)}`;
}

export function dailyReportExportUrl(filters: ReportFilters) {
  const query = queryString({
    account: filters.accounts,
    status: filters.statuses,
    start: filters.start,
    end: filters.end,
  });
  return `${CLOUD_EXPORT_PREFIX}daily${query}`;
}

/** One year of settled money per month and account. */
export function incomeExportUrl(accounts: string[], year: string) {
  return `${CLOUD_EXPORT_PREFIX}income${queryString({ account: accounts, year })}`;
}

export function visibleRejectedRows(rows: RejectedRow[] = []) {
  return rows.slice(0, 10);
}

export async function loadMonthlyKpi(filters: ReportFilters) {
  return viaCloud((cloud) => cloud.loadMonthlyKpi(filters));
}

export async function loadTargets(month: string, accounts?: string[]) {
  return viaCloud((cloud) => cloud.loadTargets(month, accounts));
}

export async function saveTarget(account: string, month: string, targetCommission: number) {
  return viaCloud((cloud) => cloud.saveTarget(account, month, targetCommission));
}

export async function deleteTarget(account: string, month: string) {
  return viaCloud((cloud) => cloud.deleteTarget(account, month));
}

export type CopyTargetsResponse = {
  month: string;
  from_month: string;
  copied: Array<{ account: string; daily_target_commission: number }>;
  kept: string[];
};

export async function copyPreviousTargets(month: string) {
  return viaCloud((cloud) => cloud.copyPreviousTargets(month));
}

export async function sampleKeys() {
  return viaCloud((cloud) => cloud.sampleKeys());
}

export async function loadSamples() {
  return viaCloud((cloud) => cloud.loadSamples());
}

/** `live`: meant to be returned on LIVE. */
export async function createSamples(input: { account: string; product_names: string[]; deadline_at: string; note?: string; live?: boolean }) {
  return viaCloud((cloud) => cloud.createSamples(input));
}

/** "" clears video_url or note; leaving a key out keeps it. */
export async function updateSample(id: number, changes: Partial<Pick<SampleTask, "account" | "product_name" | "deadline_at" | "status" | "extended">> & { posted_at?: string; video_url?: string; note?: string }) {
  return viaCloud((cloud) => cloud.updateSample(id, changes));
}

/** Puts a deleted sample back; it gets a new id. */
export async function restoreSample(task: SampleTask) {
  return viaCloud((cloud) => cloud.restoreSample(task));
}

export async function deleteSample(id: number) {
  return viaCloud((cloud) => cloud.deleteSample(id));
}

export async function loadImportHistory(limit = 10, accounts?: string[]) {
  return viaCloud((cloud) => cloud.loadImportHistory(limit, accounts));
}

export async function previewUndoImport(batchId: number) {
  return viaCloud((cloud) => cloud.previewUndoImport(batchId));
}

export type ImportChangeMoney = {
  actual_commission: number;
  actual_gmv: number;
  gross_gmv: number;
  initial_commission: number;
  final_received: number;
};

/** What one import changed, relative to the versions still on record (computed by the API). */
export type ImportChanges = {
  batch_id: number;
  account: string;
  filename: string;
  created_at: string | null;
  inserted: ImportChangeMoney & { lines: number };
  updated: { lines: number; delta: ImportChangeMoney };
  status_transitions: Array<{ from: string; to: string; lines: number }>;
  unchanged_lines: number;
  still_current_lines: number;
  superseded_lines: number;
  lines_with_undone_predecessor: number;
};

export async function loadImportChanges(batchId: number) {
  return viaCloud((cloud) => cloud.loadImportChanges(batchId));
}

/** What the new files of one upload changed together. */
export async function loadImportReceipt(batchIds: number[]) {
  return viaCloud((cloud) => cloud.loadImportReceipt(batchIds));
}

export async function undoImport(batchId: number, confirmation: string, identity: string) {
  return viaCloud((cloud) => cloud.undoImport(batchId, confirmation, identity));
}

export async function loadOrderVersions(businessKey: string) {
  return viaCloud((cloud) => cloud.loadOrderVersions(businessKey));
}

export async function checkUpdate() {
  return request<UpdateStatus>("/api/v1/admin/update");
}

export async function installUpdate(confirmation: string) {
  return request<InstallUpdateResponse>("/api/v1/admin/update/install", {
    method: "POST",
    body: JSON.stringify({ confirmation }),
  });
}

export async function loadUpdateProgress(signal?: AbortSignal) {
  return request<UpdateProgress>("/api/v1/admin/update/progress", { signal });
}

export type { DayNote } from "./cloud/day-notes.ts";

export async function loadDayNotes() {
  return viaCloud((cloud) => cloud.loadDayNotes());
}

export async function saveDayNote(day: string, text: string) {
  return viaCloud((cloud) => cloud.saveDayNote(day, text));
}

export async function deleteDayNote(day: string) {
  return viaCloud((cloud) => cloud.deleteDayNote(day));
}

export async function loadLiveReminders() {
  return viaCloud((cloud) => cloud.loadLiveReminders());
}

export async function saveLiveReminder(account: string, hour: number | null) {
  return viaCloud((cloud) => cloud.saveLiveReminder(account, hour));
}

export async function addLiveReminders(own: readonly { account: string; hour: number }[]) {
  return viaCloud((cloud) => cloud.addLiveReminders(own));
}

export type { DreamFund } from "./cloud/dream-fund.ts";

export async function loadDreamFund() {
  return viaCloud((cloud) => cloud.loadDreamFund());
}

export async function saveDreamFund(fund: import("./cloud/dream-fund.ts").DreamFund) {
  return viaCloud((cloud) => cloud.saveDreamFund(fund));
}

export async function deleteDreamFund() {
  return viaCloud((cloud) => cloud.deleteDreamFund());
}

export async function loadReportModel() {
  return viaCloud((cloud) => cloud.loadReportModel());
}

export type { ColumnAlias, ColumnPlan } from "./engine/parser.ts";

export async function forgetColumnAlias(header: string) {
  return viaCloud((cloud) => cloud.forgetColumnAlias(header));
}

export async function oldestExportFirst(files: File[]) {
  return viaCloud((cloud) => cloud.oldestExportFirst(files));
}

export async function uploadExport(account: string, file: File, chooseColumns?: (plan: ColumnPlan) => Promise<ColumnAlias[] | null>) {
  return viaCloud((cloud) => cloud.uploadExport(account, file, chooseColumns));
}
