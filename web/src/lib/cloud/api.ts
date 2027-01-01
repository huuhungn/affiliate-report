// The cloud answers to the read and write functions of api.ts, in the shapes the pages were written for (once those of
// the local HTTP API). api.ts loads this module on demand and turns its CloudError/ReportError into ApiError.
import type {
  AccountsResponse,
  AnalyticsResponse,
  CurrentUser,
  ImportChanges,
  ImportHistoryRow,
  ListResponse,
  MetaResponse,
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
import { exportRecency, lineProgress, oldestFirst, type ColumnAlias, type ColumnPlan } from "../engine/parser.ts";
import { bangkokToday, orderHours } from "../engine/analytics.ts";
import { unfinishedCommission, withPaceAchievement } from "../engine/days-left.ts";
import { payoutForecast } from "../engine/payout-forecast.ts";
import { cashflow, incomeSheet } from "../engine/cashflow.ts";
import { movers } from "../engine/movers.ts";
import { appAnalytics } from "../engine/app-analytics.ts";
import { productDetail } from "../engine/product-detail.ts";
import { likelyReturns, type OpenSample } from "../engine/likely-returns.ts";
import { liveSessions } from "../engine/live-sessions.ts";
import { sampleEarnings } from "../engine/sample-earnings.ts";
import { productEarnings, sampleShops, type ReturnedSample } from "../engine/sample-shops.ts";
import { sampleCheck, type CheckedReturn } from "../engine/sample-check.ts";
import { videoLife } from "../engine/video-life.ts";
import { type DataRange, dailySheet, importHistory, ordersSheet, monthlyKpi, orderIds, orderMonths, orders, overview } from "../engine/reports.ts";
import { activeAccountCodes, resolveAccounts, utcIsoformat, type ReportSettings } from "../engine/report-model.ts";
import { APP_KPI_HELP } from "../engine/kpi-definitions.ts";
import { invalidateApiCache, refreshApi } from "../use-api.ts";
import { type Cloud, openCloud } from "./app.ts";
import { onAuthStateChanged } from "firebase/auth";
import { currentUser, retryCacheClear, signOutCloud } from "./auth.ts";
import * as commands from "./commands.ts";
import { perModel } from "./per-model.ts";
import { sheetToXlsx } from "./export-xlsx.ts";
import { aliasMap } from "./column-aliases.ts";
import { importFile, MAX_UPLOAD_BYTES, undoBatch, type Device } from "./importer.ts";
import { readExport } from "./read-export.ts";
import { CloudError } from "./sample-model.ts";
import { accountItems, preferences, STATUSES } from "./settings-model.ts";
import { CloudStore } from "./store.ts";
import { monthsBack, vietnamToday } from "../format.ts";
import { confirmRecordMonth, importReceipt, type ImportReceipt } from "../import-receipt.ts";
import { undoImpact } from "./undo-impact.ts";
import { recordDevice } from "./devices.ts";
import { maintainAfterImport } from "./compact.ts";
import { COMPACTION_AGE_MS } from "./compaction-plan.ts";
import { clearNotices, removeNotice } from "./notices.ts";
import { clearHomeWidget, widgetCommission, type WidgetCommission } from "../home-widget.ts";
import { cancelReminders, resumeReminders } from "../reminders.ts";
import { syncLiveTimer } from "../sample-live.ts";

export { CloudError };

interface Session {
  cloud: Cloud;
  store: CloudStore;
  ids: commands.SampleIds;
  device: Device;
}

let current: Promise<Session> | null = null;
/** Sample numbers carried into the session that replaces one stopped by the quota (same user only). */
let keptIds: { uid: string; ids: commands.SampleIds } | null = null;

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
  // After the daily quota reset, a store that hit it starts over: its listeners stopped on the quota error.
  if (current) {
    const started = current;
    return started.then((s) => {
      if (!s.store.quotaLifted()) return s;
      if (current === started) {
        removeNotice("quota");
        keptIds = { uid: s.store.uid, ids: s.ids }; // open pages and dialogs still hold the sample numbers of this session
        resetSession();
      }
      return session();
    });
  }
  current = (async () => {
    await retryCacheClear();
    const cloud = openCloud();
    const state = await currentUser(cloud);
    // A restart after the quota reset: the auth listener belongs to the stopped session and cannot reach this one, so a
    // user who left or changed meanwhile is handled here, or the open page keeps the old figures or an error.
    if (keptIds && state.status !== "ready") {
      keptIds = null;
      refreshApi();
    } else if (keptIds && state.status === "ready" && keptIds.uid !== state.user.uid) {
      globalThis.location?.reload();
    }
    if (state.status === "signed-out") {
      void cancelReminders(); // the session ended while the app was closed: nothing left to remind about
      clearHomeWidget();
      syncLiveTimer(null); // the stored LIVE stays: the same user's next page shows its countdown again
      throw new CloudError("Chưa đăng nhập đám mây.", 401);
    }
    if (state.status !== "ready") throw new CloudError("Hãy xác minh email của bạn (bấm liên kết trong thư Firebase gửi) rồi đăng nhập lại.", 401);
    resumeReminders();
    const uid = state.user.uid;
    const store = new CloudStore(cloud.db, uid);
    store.signedIn = () => cloud.auth.currentUser?.uid === uid;
    // The user vanished (token revoked, account removed, signed out elsewhere): the next call must say "sign in", not "denied".
    const stopAuth = onAuthStateChanged(cloud.auth, (user) => {
      if (user?.uid === uid) return;
      stopAuth();
      // As above. It also marks the session as ended, so figures still being computed cannot refill the widget; another
      // user who took over must not get that mark.
      if (!user) void cancelReminders();
      clearHomeWidget();
      syncLiveTimer(null);
      // Pages can change without a reload, so what this session kept in memory would show to the next user.
      clearNotices();
      invalidateApiCache();
      void import("../sample-store").then((m) => m.clearSamples()).catch(() => undefined);
      void current?.then((s) => {
        if (s.store !== store) return;
        const signingOut = store.disposed;
        resetSession();
        // An open page keeps drawing this user's figures until it asks again; without a user that leads to the login page.
        // A sign-out in this tab goes there itself, and asking in the middle of it would reopen what it is closing.
        if (signingOut) return;
        // Another user (signed in in another tab): open dialogs and drafts still belong to the previous one.
        if (user) globalThis.location?.reload();
        else refreshApi();
      }).catch(() => undefined);
    });
    store.onRevision(refreshApi);
    const ids = keptIds?.uid === uid ? keptIds.ids : new commands.SampleIds();
    keptIds = null;
    store.onSamples((items) => {
      // The nav badge, dashboard and samples page share one list (sample-store.ts); keep it live.
      void import("../sample-store").then((m) => m.publishSamples(commands.sampleList(ids, items))).catch(() => undefined);
    });
    commands.reconcileOnReconnect(store);
    const device = deviceIdentity();
    void store.settings().then(() => recordDevice(store, device,
      typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent) ? "android" : "web",
    )).catch(() => console.warn("Cloud device heartbeat was not acknowledged; offline reports remain available."));
    return { cloud, store, ids, device };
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

export async function loadMeta() {
  const settings = await (await store()).settings();
  const items = accountItems(settings.accounts); // archived ones too: their samples are still listed, under their names
  return {
    accounts: items.filter((item) => item.active).map((item) => item.code),
    account_items: items,
    statuses: STATUSES,
    max_upload_mb: MAX_UPLOAD_BYTES / 1024 / 1024,
    kpi_definitions: APP_KPI_HELP,
  } satisfies Pick<MetaResponse, "accounts" | "account_items" | "statuses" | "max_upload_mb" | "kpi_definitions">;
}

/** 409 while edits are still unsent; the shell then offers `logout(true)`, which discards them. */
export async function logout(force = false) {
  const s = await session();
  const result = await signOutCloud(s.cloud, s.store, { force });
  if (!result.signedOut) {
    throw new CloudError(`Còn thay đổi chưa gửi lên máy chủ${result.pending ? ` (${result.pending} mẫu)` : ""}. Hãy kết nối mạng rồi thử lại, hoặc chọn đăng xuất và bỏ các thay đổi này.`, 409);
  }
  resetSession();
  return { ok: true, cacheCleared: result.cacheCleared };
}

// ---- preferences, views, accounts, targets -------------------------------------------------------

export const loadUiPreferences = async () => preferences(await (await store()).settings());
export const saveUiPreferences = async (changes: Parameters<typeof commands.savePreferences>[1]) => commands.savePreferences(await store(), changes);
export const loadDayNotes = async () => commands.loadDayNotes(await store());
export const saveDayNote = async (day: string, text: string) => commands.saveDayNote(await store(), day, text);
export const deleteDayNote = async (day: string) => commands.deleteDayNote(await store(), day);
export const loadLiveReminders = async () => commands.loadLiveReminders(await store());
export const saveLiveReminder = async (account: string, hour: number | null) => commands.saveLiveReminder(await store(), account, hour);
export const addLiveReminders = async (own: readonly { account: string; hour: number }[]) => commands.addLiveReminders(await store(), own);
export const loadDreamFund = async () => commands.loadDreamFund(await store());
export const saveDreamFund = async (fund: Parameters<typeof commands.saveDreamFund>[1]) => commands.saveDreamFund(await store(), fund);
export const deleteDreamFund = async () => commands.deleteDreamFund(await store());
export const loadSavedViews = async (route: Parameters<typeof commands.loadViews>[1]) => commands.loadViews(await store(), route);
export const createSavedView = async (changes: Parameters<typeof commands.createView>[1]) => commands.createView(await store(), changes);
export const updateSavedView = async (id: number, changes: Parameters<typeof commands.updateView>[2]) => commands.updateView(await store(), id, changes);
export const deleteSavedView = async (id: number) => commands.deleteView(await store(), id);

export async function loadAccounts(): Promise<AccountsResponse> {
  const items = accountItems((await (await store()).settings()).accounts);
  return { items, count: items.length };
}
export const createAccount = async (changes: Parameters<typeof commands.createAccount>[1]) => commands.createAccount(await store(), changes);
export const updateAccount = async (code: string, changes: Parameters<typeof commands.updateAccount>[2]) => commands.updateAccount(await store(), code, changes);
export const loadTargets = async (month: string, accounts?: string[]) => commands.listTargets(await store(), month, accounts);
export const saveTarget = async (account: string, month: string, value: number) => commands.saveTarget(await store(), account, month, value);
export const deleteTarget = async (account: string, month: string) => commands.deleteTarget(await store(), account, month);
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
export const whenHistoryLoaded = async () => void (await model());
/** For a page that computes its own figures, so their code stays in that page's chunk. */
export const loadReportModel = model;

export async function loadDashboard(filters: Filters) {
  const result = overview(await model(), request(filters));
  return { overview: result.items, dataRange: result.data_range as DataRange | null };
}

const widgetTotals = new WeakMap<object, { today: string; totals: Promise<WidgetCommission> }>();
/** Kept per model: the shell, which asks, mounts again on every page change. */
export async function loadWidgetCommission(today: string) {
  const m = await model();
  let kept = widgetTotals.get(m);
  if (kept?.today !== today) {
    // The names as the pages show them (account-directory).
    const accounts = activeAccountCodes(m.settings).map((code) => ({ code, name: m.settings.accounts[code].displayName?.trim() || code }));
    // Imported here so the race stays out of the chunk every page loads. A tab left open across a deploy may no longer
    // find it: the figures go without the line, or the streak and coming cash asked for beside them would be lost too.
    kept = { today, totals: import("../engine/race.ts").catch(() => null).then((engine) => widgetCommission(today, async (range, only) => {
      const { items, data_range } = overview(m, request({ ...range, accounts: only }));
      return { overview: items, dataRange: data_range };
    }, accounts, (only) => (engine ? engine.bestRace(engine.race(m, resolveAccounts(m.settings, only ?? null), today)) : null))) };
    widgetTotals.set(m, kept);
  }
  return kept.totals;
}

/** What a video earns in its first `days` days (race.ts, imported here for the reason above); null when it is gone. */
export async function loadVideoWorth(accounts: string[], days: number) {
  const m = await model();
  const engine = await import("../engine/race.ts").catch(() => null);
  if (!engine) return null;
  const today = bangkokToday(Date.now());
  return perModel(m, ["video-worth", accounts, days, today], () => engine.contentWorth(m, resolveAccounts(m.settings, accounts.length ? accounts : null), today, "video", days));
}

export async function loadFilmNext(accounts: string[]) {
  const m = await model();
  const today = bangkokToday(Date.now());
  // Imported here, like the race it reads: neither belongs to the chunk every page loads.
  const { filmNext } = await import("../engine/film-next.ts");
  return perModel(m, ["film-next", accounts, today], () => filmNext(m, resolveAccounts(m.settings, accounts.length ? accounts : null), today));
}

export async function loadOrderMonths(accounts: string[]) {
  const m = await model();
  return orderMonths(m, resolveAccounts(m.settings, accounts.length ? accounts : null));
}

export async function loadAnalytics(filters: Filters): Promise<AnalyticsResponse> {
  const m = await model();
  const asked = request(filters);
  const now = Date.now();
  return perModel(m, ["analytics", asked, bangkokToday(now)], () => appAnalytics(m, asked, now) as unknown as AnalyticsResponse);
}

export async function loadPayoutForecast(accounts: string[]) {
  const m = await model();
  const today = bangkokToday(Date.now());
  return perModel(m, ["payout-forecast", accounts, today], () => payoutForecast(m, resolveAccounts(m.settings, accounts.length ? accounts : null), today));
}

export async function loadCashflow(accounts: string[]) {
  const m = await model();
  return cashflow(m, resolveAccounts(m.settings, accounts.length ? accounts : null));
}

export async function loadSampleEarnings(videos: string[]) {
  return sampleEarnings(await model(), videos);
}

export async function loadSampleShops(returned: ReturnedSample[], sampleNames: string[], accounts: string[]) {
  const m = await model();
  return sampleShops(m, returned, sampleNames, resolveAccounts(m.settings, accounts.length ? accounts : null));
}

export async function loadSampleCheck(names: string[], returned: CheckedReturn[], today: string) {
  const m = await model();
  return sampleCheck(m, resolveAccounts(m.settings, null), names, returned, today);
}

export async function loadProductEarnings(samples: { id: number; account: string; product_name: string }[]) {
  const m = await model();
  return perModel(m, ["product-earnings", samples], () => productEarnings(m, samples));
}

export async function loadLikelyReturns(samples: OpenSample[], used: string[]) {
  const m = await model();
  return perModel(m, ["likely-returns", samples, used], () => likelyReturns(m, samples, used));
}

export async function loadMovers(filters: Filters, previous: { start: string; end: string }) {
  return movers(await model(), request(filters), previous);
}

export async function loadProductDetail(filters: Filters, productId: string, previous: { start: string; end: string } | null) {
  return productDetail(await model(), request(filters), productId, previous);
}

export async function loadVideoLife(filters: Filters) {
  const m = await model();
  const asked = request(filters);
  const now = Date.now();
  return perModel(m, ["video-life", asked, bangkokToday(now)], () => videoLife(m, asked, now));
}

export async function loadLiveSessions(filters: Filters) {
  const m = await model();
  const asked = request(filters);
  return perModel(m, ["live-sessions", asked], () => liveSessions(m, asked));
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
  const m = await model();
  const result = monthlyKpi(m, { ...request(filters), month: filters.month ?? null }) as unknown as ListResponse<import("../api.ts").MonthlyKpiRow>;
  const today = bangkokToday(Date.now());
  const unfinished = unfinishedCommission(m.lines, resolveAccounts(m.settings, filters.accounts?.length ? filters.accounts : null), today, filters.start, filters.end ?? today);
  return { ...result, items: withPaceAchievement(result.items, unfinished, today, filters.start) };
}

/** The Excel files of the two report pages, as xlsx bytes (the desktop server's `/orders/export.xlsx` and `/reports/daily.xlsx`). */
export async function ordersExport(filters: Filters) {
  return sheetToXlsx(ordersSheet(await model(), request(filters)));
}

export async function dailyExport(filters: Filters) {
  return sheetToXlsx(dailySheet(await model(), request(filters)));
}

/** A year of settled money per month and account, from the finance page. */
export async function incomeExport(accounts: string[] | undefined, year: string) {
  const m = await model();
  return sheetToXlsx(incomeSheet(m, resolveAccounts(m.settings, accounts ?? null), year));
}

export async function loadImportHistory(limit = 10, accounts?: string[]): Promise<ListResponse<ImportHistoryRow> & { limit: number }> {
  const { model: m, engineRank } = await (await store()).loaded();
  const history = importHistory(m, { account: accounts ?? null, limit }) as unknown as ListResponse<ImportHistoryRow> & { limit: number };
  // The engine numbers batches by replay order; the pages get the number that survives an older batch being undone.
  return { ...history, items: history.items.map((row) => ({ ...row, id: engineRank.get(row.id) ?? row.id })) };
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

type Resolved = Awaited<ReturnType<typeof batchOf>>;

/** What undoing the batch does, found by folding the remaining batches again (the newest remaining file wins). */
function undoPreview(rank: number, { loaded, id, batch, entry }: Resolved): UndoImportPreview {
  const impact = undoImpact(loaded.fold, loaded.input, id);
  const newer = loaded.model.batches.filter((b) => b.account === batch.account && b.order > batch.order).length;
  return {
    batch_id: rank,
    account: batch.account,
    filename: batch.filename,
    created_at: utcIsoformat(batch.order),
    uploaded_by_label: batch.uploadedByLabel,
    is_latest: newer === 0,
    newer_batches: newer,
    removed_versions: impact.removedVersions,
    removed_raw_rows: 0,
    removed_lines: impact.removedLines,
    restored_lines: impact.restoredLines,
    confirmation: undoPhrase(rank),
    identity: identityOf(batch.account, entry.fileSha, batch.order),
    warning: newer === 0 ? null : `Đây không phải lần nhập mới nhất của ${batch.account}; còn ${newer} lần nhập mới hơn. Hoàn tác chỉ gỡ đúng các phiên bản của lần nhập này, số liệu hiện tại do lần nhập mới hơn quyết định.`,
  };
}

export async function previewUndoImport(rank: number): Promise<UndoImportPreview> {
  return undoPreview(rank, await batchOf(rank));
}

export async function undoImport(rank: number, confirmation: string, identity: string): Promise<UndoImportResult> {
  const resolved = await batchOf(rank); // resolved once: the batch validated below is the batch undone
  const preview = undoPreview(rank, resolved);
  if (confirmation !== preview.confirmation) throw new CloudError(`confirmation must be '${preview.confirmation}'`);
  if (identity !== preview.identity) throw new CloudError("Lần nhập này đã thay đổi kể từ lúc xem trước nên chưa hoàn tác gì. Hãy xem lại lịch sử nhập rồi thử lại.", 409);
  await undoBatch(await store(), resolved.id, { fileSha: resolved.entry.fileSha, attemptId: resolved.entry.attemptId });
  return { batch_id: rank, account: preview.account, filename: preview.filename, removed_versions: preview.removed_versions, removed_raw_rows: 0, removed_lines: preview.removed_lines, restored_lines: preview.restored_lines, backup_path: null };
}

export async function loadImportChanges(rank: number): Promise<ImportChanges> {
  const { loaded, id, batch } = await batchOf(rank);
  const change = loaded.fold.changes.get(id)!;
  return { batch_id: rank, account: batch.account, filename: batch.filename, created_at: utcIsoformat(batch.order), ...change };
}

/** From the fold already in memory: no extra Firestore reads. Records look at the same twelve months as the dashboard card. */
export async function loadImportReceipt(ranks: number[]): Promise<ImportReceipt> {
  const { model: m, fold, batchOfRank } = await (await store()).loaded();
  const ids = new Set(ranks.map((rank) => batchOfRank.get(rank)).filter((id): id is string => id !== undefined));
  // A missing batch must not read as "nothing changed".
  if (ids.size !== ranks.length) throw new CloudError("Không tìm thấy lần nhập.", 404);
  const span = { start: `${monthsBack(11)}-01`, end: vietnamToday() };
  const receipt = importReceipt(fold.history, ids, span.start, span.end, new Set(activeAccountCodes(m.settings)));
  return receipt.recordMonth ? confirmRecordMonth(receipt, (await loadAnalytics({ accounts: [], statuses: [], ...span })).trend) : receipt;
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

export const forgetColumnAlias = async (header: string) => commands.forgetColumnAlias((await session()).store, header);

/** `chooseColumns` is asked when a renamed file lacks required columns (after the duplicate check); null cancels the import. */
/**
 * Files picked together, oldest export first, so the newest one wins (oldestFirst). If one cannot be dated they keep
 * the picked order: guessing would put it first or last. Unreadable ones fail at import, wherever they stand.
 */
export async function oldestExportFirst(files: File[]): Promise<File[]> {
  const columnAliases = aliasMap(await commands.loadColumnAliases(await store()));
  const dated: { file: File; key: string; modified: number; name: string; pending: Set<string>; final: Set<string> }[] = [];
  for (const file of files) { // one at a time: each may be 20 MB
    let key = "";
    let progress = { pending: new Set<string>(), final: new Set<string>() };
    try {
      if (file.size <= MAX_UPLOAD_BYTES) {
        const table = await readExport(new Uint8Array(await file.arrayBuffer()));
        const recency = exportRecency(table, columnAliases);
        if (recency === null) return files;
        key = recency;
        progress = lineProgress(table, columnAliases);
      }
    } catch {
      // The import reports why this file cannot be read.
    }
    dated.push({ file, key, modified: file.lastModified, name: file.name, ...progress });
  }
  return oldestFirst(dated).map((item) => item.file);
}

export async function uploadExport(account: string, file: File, chooseColumns?: (plan: ColumnPlan) => Promise<ColumnAlias[] | null>): Promise<UploadResponse> {
  const s = await session();
  const columnAliases = aliasMap(await commands.loadColumnAliases(s.store));
  const outcome = await importFile(s.store, { account, filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()), device: s.device, columnAliases, chooseColumns });
  // The import has landed: a connection lost right after it must not read as a failed upload.
  const loaded = await s.store.loaded().catch(() => null);
  const rank = loaded?.rankOf.get(outcome.batchId);
  // Compaction leaves a file imported again alone (`reimportedAt`); right after such an upload it does not run at all.
  const keptOldPlace = !outcome.duplicate && loaded?.input.batches.some((batch) => batch.id === outcome.batchId && batch.order < Date.now() - COMPACTION_AGE_MS);
  if (!keptOldPlace) void maintainAfterImport(s.store, account, s.device);
  // Only after the import landed, and never for a duplicate: its matches were not read here.
  const saved = outcome.rememberable.length ? await commands.saveColumnAliases(s.store, outcome.rememberable).then(() => true, () => false) : false;
  const remembered = new Set(outcome.rememberable.map((item) => item.header));
  return {
    column_matches: outcome.columnMatches.map(({ header, field, confirmed }) => ({ header, field, status: !confirmed ? "remembered" : saved && remembered.has(header) ? "saved" : "unsaved" })),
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

/** The stored id of a listed sample: unlike its number, the same after every restart. */
export async function sampleKeys() {
  const s = await session();
  return (id: number) => s.ids.uuidOf(id);
}

export async function loadSamples(): Promise<ListResponse<SampleTask>> {
  const s = await session();
  const items = commands.sampleList(s.ids, await s.store.samples());
  return { items, count: items.length };
}

export async function createSamples(input: { account: string; product_names: string[]; deadline_at: string; note?: string; live?: boolean }): Promise<ListResponse<SampleTask>> {
  const s = await session();
  const items = await commands.createSamples(s.store, s.ids, input);
  return { items, count: items.length };
}

export async function updateSample(id: number, changes: Parameters<typeof commands.updateSample>[3]) {
  const s = await session();
  return commands.updateSample(s.store, s.ids, id, changes);
}

export async function restoreSample(task: SampleTask) {
  const s = await session();
  return commands.restoreSample(s.store, s.ids, task);
}

export async function deleteSample(id: number) {
  const s = await session();
  return commands.deleteSample(s.store, s.ids, id);
}
