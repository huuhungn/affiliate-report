import { CLOUD_EXPORT_PREFIX } from "./cloud-export.ts";
import { CLOUD_ONLY_MESSAGE, isCloud } from "./data-source.ts";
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

export type ResetDataResponse = {
  backup_path: string;
  deleted_counts: Record<string, number>;
  targets_preserved: boolean;
};

export type BackupItem = {
  id: string;
  filename: string;
  created_at: string;
  size_bytes: number;
  valid: boolean;
  counts: {
    business: Record<string, number>;
    ui?: Record<string, number>;
    auth: Record<string, number>;
  };
  error?: string | null;
};

export type RestoreBackupResponse = {
  restored_counts: Record<string, number>;
  safety_backup_path: string;
};

export type DashboardWidget =
  | "today_pulse"
  | "target_progress"
  | "action_alerts"
  | "trend"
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

export type MetaResponse = {
  accounts: string[];
  account_items?: AccountItem[];
  statuses: string[];
  max_upload_mb: number;
  app_version?: string;
  /** Nền tảng đang phục vụ UI. Bỏ trống ở backend cũ và được xem như web/desktop. */
  runtime_platform?: "windows" | "android" | "web";
  capabilities: RuntimeCapabilities;
  android_update?: AndroidUpdateSummary | null;
  identity_policy: IdentityPolicy;
  /** "How calculated" text per analytics field (affiliate_report/kpi_definitions.py). Absent on older backends. */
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
  database_backend: string;
  auth_mode: "local" | "oidc";
  data_admin: CapabilityState;
  update_check: CapabilityState;
  update_install: CapabilityState;
  sync?: CapabilityState;
  android_update?: CapabilityState;
  /** SQLite data on this machine that the cloud migration can read; absent on older backends. */
  legacy_export?: boolean;
  /** The migration finished and this machine's SQLite refuses writes. */
  legacy_frozen?: boolean;
};

export type AndroidUpdateSummary = {
  current_version: string;
  latest_version?: string | null;
  available?: boolean;
  installable?: boolean;
  release_url?: string | null;
  published_at?: string | null;
  name?: string | null;
  size?: number | null;
  min_sdk?: number | null;
  abis?: string[];
  message?: string | null;
  error?: string | null;
};

export type AndroidUpdatePrepareResponse = {
  download_url: string;
  filename: string;
  version: string;
  size: number;
  sha256: string;
};

export type SyncExportPrepareResponse = {
  download_url: string;
  filename: string;
  size: number;
  expires_at: string;
};

export type SyncDevice = {
  id: string;
  name: string;
  platform: string;
};

export type SyncStatus = {
  schema?: number;
  device: SyncDevice;
  max_package_bytes: number;
  history_count: number;
  last_exported_at?: string | null;
  last_imported_at?: string | null;
};

export type SyncCounts = Record<string, number>;

export type SyncConflictResolution = "local" | "incoming";

export type SyncConflict = {
  id: string;
  entity: "account" | "target" | string;
  label: string;
  local_value: unknown;
  incoming_value: unknown;
  default_resolution?: SyncConflictResolution;
};

export type SyncPreview = {
  preview_id: string;
  expires_at: string;
  package_id: string;
  source_device: SyncDevice;
  exported_at: string;
  counts: SyncCounts;
  conflicts: SyncConflict[];
  already_imported?: boolean;
  warnings?: string[];
};

export type SyncImportResponse = {
  history_id?: number | string;
  package_id: string;
  backup_path: string;
  counts: SyncCounts;
  imported_at?: string | null;
  already_imported?: boolean;
};

export type SyncHistoryItem = {
  id: number | string;
  package_id: string;
  direction: "export" | "import";
  source_device?: SyncDevice | null;
  source_device_id?: string | null;
  created_at: string;
  counts: SyncCounts;
  status?: string | null;
};

export type IdentityPolicy = {
  mode: "local" | "oidc";
  oidc_allowlist_enforced: boolean;
  enforcement: "local_owner" | "login_and_active_sessions";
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

export type AdminUser = {
  id: number;
  email: string;
  display_name?: string | null;
  role: UserRole;
  active: boolean;
  accounts: string[];
};

export type UserPatch = Partial<Pick<AdminUser, "role" | "active" | "accounts">>;

export type AccountItem = {
  code: string;
  display_name: string;
  active: boolean;
  display_order: number;
  created_at?: string | null;
  updated_at?: string | null;
};

export type AccountsResponse = ListResponse<AccountItem> & {
  hard_delete_supported: boolean;
};

export type AccountDeletePreview = {
  code: string;
  exists: boolean;
  dependency_counts: Record<string, number>;
  can_hard_delete: boolean;
  postgres_action: string;
  action: "hard_delete" | "archive";
};

export type AccountDeleteResponse = {
  code: string;
  archived: boolean;
  hard_deleted: boolean;
  backup_path?: string;
  account?: AccountItem;
  dependency_counts: Record<string, number>;
};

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
  previous_period: {
    range: { start: string; end: string };
    summary: AnalyticsSummary;
    partial: boolean;
    missing: { account: string; start: string; end: string }[];
  } | null;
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

// CloudError and ReportError carry the status and the Vietnamese text the legacy API sent in `detail`.
function cloudFailure(error: unknown) {
  const failure = error as { name?: string; status?: unknown; message?: string };
  if (error instanceof Error && typeof failure.status === "number" && (failure.name === "CloudError" || failure.name === "ReportError")) {
    return new ApiError(failure.message || httpFallbackMessage(failure.status), failure.status);
  }
  return error;
}

/** Runs a read or write on the user's Firestore data (data-source.ts), loading the cloud code only when cloud mode is on. */
async function viaCloud<T>(run: (cloud: CloudApi) => Promise<T>): Promise<T> {
  try {
    return await run(await import("./cloud/api"));
  } catch (error) {
    throw cloudFailure(error);
  }
}

const refuseInCloud = () => Promise.reject(new ApiError(CLOUD_ONLY_MESSAGE, 409));

/** Where a signed-out user goes to sign in. */
export function loginUrl() {
  return isCloud() ? "/login/" : `${apiUrl()}/auth/login`;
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

function csrfToken() {
  if (typeof document === "undefined") return undefined;
  const names = new Set(["csrf_token", "csrftoken", "XSRF-TOKEN"]);
  for (const part of document.cookie.split(";")) {
    const [name, value] = part.trim().split("=", 2);
    if (names.has(name)) return value;
  }
  return undefined;
}

// The GETs the root layout starts from the HTML after the first paint, while the app scripts download (see
// app/layout.tsx).
export const EARLY_BOOTSTRAP_PATHS = ["/auth/me", "/api/v1/meta", "/api/v1/ui/preferences"];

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
  if (init?.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  if (!["GET", "HEAD", "OPTIONS"].includes(init?.method?.toUpperCase() ?? "GET")) {
    const token = csrfToken();
    if (token) headers.set("X-CSRF-Token", decodeURIComponent(token));
  }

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

async function requestBlob(path: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  headers.set("Accept", "application/octet-stream");
  if (init?.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  if (!["GET", "HEAD", "OPTIONS"].includes(init?.method?.toUpperCase() ?? "GET")) {
    const token = csrfToken();
    if (token) headers.set("X-CSRF-Token", decodeURIComponent(token));
  }
  let response: Response;
  try {
    response = await fetch(`${apiUrl()}${path}`, { ...init, credentials: "include", headers });
  } catch {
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
  const disposition = response.headers.get("content-disposition") ?? "";
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const plain = disposition.match(/filename="?([^";]+)"?/i)?.[1];
  const filename = encoded ? decodeURIComponent(encoded) : plain || `AffiliateReport-${new Date().toISOString().slice(0, 10)}.affsync`;
  return { blob: await response.blob(), filename };
}

// ---- migration of the SQLite data on this machine (affiliate_report/legacy_migration.py) ---------------------

async function requestText(path: string) {
  let response: Response;
  try {
    response = await fetch(`${apiUrl()}${path}`, { credentials: "include", headers: { Accept: "application/x-ndjson" } });
  } catch {
    throw new ApiError(NETWORK_ERROR_MESSAGE, 0);
  }
  if (!response.ok) {
    const detail = await response.json().then((payload: { detail?: unknown }) => detailMessage(payload.detail), () => undefined);
    throw new ApiError(detail ?? httpFallbackMessage(response.status), response.status);
  }
  return response.text();
}

export const legacyApi = {
  meta: () => request<MetaResponse>("/api/v1/meta"),
  backup: () => request<{ path: string; bytes: number }>("/api/v1/legacy/backup", { method: "POST" }),
  exportText: () => requestText("/api/v1/legacy/export"),
  /** The old report code replays batch lines (NDJSON) of one account; the answer is what the cloud history is compared with. */
  oracle: <T>(account: string, ndjson: string) => request<T>(`/api/v1/legacy/oracle${queryString({ account })}`, { method: "POST", body: ndjson }),
  freeze: (fingerprint: string) => request<{ frozen: boolean }>("/api/v1/legacy/freeze", { method: "POST", body: JSON.stringify({ fingerprint }) }),
};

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
  if (isCloud()) {
    // The signed-in cloud user decides who you are; the desktop server on this machine only adds the exit button's token.
    const [user, local] = await Promise.all([viaCloud((cloud) => cloud.loadCurrentUser()), request<CurrentUser>("/auth/me").catch(() => null)]);
    return { ...user, desktop_app: local?.desktop_app, desktop_control_token: local?.desktop_control_token ?? null } satisfies CurrentUser;
  }
  return request<CurrentUser>("/auth/me");
}

export async function logout(force = false): Promise<Record<string, unknown>> {
  if (isCloud()) return viaCloud((cloud) => cloud.logout(force));
  return request<Record<string, unknown>>("/auth/logout", { method: "POST" });
}

export async function exitApplication(controlToken: string) {
  return request<{ status: string }>("/api/v1/admin/shutdown", {
    method: "POST",
    headers: { "X-Desktop-Control-Token": controlToken },
  });
}

const CLOUD_OFF = { available: false, reason: "Chế độ đám mây: dữ liệu nằm trên máy chủ Firebase, không dùng được thao tác này trên máy." };

// What the desktop server would say if it cannot be reached; the cloud only needs it for the update and platform facts.
const OFFLINE_META: MetaResponse = {
  accounts: [],
  statuses: ["settled", "ineligible", "pending", "unknown"],
  max_upload_mb: 20,
  capabilities: { database_backend: "firestore", auth_mode: "oidc", data_admin: CLOUD_OFF, update_check: CLOUD_OFF, update_install: CLOUD_OFF },
  identity_policy: { mode: "oidc", oidc_allowlist_enforced: true, enforcement: "login_and_active_sessions" },
};

export async function loadMeta() {
  if (isCloud()) {
    const [local, cloud] = await Promise.all([request<MetaResponse>("/api/v1/meta").catch(() => OFFLINE_META), viaCloud((c) => c.loadMeta())]);
    return {
      ...local,
      ...cloud,
      capabilities: { ...local.capabilities, database_backend: "firestore", data_admin: CLOUD_OFF, sync: { available: false, reason: CLOUD_ONLY_MESSAGE } },
    } satisfies MetaResponse;
  }
  return request<MetaResponse>("/api/v1/meta");
}

export async function loadUiPreferences() {
  if (isCloud()) return viaCloud((cloud) => cloud.loadUiPreferences());
  return request<UiPreferences>("/api/v1/ui/preferences");
}

export async function saveUiPreferences(changes: Partial<Pick<UiPreferences, "theme" | "sidebar_collapsed" | "dashboard_layout">>) {
  if (isCloud()) return viaCloud((cloud) => cloud.saveUiPreferences(changes));
  return request<UiPreferences>("/api/v1/ui/preferences", {
    method: "PATCH",
    body: JSON.stringify(changes),
  });
}

export async function loadSavedViews(route: SavedViewRoute) {
  if (isCloud()) return viaCloud((cloud) => cloud.loadSavedViews(route));
  return request<ListResponse<SavedReportView>>(`/api/v1/ui/saved-views?route=${encodeURIComponent(route)}`);
}

export async function createSavedView(changes: { route: SavedViewRoute; name: string; filters: Record<string, unknown>; is_default?: boolean }) {
  if (isCloud()) return viaCloud((cloud) => cloud.createSavedView(changes));
  return request<SavedReportView>("/api/v1/ui/saved-views", {
    method: "POST",
    body: JSON.stringify(changes),
  });
}

export async function updateSavedView(viewId: number, changes: { name?: string; filters?: Record<string, unknown>; is_default?: boolean }) {
  if (isCloud()) return viaCloud((cloud) => cloud.updateSavedView(viewId, changes));
  return request<SavedReportView>(`/api/v1/ui/saved-views/${viewId}`, {
    method: "PATCH",
    body: JSON.stringify(changes),
  });
}

export async function deleteSavedView(viewId: number) {
  if (isCloud()) return viaCloud((cloud) => cloud.deleteSavedView(viewId));
  return request<{ deleted: boolean }>(`/api/v1/ui/saved-views/${viewId}`, { method: "DELETE" });
}

export async function loadAccounts() {
  if (isCloud()) return viaCloud((cloud) => cloud.loadAccounts());
  return request<AccountsResponse>("/api/v1/accounts");
}

export async function createAccount(changes: { code: string; display_name: string; display_order?: number | null }) {
  if (isCloud()) return viaCloud((cloud) => cloud.createAccount(changes));
  return request<AccountItem>("/api/v1/accounts", {
    method: "POST",
    body: JSON.stringify(changes),
  });
}

export async function updateAccount(code: string, changes: { display_name?: string; display_order?: number | null; active?: boolean }) {
  if (isCloud()) return viaCloud((cloud) => cloud.updateAccount(code, changes));
  return request<AccountItem>(`/api/v1/accounts/${encodeURIComponent(code)}`, {
    method: "PATCH",
    body: JSON.stringify(changes),
  });
}

export async function previewDeleteAccount(code: string) {
  if (isCloud()) return viaCloud((cloud) => cloud.previewDeleteAccount(code));
  return request<AccountDeletePreview>(`/api/v1/accounts/${encodeURIComponent(code)}/delete-preview`);
}

export async function deleteAccount(code: string, confirmation: string) {
  if (isCloud()) return viaCloud((cloud) => cloud.deleteAccount(code));
  return request<AccountDeleteResponse>(`/api/v1/accounts/${encodeURIComponent(code)}`, {
    method: "DELETE",
    body: JSON.stringify({ confirmation }),
  });
}

export async function loadDashboard(filters: ReportFilters) {
  if (isCloud()) return viaCloud((cloud) => cloud.loadDashboard(filters));
  const overview = await request<ListResponse<OverviewRow> & { data_range: DataRange | null }>(`/api/v1/overview${reportQuery(filters)}`);
  return { overview: overview.items, dataRange: overview.data_range };
}

export async function loadAnalytics(filters: ReportFilters) {
  if (isCloud()) return viaCloud((cloud) => cloud.loadAnalytics(filters));
  return request<AnalyticsResponse>(`/api/v1/analytics${reportQuery(filters)}`);
}

/** reports.order_hours: 168 cells, Monday (weekday 0) first, hours 0-23 by the export's own clock. */
export type OrderHoursCell = { weekday: number; hour: number; orders: number; actual_commission: number };
export type OrderHoursResponse = {
  cells: OrderHoursCell[];
  no_time: { orders: number; actual_commission: number };
  orders: number;
  actual_commission: number;
};

export async function loadOrderHours(filters: ReportFilters) {
  if (isCloud()) return viaCloud((cloud) => cloud.loadOrderHours(filters));
  return request<OrderHoursResponse>(`/api/v1/analytics/order-hours${reportQuery(filters)}`);
}

// Sums over every line of the filter, not one page. The API applies the KPI rule; the page only formats them.
export type OrderTotals = {
  actual_commission: number;
  actual_gmv: number;
  units_sold: number;
  ineligible_lines: number;
};

export async function loadOrders(filters: ReportFilters & OrderIdFilters & { search?: string; limit?: number; offset?: number; sort?: string; direction?: "asc" | "desc" }) {
  if (isCloud()) return viaCloud((cloud) => cloud.loadOrders(filters));
  return request<PageResponse<OrderRow> & { data_range: DataRange | null; totals: OrderTotals }>(`/api/v1/orders${reportQuery(filters)}`);
}

// Distinct order ids of the filter, newest first; `ids` stops at `limit` while `total` counts them all.
export async function loadOrderIds(filters: ReportFilters & OrderIdFilters & { search?: string }) {
  if (isCloud()) return viaCloud((cloud) => cloud.loadOrderIds(filters));
  return request<{ ids: string[]; total: number; limit: number }>(`/api/v1/orders/ids${reportQuery(filters)}`);
}

// In cloud mode the Excel files are built in the browser: the link carries a marker that components/cloud-exports.tsx answers.
export function ordersExportUrl(filters: ReportFilters & OrderIdFilters & { search?: string }) {
  if (isCloud()) return `${CLOUD_EXPORT_PREFIX}orders${reportQuery(filters)}`;
  return `${apiUrl()}/api/v1/orders/export.xlsx${reportQuery(filters)}`;
}

export function dailyReportExportUrl(filters: ReportFilters) {
  const query = queryString({
    account: filters.accounts,
    status: filters.statuses,
    start: filters.start,
    end: filters.end,
  });
  if (isCloud()) return `${CLOUD_EXPORT_PREFIX}daily${query}`;
  return `${apiUrl()}/api/v1/reports/daily.xlsx${query}`;
}

export function visibleRejectedRows(rows: RejectedRow[] = []) {
  return rows.slice(0, 10);
}

export async function loadMonthlyKpi(filters: ReportFilters) {
  if (isCloud()) return viaCloud((cloud) => cloud.loadMonthlyKpi(filters));
  return request<ListResponse<MonthlyKpiRow>>(`/api/v1/monthly-kpi${reportQuery(filters)}`);
}

export async function loadTargets(month: string, accounts?: string[]) {
  if (isCloud()) return viaCloud((cloud) => cloud.loadTargets(month, accounts));
  return request<ListResponse<TargetRow>>(`/api/v1/targets${queryString({ month, account: accounts })}`);
}

export async function saveTarget(account: string, month: string, targetCommission: number) {
  if (isCloud()) return viaCloud((cloud) => cloud.saveTarget(account, month, targetCommission));
  return request<TargetRow>(`/api/v1/targets/${encodeURIComponent(account)}/${month}`, {
    method: "PUT",
    body: JSON.stringify({ daily_target_commission: targetCommission }),
  });
}

export type CopyTargetsResponse = {
  month: string;
  from_month: string;
  copied: Array<{ account: string; daily_target_commission: number }>;
  kept: string[];
};

export async function copyPreviousTargets(month: string) {
  if (isCloud()) return viaCloud((cloud) => cloud.copyPreviousTargets(month));
  return request<CopyTargetsResponse>(`/api/v1/targets/${month}/copy-previous`, { method: "POST" });
}

export async function loadSamples() {
  if (isCloud()) return viaCloud((cloud) => cloud.loadSamples());
  return request<ListResponse<SampleTask>>("/api/v1/samples");
}

export async function createSamples(input: { account: string; product_names: string[]; deadline_at: string; note?: string }) {
  if (isCloud()) return viaCloud((cloud) => cloud.createSamples(input));
  return request<ListResponse<SampleTask>>("/api/v1/samples", { method: "POST", body: JSON.stringify(input) });
}

/** "" clears video_url or note; leaving a key out keeps it. */
export async function updateSample(id: number, changes: Partial<Pick<SampleTask, "account" | "product_name" | "deadline_at" | "status" | "extended">> & { posted_at?: string; video_url?: string; note?: string }) {
  if (isCloud()) return viaCloud((cloud) => cloud.updateSample(id, changes));
  return request<SampleTask>(`/api/v1/samples/${id}`, { method: "PATCH", body: JSON.stringify(changes) });
}

export async function deleteSample(id: number) {
  if (isCloud()) return viaCloud((cloud) => cloud.deleteSample(id));
  return request<{ deleted: boolean }>(`/api/v1/samples/${id}`, { method: "DELETE" });
}

export async function loadImportHistory(limit = 10, accounts?: string[]) {
  if (isCloud()) return viaCloud((cloud) => cloud.loadImportHistory(limit, accounts));
  return request<ListResponse<ImportHistoryRow> & { limit: number }>(`/api/v1/imports${queryString({ limit, account: accounts })}`);
}

export type PairingMode = "lan" | "cloud";

export type PairingImportResult = {
  duplicate?: boolean;
  inserted?: number;
  updated?: number;
  unchanged?: number;
  rejected?: number;
  warnings?: ImportWarning[];
};

export type PairingStatus = {
  enabled: boolean;
  mode?: PairingMode;
  account?: string;
  url?: string;
  qr_svg?: string;
  expires_in?: number;
  so_lan_nhan?: number;
  phase?: "idle" | "created" | "uploading" | "ready" | "importing";
  message?: string;
  error?: string;
  relay_host?: string;
  result?: PairingImportResult | null;
};

export async function loadPairingStatus() {
  if (isCloud()) return { enabled: false, message: CLOUD_ONLY_MESSAGE } satisfies PairingStatus;
  return request<PairingStatus>("/api/v1/pairing");
}

export async function startPairing(account: string, mode: PairingMode = "lan") {
  if (isCloud()) return refuseInCloud();
  const body = new FormData();
  body.append("account", account);
  body.append("mode", mode);
  return request<PairingStatus>("/api/v1/pairing", { method: "POST", body });
}

export async function stopPairing() {
  if (isCloud()) return refuseInCloud();
  return request<PairingStatus>("/api/v1/pairing", { method: "DELETE" });
}

export async function previewUndoImport(batchId: number) {
  if (isCloud()) return viaCloud((cloud) => cloud.previewUndoImport(batchId));
  return request<UndoImportPreview>(`/api/v1/imports/${batchId}/undo-preview`);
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
  if (isCloud()) return viaCloud((cloud) => cloud.loadImportChanges(batchId));
  return request<ImportChanges>(`/api/v1/imports/${batchId}/changes`);
}

export async function undoImport(batchId: number, confirmation: string, identity: string) {
  if (isCloud()) return viaCloud((cloud) => cloud.undoImport(batchId, confirmation, identity));
  return request<UndoImportResult>(`/api/v1/imports/${batchId}`, {
    method: "DELETE",
    body: JSON.stringify({ confirmation, identity }),
  });
}

export async function loadOrderVersions(businessKey: string) {
  if (isCloud()) return viaCloud((cloud) => cloud.loadOrderVersions(businessKey));
  return request<ListResponse<OrderVersionRow>>(`/api/v1/orders/${encodeURIComponent(businessKey)}/versions`);
}

export async function resetData(confirmation: string) {
  return request<ResetDataResponse>("/api/v1/admin/reset-data", {
    method: "POST",
    body: JSON.stringify({ confirmation }),
  });
}

export async function loadBackups() {
  return request<ListResponse<BackupItem>>("/api/v1/admin/backups");
}

export async function previewBackup(backupId: string) {
  return request<BackupItem>(`/api/v1/admin/backups/${encodeURIComponent(backupId)}/preview`);
}

export async function restoreBackup(backupId: string, confirmation: string) {
  return request<RestoreBackupResponse>("/api/v1/admin/backups/restore", {
    method: "POST",
    body: JSON.stringify({ backup_id: backupId, confirmation }),
  });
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

export async function prepareAndroidUpdate() {
  return request<AndroidUpdatePrepareResponse>("/api/v1/update/android/prepare", {
    method: "POST",
  });
}

export async function loadAndroidUpdateStatus() {
  return request<AndroidUpdateSummary>("/api/v1/update/android/status");
}

export async function loadUpdateProgress(signal?: AbortSignal) {
  return request<UpdateProgress>("/api/v1/admin/update/progress", { signal });
}

type RawSyncDevice = Partial<SyncDevice> & {
  device_id?: string;
  device_name?: string;
};

function normalizeSyncDevice(device?: RawSyncDevice | null): SyncDevice {
  return {
    id: device?.id ?? device?.device_id ?? "unknown-device",
    name: device?.name ?? device?.device_name ?? "Thiết bị không rõ tên",
    platform: device?.platform ?? "unknown",
  };
}

export async function loadSyncStatus() {
  const payload = await request<Omit<SyncStatus, "device"> & { device: RawSyncDevice }>("/api/v1/sync/status");
  return { ...payload, device: normalizeSyncDevice(payload.device) } satisfies SyncStatus;
}

export async function exportSyncPackage(passphrase: string) {
  if (isCloud()) return refuseInCloud();
  return requestBlob("/api/v1/sync/export", {
    method: "POST",
    body: JSON.stringify({ passphrase }),
  });
}

export async function prepareSyncPackageExport(passphrase: string) {
  if (isCloud()) return refuseInCloud();
  return request<SyncExportPrepareResponse>("/api/v1/sync/export/prepare", {
    method: "POST",
    body: JSON.stringify({ passphrase }),
  });
}

export async function previewSyncPackage(file: File, passphrase: string) {
  if (isCloud()) return refuseInCloud();
  const body = new FormData();
  body.set("package", file);
  body.set("passphrase", passphrase);
  const payload = await request<{
    preview_id: string;
    expires_at: string;
    package_id?: string;
    source_device?: RawSyncDevice;
    exported_at?: string;
    counts?: SyncCounts;
    already_imported?: boolean;
    warnings?: string[];
    duplicate?: boolean;
    manifest?: {
      package_id?: string;
      source_device?: RawSyncDevice;
      exported_at?: string;
      counts?: SyncCounts;
    };
    conflicts?: Array<Partial<SyncConflict> & {
      key?: string;
      local?: unknown;
      incoming?: unknown;
      default?: SyncConflictResolution;
    }>;
  }>("/api/v1/sync/preview", { method: "POST", body });
  const manifest = payload.manifest ?? {};
  return {
    preview_id: payload.preview_id,
    expires_at: payload.expires_at,
    package_id: payload.package_id ?? manifest.package_id ?? "unknown-package",
    source_device: normalizeSyncDevice(payload.source_device ?? manifest.source_device),
    exported_at: payload.exported_at ?? manifest.exported_at ?? "",
    counts: payload.counts ?? manifest.counts ?? {},
    already_imported: payload.already_imported ?? payload.duplicate ?? false,
    warnings: payload.warnings ?? [],
    conflicts: (payload.conflicts ?? []).map((conflict) => ({
      id: conflict.id ?? conflict.key ?? "unknown-conflict",
      entity: conflict.entity ?? "unknown",
      label: conflict.label ?? conflict.key ?? "Xung đột dữ liệu",
      local_value: conflict.local_value ?? conflict.local,
      incoming_value: conflict.incoming_value ?? conflict.incoming,
      default_resolution: conflict.default_resolution ?? conflict.default,
    })),
  } satisfies SyncPreview;
}

export async function importSyncPackage(
  previewId: string,
  conflictResolutions: Record<string, SyncConflictResolution>,
  confirmation = "DONG BO",
) {
  if (isCloud()) return refuseInCloud();
  const payload = await request<SyncImportResponse & {
    duplicate?: boolean;
    applied?: SyncCounts;
  }>("/api/v1/sync/import", {
    method: "POST",
    body: JSON.stringify({
      preview_id: previewId,
      confirmation,
      conflict_resolutions: conflictResolutions,
    }),
  });
  return {
    ...payload,
    backup_path: payload.backup_path ?? "",
    counts: payload.counts ?? payload.applied ?? {},
    already_imported: payload.already_imported ?? payload.duplicate ?? false,
  } satisfies SyncImportResponse;
}

export async function loadSyncHistory() {
  const payload = await request<ListResponse<Omit<SyncHistoryItem, "id"> & {
    id?: number | string;
    summary_json?: {
      counts?: SyncCounts;
      applied?: SyncCounts;
    } | null;
  }>>("/api/v1/sync/history");
  return {
    ...payload,
    items: payload.items.map((item) => ({
      ...item,
      id: item.id ?? item.package_id,
      counts: item.counts ?? item.summary_json?.counts ?? item.summary_json?.applied ?? {},
    })),
  } satisfies ListResponse<SyncHistoryItem>;
}

export async function loadUsers() {
  return request<ListResponse<AdminUser>>("/api/v1/admin/users");
}

export async function updateUser(userId: number, changes: UserPatch) {
  return request<AdminUser>(`/api/v1/admin/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify(changes),
  });
}

export async function uploadExport(account: string, file: File) {
  if (isCloud()) return viaCloud((cloud) => cloud.uploadExport(account, file));
  const body = new FormData();
  body.set("account", account);
  body.set("file", file);
  return request<UploadResponse>("/api/v1/imports", { method: "POST", body });
}
