// The cloud answers to the read and write functions of api.ts, in the same shapes the legacy HTTP API sent, so no page
// changes. api.ts loads this module on demand and turns its CloudError/ReportError into ApiError.
import type {
  AccountsResponse,
  AccountItem,
  AnalyticsResponse,
  CurrentUser,
  ImportChanges,
  ImportHistoryRow,
  ListResponse,
  OrderRow,
  OrderTotals,
  OrderVersionRow,
  OrderHoursResponse,
  PageResponse,
  UndoImportPreview,
  UndoImportResult,
  UploadResponse,
} from "../api.ts";
import type { SampleTask } from "../samples.ts";
import { analytics, orderHours } from "../engine/analytics.ts";
import { type DataRange, daily, importHistory, monthlyKpi, orderIds, orders, overview } from "../engine/reports.ts";
import { activeAccountCodes, utcIsoformat, type ReportSettings } from "../engine/report-model.ts";
import { type Cloud, openCloud } from "./app.ts";
import { currentUser, signOutCloud } from "./auth.ts";
import * as commands from "./commands.ts";
import { importFile, undoBatch, type Device } from "./importer.ts";
import { CloudError } from "./sample-model.ts";
import { accountItems, preferences } from "./settings-model.ts";
import { CloudStore } from "./store.ts";

export { CloudError };

interface Session {
  cloud: Cloud;
  store: CloudStore;
  ids: commands.SampleIds;
  device: Device;
}

let current: Promise<Session> | null = null;
let forceSignOut = false;

function deviceIdentity(): Device {
  let deviceId = typeof localStorage === "undefined" ? null : localStorage.getItem("ar.cloud.deviceId");
  if (!deviceId) {
    deviceId = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
    if (typeof localStorage !== "undefined") localStorage.setItem("ar.cloud.deviceId", deviceId);
  }
  const platform = typeof navigator === "undefined" ? "web" : (navigator as { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? "web";
  return { deviceId, label: `${platform} (web)`.slice(0, 40) };
}

/** The signed-in user's store, started once per page load; 401 when nobody is signed in or the email is not verified. */
export function session(): Promise<Session> {
  current ??= (async () => {
    const cloud = openCloud();
    const state = await currentUser(cloud);
    if (state.status === "signed-out") throw new CloudError("Chưa đăng nhập đám mây.", 401);
    if (state.status !== "ready") throw new CloudError("Hãy xác minh email của bạn (bấm liên kết trong thư Firebase gửi) rồi đăng nhập lại.", 401);
    const store = new CloudStore(cloud.db, state.user.uid);
    const ids = new commands.SampleIds();
    store.onSamples((items) => {
      // The nav badge, dashboard and samples page share one list (sample-store.ts); keep it live.
      void import("../sample-store").then((m) => m.publishSamples(commands.sampleList(ids, items))).catch(() => undefined);
    });
    void commands.reconcileOutbox(store).catch(() => undefined);
    return { cloud, store, ids, device: deviceIdentity() };
  })();
  current.catch(() => {
    current = null; // a 401 now must not stick after the user signs in
  });
  return current;
}

/** The login page calls this after a sign-in or sign-out so the next call starts a fresh store. */
export function resetSession() {
  current?.then((s) => s.store.dispose()).catch(() => undefined);
  current = null;
}

const store = async () => (await session()).store;

// ---- identity and meta ---------------------------------------------------------------------------

export async function loadCurrentUser(): Promise<Pick<CurrentUser, "email" | "role" | "accounts" | "auth_method">> {
  const { cloud, store } = await session();
  const settings = await store.settings(); // a denied email surfaces here, as the first read
  return { email: cloud.auth.currentUser?.email ?? "", role: "owner", accounts: activeAccountCodes(reportSettings(settings)), auth_method: "firebase" };
}

const reportSettings = (settings: Awaited<ReturnType<CloudStore["settings"]>>) => ({ accounts: settings.accounts ?? {}, targets: settings.targets ?? {} }) as ReportSettings;

export async function loadMeta(): Promise<{ accounts: string[]; account_items: AccountItem[] }> {
  const settings = await (await store()).settings();
  const items = accountItems(settings.accounts).filter((item) => item.active);
  return { accounts: items.map((item) => item.code), account_items: items };
}

export async function logout() {
  const s = await session();
  const result = await signOutCloud(s.cloud, s.store, { force: forceSignOut });
  if (!result.signedOut) {
    forceSignOut = true; // the next click leaves anyway
    throw new CloudError(`Còn ${result.pending} thay đổi chưa gửi lên máy chủ. Hãy kết nối mạng rồi thử lại, hoặc bấm Đăng xuất lần nữa để bỏ chúng.`, 409);
  }
  forceSignOut = false;
  resetSession();
  return { ok: true };
}

// ---- preferences, views, accounts, targets -------------------------------------------------------

export const loadUiPreferences = async () => preferences(await (await store()).settings());
export const saveUiPreferences = async (changes: Parameters<typeof commands.savePreferences>[1]) => commands.savePreferences(await store(), changes);
export const loadSavedViews = async (route: Parameters<typeof commands.loadViews>[1]) => commands.loadViews(await store(), route);
export const createSavedView = async (changes: Parameters<typeof commands.createView>[1]) => commands.createView(await store(), changes);
export const updateSavedView = async (id: number, changes: Parameters<typeof commands.updateView>[2]) => commands.updateView(await store(), id, changes);
export const deleteSavedView = async (id: number) => commands.deleteView(await store(), id);

export async function loadAccounts(): Promise<AccountsResponse> {
  const items = accountItems((await (await store()).settings()).accounts);
  return { items, count: items.length, hard_delete_supported: false };
}
export const createAccount = async (changes: Parameters<typeof commands.createAccount>[1]) => commands.createAccount(await store(), changes);
export const updateAccount = async (code: string, changes: Parameters<typeof commands.updateAccount>[2]) => commands.updateAccount(await store(), code, changes);
export const previewDeleteAccount = async (code: string) => commands.previewDeleteAccount(await store(), code);
export const deleteAccount = async (code: string) => commands.deleteAccount(await store(), code);
export const loadTargets = async (month: string, accounts?: string[]) => commands.listTargets(await store(), month, accounts);
export const saveTarget = async (account: string, month: string, value: number) => commands.saveTarget(await store(), account, month, value);
export const copyPreviousTargets = async (month: string) => commands.copyPreviousTargets(await store(), month);

// ---- reports -------------------------------------------------------------------------------------

interface Filters {
  accounts?: string[];
  statuses?: string[];
  start?: string;
  end?: string;
  month?: string;
  search?: string;
  productIds?: string[];
  shopIds?: string[];
  limit?: number;
  offset?: number;
  sort?: string;
  direction?: "asc" | "desc";
}

const request = (f: Filters = {}) => ({
  account: f.accounts ?? null,
  status: f.statuses ?? null,
  start: f.start ?? null,
  end: f.end ?? null,
  search: f.search ?? null,
  product_id: f.productIds ?? null,
  shop_id: f.shopIds ?? null,
});

const model = async () => (await (await store()).loaded()).model;

export async function loadDashboard(filters: Filters) {
  const result = overview(await model(), request(filters));
  return { overview: result.items, dataRange: result.data_range as DataRange | null };
}

export async function loadAnalytics(filters: Filters): Promise<AnalyticsResponse> {
  return analytics(await model(), request(filters), Date.now()) as unknown as AnalyticsResponse;
}

export async function loadOrderHours(filters: Filters): Promise<OrderHoursResponse> {
  return orderHours(await model(), request(filters)) as OrderHoursResponse;
}

export async function loadOrders(filters: Filters) {
  const { sort, direction, limit, offset } = filters;
  return orders(await model(), { ...request(filters), limit, offset, sort, direction }) as unknown as PageResponse<OrderRow> & { data_range: DataRange | null; totals: OrderTotals };
}

export const loadOrderIds = async (filters: Filters) => orderIds(await model(), request(filters));

export async function loadMonthlyKpi(filters: Filters) {
  return monthlyKpi(await model(), { ...request(filters), month: filters.month ?? null }) as unknown as ListResponse<import("../api.ts").MonthlyKpiRow>;
}

export async function dailyReport(filters: Filters) {
  return daily(await model(), request(filters));
}

export async function loadImportHistory(limit = 10, accounts?: string[]): Promise<ListResponse<ImportHistoryRow> & { limit: number }> {
  return importHistory(await model(), { account: accounts ?? null, limit }) as unknown as ListResponse<ImportHistoryRow> & { limit: number };
}

// ---- imports -------------------------------------------------------------------------------------

async function batchOf(rank: number) {
  const loaded = await (await store()).loaded();
  const id = loaded.batchOfRank.get(rank);
  const batch = loaded.model.batches.find((b) => b.id === id);
  if (!id || !batch) throw new CloudError("Không tìm thấy lần nhập.", 404);
  return { loaded, id, batch, entry: loaded.live.find((item) => item.id === id)!.entry };
}

const identityOf = (account: string, fileSha: string, order: number) => `${account}:${fileSha}@${utcIsoformat(order)}`;
const undoPhrase = (rank: number) => `HOAN TAC ${rank}`;

export async function previewUndoImport(rank: number): Promise<UndoImportPreview> {
  const { loaded, id, batch, entry } = await batchOf(rank);
  const introduced = loaded.fold.introduced.get(id) ?? [];
  const mine = new Set(introduced.map((v) => v.row.business_key));
  let removedLines = 0;
  let restoredLines = 0;
  for (const key of mine) {
    const history = loaded.fold.history.get(key) ?? [];
    const others = history.filter((v) => v.batchId !== id);
    if (!others.length) removedLines += 1;
    else if (history.find((v) => v.isCurrent)?.batchId === id) restoredLines += 1;
  }
  const newer = loaded.model.batches.filter((b) => b.account === batch.account && b.rank > rank).length;
  return {
    batch_id: rank,
    account: batch.account,
    filename: batch.filename,
    created_at: utcIsoformat(batch.order),
    uploaded_by_label: batch.uploadedByLabel,
    is_latest: newer === 0,
    newer_batches: newer,
    removed_versions: introduced.length,
    removed_raw_rows: 0,
    removed_lines: removedLines,
    restored_lines: restoredLines,
    confirmation: undoPhrase(rank),
    identity: identityOf(batch.account, entry.fileSha, batch.order),
    warning: newer === 0 ? null : `Đây không phải lần nhập mới nhất của ${batch.account}; còn ${newer} lần nhập mới hơn. Hoàn tác chỉ gỡ đúng các phiên bản của lần nhập này, số liệu hiện tại do lần nhập mới hơn quyết định.`,
  };
}

export async function undoImport(rank: number, confirmation: string, identity: string): Promise<UndoImportResult> {
  const preview = await previewUndoImport(rank);
  if (confirmation !== preview.confirmation) throw new CloudError(`confirmation must be '${preview.confirmation}'`);
  if (identity !== preview.identity) throw new CloudError("Lần nhập này đã thay đổi kể từ lúc xem trước nên chưa hoàn tác gì. Hãy xem lại lịch sử nhập rồi thử lại.", 409);
  const { id } = await batchOf(rank);
  await undoBatch(await store(), id);
  return { batch_id: rank, account: preview.account, filename: preview.filename, removed_versions: preview.removed_versions, removed_raw_rows: 0, removed_lines: preview.removed_lines, restored_lines: preview.restored_lines, backup_path: null };
}

export async function loadImportChanges(rank: number): Promise<ImportChanges> {
  const { loaded, id, batch } = await batchOf(rank);
  const change = loaded.fold.changes.get(id)!;
  return { batch_id: rank, account: batch.account, filename: batch.filename, created_at: utcIsoformat(batch.order), ...change };
}

export async function loadOrderVersions(businessKey: string): Promise<ListResponse<OrderVersionRow>> {
  const { model: m, fold, rankOf } = await (await store()).loaded();
  const batches = new Map(m.batches.map((b) => [b.id, b]));
  const items = (fold.history.get(businessKey) ?? [])
    .map((v): OrderVersionRow => {
      const batch = batches.get(v.batchId);
      return {
        version: v.version,
        is_current: v.isCurrent,
        account: businessKey.split("|")[0],
        order_id: v.row.order_id,
        sku_id: v.row.sku_id,
        status: v.row.status,
        gmv: v.row.gmv,
        units_sold: v.row.units_sold,
        units_refunded: v.row.units_refunded,
        estimated_commission: v.row.estimated_commission,
        final_received: v.row.final_received,
        order_date: v.row.order_date,
        settlement_date: v.row.settlement_date,
        recorded_at: batch ? utcIsoformat(batch.order) : null,
        batch_id: rankOf.get(v.batchId) ?? null,
        filename: batch?.filename ?? null,
        uploaded_by_label: batch?.uploadedByLabel ?? null,
      };
    })
    .sort((a, b) => b.version - a.version);
  return { items, count: items.length };
}

export async function uploadExport(account: string, file: File): Promise<UploadResponse> {
  const s = await session();
  const outcome = await importFile(s.store, { account, filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()), device: s.device });
  const rank = (await s.store.loaded()).rankOf.get(outcome.batchId);
  return {
    batch_id: rank ?? null,
    duplicate: outcome.duplicate,
    inserted: outcome.stats.inserted,
    updated: outcome.stats.updated,
    unchanged: outcome.stats.unchanged,
    rejected: outcome.stats.rejected,
    rejected_rows: outcome.rejectedRows.slice(0, 200),
    warnings: outcome.warnings.map((message) => ({ code: "file", severity: "warning", message })),
  };
}

// ---- samples -------------------------------------------------------------------------------------

export async function loadSamples(): Promise<ListResponse<SampleTask>> {
  const s = await session();
  const items = commands.sampleList(s.ids, await s.store.samples());
  return { items, count: items.length };
}

export async function createSamples(input: { account: string; product_names: string[]; deadline_at: string; note?: string }): Promise<ListResponse<SampleTask>> {
  const s = await session();
  const items = await commands.createSamples(s.store, s.ids, input);
  return { items, count: items.length };
}

export async function updateSample(id: number, changes: Parameters<typeof commands.updateSample>[3]) {
  const s = await session();
  return commands.updateSample(s.store, s.ids, id, changes);
}

export async function deleteSample(id: number) {
  const s = await session();
  return commands.deleteSample(s.store, s.ids, id);
}
