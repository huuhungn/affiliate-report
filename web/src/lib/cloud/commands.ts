// Writes of everything except imports: accounts, targets, preferences, saved views and samples. Settings are one
// document edited field by field (`setMergedFields`), samples one document each with last-writer-wins on `clientUpdatedAt`.
import { Timestamp, deleteField, getDocFromServer, serverTimestamp, waitForPendingWrites } from "firebase/firestore";
import type { ColumnAlias } from "../engine/parser.ts";
import type { AccountItem, SavedReportView, SavedViewRoute, TargetRow, UiPreferences } from "../api.ts";
import { LIVE_URL, type SampleTask } from "../samples.ts";
import { aliasKey, aliasWrites, overflowHeaders, storedAliases } from "./column-aliases.ts";
import { dayNoteWrite, isDay, storedDayNotes } from "./day-notes.ts";
import { dreamFundWrite, storedDreamFund, FUND_KEY, type DreamFund } from "./dream-fund.ts";
import { liveReminderWrite, missingLiveReminders, storedLiveReminders } from "./live-reminders.ts";
import { accountPath, columnAliasPath, dayNotePath, dreamFundPath, targetPath, prefPath, viewPath, type Path } from "./field-paths.ts";
import { addNotice } from "./notices.ts";
import { countDoc } from "./meter.ts";
import { DELETED, judge, settingsMatch, type OutboxEntry, type SampleFields, type ServerSample } from "./outbox.ts";
import {
  CloudError,
  MAX_NAMES_PER_REQUEST,
  applyFields,
  cleanName,
  cleanText,
  parseWithOffset,
  sampleUpdate,
  toSampleTask,
  type SampleChanges,
  type SampleDoc,
} from "./sample-model.ts";
import {
  MAX_ACCOUNTS,
  MAX_VIEWS,
  accountItem,
  checkMonth,
  checkTarget,
  cleanDisplayName,
  nextOrder,
  normalizeCode,
  preferences,
  previousMonth,
  routeViews,
  sanitizeViewFilters,
  targetRows,
  storedLayout,
  viewItem,
  type SettingsDoc,
  type StoredView,
} from "./settings-model.ts";
import { SCHEMA, assertKnownSchema } from "./entries.ts";
import { newAttemptId, newSampleId } from "./ids.ts";
import { quotaResetText, type CloudStore } from "./store.ts";
import { createBatch, runTx, setMergedFields, updateFields, type Segments } from "./write.ts";

/** How long an online write may take to be acknowledged before the call returns and the SDK keeps retrying it. */
export const ACK_WAIT_MS = 6000;

const sub = (path: Path, ...more: string[]): Segments => [...path, ...more] as unknown as Segments;
const online = () => typeof navigator === "undefined" || navigator.onLine !== false;

function mapWriteError(error: unknown): CloudError {
  const code = (error as { code?: string })?.code;
  if (code === "permission-denied") return new CloudError("Máy chủ từ chối thay đổi này. Có thể dữ liệu đã được sửa muộn hơn ở thiết bị khác hoặc email chưa được cấp quyền.", 403);
  if (code === "resource-exhausted") return new CloudError(`Đã dùng hết hạn mức ghi miễn phí trong ngày. Hạn mức làm mới lúc ${quotaResetText(Date.now())} giờ Việt Nam.`, 429);
  if (code === "unavailable" || code === "deadline-exceeded") return new CloudError("Không kết nối được tới máy chủ. Thay đổi được giữ lại và sẽ gửi khi có mạng.", 503);
  return error instanceof CloudError ? error : new CloudError((error as Error)?.message || "Không lưu được thay đổi.", 500);
}

/**
 * Waits for the server to take a write while online, so a refusal reaches the caller. Offline (or past ACK_WAIT_MS) it
 * returns at once, the SDK keeps the write queued, and a later refusal is `onLateFailure`'s to report.
 */
async function acknowledged(write: Promise<void>, onLateFailure: (error: CloudError) => void): Promise<void> {
  const mapped = write.catch((error) => {
    throw mapWriteError(error);
  });
  if (!online()) {
    mapped.catch(onLateFailure);
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), ACK_WAIT_MS);
  });
  try {
    if ((await Promise.race([mapped.then(() => "done" as const), timeout])) === "late") mapped.catch(onLateFailure);
  } finally {
    clearTimeout(timer);
  }
}

/** Builds `{a: {b: v}}` out of field paths and values, for `setMergedFields`. */
export function nest(writes: readonly (readonly [Path, unknown])[]): Record<string, unknown> {
  const root: Record<string, unknown> = Object.create(null);
  for (const [path, value] of writes) {
    if (!path.length || path.some((segment) => ["__proto__", "constructor", "prototype"].includes(segment))) {
      throw new CloudError("Đường dẫn dữ liệu không hợp lệ.");
    }
    let at = root;
    path.slice(0, -1).forEach((segment) => {
      if (!Object.hasOwn(at, segment)) at[segment] = Object.create(null);
      at = at[segment] as Record<string, unknown>;
    });
    at[path[path.length - 1]] = value;
  }
  return root;
}

const transient = (error: unknown) => ["unavailable", "deadline-exceeded"].includes((error as { code?: string })?.code ?? "");
const settingsNotice = (error: CloudError) => addNotice({ id: "settings", tone: "danger", text: error.message });

/** Sends one settings write and keeps a journal copy until the server settles it, so a restart can still check it. */
async function journaled(store: CloudStore, writes: readonly (readonly [Path, unknown])[], send: () => Promise<void>) {
  const id = newAttemptId();
  store.journal.put({ id, writes: writes.map(([path, value]) => [[...path], value]) });
  const write = send();
  write.then(() => store.journal.ack(id), (error) => (transient(error) ? undefined : store.journal.ack(id)));
  await acknowledged(write, settingsNotice);
}

async function editSettings(store: CloudStore, writes: readonly (readonly [Path, unknown])[]) {
  const all = [...writes, [["schema"], SCHEMA] as const];
  await journaled(store, all, () => setMergedFields(store.refs.settings, nest(all), all.map(([path]) => path as Segments)));
}

/**
 * A bulk or overwriting settings edit: it is decided on what the server holds now, so it needs the network and is never
 * queued, where replaying it later would undo newer edits.
 */
async function editSettingsOnline<T>(store: CloudStore, action: string, plan: (settings: SettingsDoc) => { writes: readonly (readonly [Path, unknown])[]; result: T }): Promise<T> {
  const offline = new CloudError(`${action} cần có mạng. Hãy kiểm tra kết nối rồi thử lại.`, 503);
  if (!online()) throw offline;
  const result = await runTx(store.db, async (tx) => {
    const data = (await tx.get(store.refs.settings)).data() as SettingsDoc | undefined;
    assertKnownSchema(data);
    const planned = plan(data ?? {});
    if (planned.writes.length) tx.updateFields(store.refs.settings, [...planned.writes, [["schema"], SCHEMA] as const].map(([path, value]) => [path as Segments, value] as const));
    return planned.result;
  }).catch((error) => {
    throw transient(error) ? offline : mapWriteError(error);
  });
  // The page reloads from the cache right after, and a transaction does not write there.
  await getDocFromServer(store.refs.settings).then((snap) => countDoc("settings", snap), () => undefined);
  return result;
}

// ---- accounts ------------------------------------------------------------------------------------

export async function createAccount(store: CloudStore, changes: { code: string; display_name: string; display_order?: number | null }): Promise<AccountItem> {
  const settings = await store.settings();
  const code = normalizeCode(changes.code);
  if (settings.accounts?.[code]) throw new CloudError("Account đã tồn tại.", 409);
  if (Object.keys(settings.accounts ?? {}).length >= MAX_ACCOUNTS) throw new CloudError(`Chỉ lưu được tối đa ${MAX_ACCOUNTS} account.`, 409);
  const account = {
    displayName: cleanDisplayName(changes.display_name, code),
    displayOrder: changes.display_order == null ? nextOrder(settings.accounts ?? {}) : Math.trunc(changes.display_order),
    active: true,
    createdAt: Date.now(),
  };
  await editSettings(store, [[accountPath(code), account]]);
  return accountItem(code, account);
}

export async function updateAccount(store: CloudStore, rawCode: string, changes: { display_name?: string; display_order?: number | null; active?: boolean }): Promise<AccountItem> {
  const settings = await store.settings();
  const code = normalizeCode(rawCode);
  const current = settings.accounts?.[code];
  if (!current) throw new CloudError("Không tìm thấy account.", 404);
  const next = { ...current };
  const writes: [Path, unknown][] = [];
  if (changes.display_name != null) writes.push([sub(accountPath(code), "displayName"), (next.displayName = cleanDisplayName(changes.display_name, code))]);
  if (changes.active != null) writes.push([sub(accountPath(code), "active"), (next.active = Boolean(changes.active))]);
  if (changes.display_order != null) writes.push([sub(accountPath(code), "displayOrder"), (next.displayOrder = Math.trunc(changes.display_order))]);
  if (writes.length) await editSettings(store, writes);
  return accountItem(code, next);
}

// ---- targets -------------------------------------------------------------------------------------

export async function saveTarget(store: CloudStore, rawAccount: string, month: string, value: number): Promise<TargetRow> {
  const settings = await store.settings();
  const account = rawAccount.trim().toUpperCase();
  if (account !== "ALL" && !settings.accounts?.[account]) throw new CloudError("Account access denied", 403);
  checkMonth(month);
  checkTarget(value);
  await editSettings(store, [[targetPath(account, month), { value, at: Date.now() }]]);
  return { account, month, daily_target_commission: value };
}

/** Removes one KPI, so the month reads "no KPI" again instead of a target of zero. */
export async function deleteTarget(store: CloudStore, rawAccount: string, month: string) {
  const settings = await store.settings();
  const account = rawAccount.trim().toUpperCase();
  checkMonth(month);
  if (!settings.targets?.[account]?.[month]) return { deleted: false };
  const path = targetPath(account, month);
  await journaled(store, [[path, DELETED]], () => updateFields(store.refs.settings, [[path, deleteField()]]));
  return { deleted: true };
}

export async function copyPreviousTargets(store: CloudStore, month: string) {
  checkMonth(month);
  const from = previousMonth(month);
  return editSettingsOnline(store, "Chép KPI", (settings) => {
    const targets = settings.targets ?? {};
    const source = Object.keys(targets).filter((account) => (account === "ALL" || settings.accounts?.[account]) && targets[account][from]).sort();
    const kept = source.filter((account) => targets[account][month]);
    const copied = source.filter((account) => !targets[account][month]);
    return {
      writes: copied.map((account) => [targetPath(account, month), { value: targets[account][from].value, at: Date.now() }] as const),
      result: { month, from_month: from, copied: copied.map((account) => ({ account, daily_target_commission: Math.trunc(targets[account][from].value) })), kept },
    };
  });
}

export const listTargets = async (store: CloudStore, month: string, accounts?: string[]) => {
  const items = targetRows(await store.settings(), month, accounts);
  return { items, count: items.length };
};

// ---- preferences and saved views -----------------------------------------------------------------

export async function savePreferences(store: CloudStore, changes: Partial<Pick<UiPreferences, "theme" | "sidebar_collapsed" | "dashboard_layout">>): Promise<UiPreferences> {
  const settings = await store.settings();
  const writes: [Path, unknown][] = [];
  const merged: Record<string, unknown> = { ...settings.prefs };
  if (changes.theme !== undefined) {
    if (!["system", "light", "dark"].includes(changes.theme)) throw new CloudError("theme phải là system, light hoặc dark.");
    merged.theme = changes.theme;
  }
  if (changes.sidebar_collapsed !== undefined) merged.sidebar_collapsed = Boolean(changes.sidebar_collapsed);
  if (changes.dashboard_layout !== undefined) {
    Object.assign(merged, storedLayout(changes.dashboard_layout));
    writes.push([prefPath("streak_widget"), merged.streak_widget]);
  }
  for (const name of ["theme", "sidebar_collapsed", "dashboard_layout"]) if (name in changes) writes.push([prefPath(name), merged[name]]);
  if (writes.length) {
    merged.updated_at = new Date().toISOString().slice(0, 19) + "Z";
    writes.push([prefPath("updated_at"), merged.updated_at]);
    await editSettings(store, writes);
  }
  return preferences({ ...settings, prefs: merged });
}

export const loadPreferences = async (store: CloudStore) => preferences(await store.settings());

// ---- remembered column matches -------------------------------------------------------------------

export const loadColumnAliases = async (store: CloudStore) => storedAliases(await store.settings());

/** Remembers the matches the user confirmed, one field path each; a header matched again replaces its entry. */
export async function saveColumnAliases(store: CloudStore, added: readonly ColumnAlias[]): Promise<void> {
  if (!added.length) return;
  const overflow = overflowHeaders(await loadColumnAliases(store), added);
  await editSettings(store, aliasWrites(added, Date.now()));
  for (const header of overflow) await forgetColumnAlias(store, header);
}

/** Removes one match with its own `deleteField`, so a replayed save of another match cannot bring it back. */
export async function forgetColumnAlias(store: CloudStore, header: string): Promise<void> {
  const path = columnAliasPath(aliasKey(header));
  await journaled(store, [[path, DELETED]], () => updateFields(store.refs.settings, [[path, deleteField()]]));
}

// ---- notes on days of the trend chart ------------------------------------------------------------

export const loadDayNotes = async (store: CloudStore) => storedDayNotes(await store.settings());

/** One note per day: saving a day again replaces its text. */
export async function saveDayNote(store: CloudStore, day: string, text: string): Promise<void> {
  await editSettings(store, [dayNoteWrite(await store.settings(), day, text, Date.now())]);
}

export async function deleteDayNote(store: CloudStore, day: string): Promise<void> {
  if (!isDay(day)) throw new CloudError("Chọn một ngày hợp lệ.");
  const path = dayNotePath(day);
  await journaled(store, [[path, DELETED]], () => updateFields(store.refs.settings, [[path, deleteField()]]));
}

// ---- the dream fund of the race page --------------------------------------------------------------

export const loadDreamFund = async (store: CloudStore) => storedDreamFund(await store.settings());

export async function saveDreamFund(store: CloudStore, fund: DreamFund): Promise<void> {
  await editSettings(store, [dreamFundWrite(fund, Date.now(), await loadDreamFund(store))]);
}

export async function deleteDreamFund(store: CloudStore): Promise<void> {
  const path = dreamFundPath(FUND_KEY);
  await journaled(store, [[path, DELETED]], () => updateFields(store.refs.settings, [[path, deleteField()]]));
}

// ---- the daily LIVE reminders -----------------------------------------------------------------------

export const loadLiveReminders = async (store: CloudStore) => storedLiveReminders(await store.settings());

/** `hour` null switches the reminder off on every phone. */
export async function saveLiveReminder(store: CloudStore, account: string, hour: number | null): Promise<void> {
  await editSettings(store, [liveReminderWrite(account, hour)]);
}

/**
 * Sends up what a phone had before the reminders were kept here. Decided on what the server holds: this phone's copy can
 * be older than an hour moved, or a reminder switched off, on another one.
 */
export async function addLiveReminders(store: CloudStore, own: readonly { account: string; hour: number }[]): Promise<void> {
  if (!missingLiveReminders(await store.settings(), own).length) return;
  await editSettingsOnline(store, "Lưu lịch nhắc LIVE", (settings) => ({ writes: missingLiveReminders(settings, own), result: undefined }));
}

export async function loadViews(store: CloudStore, route: SavedViewRoute) {
  const items = routeViews(await store.settings(), route);
  return { items, count: items.length };
}

const duplicateName = (settings: SettingsDoc, route: SavedViewRoute, name: string, except?: string) =>
  Object.entries(settings.views ?? {}).some(([id, view]) => id !== except && view.route === route && view.name === name);

/** Makes `id` the route's only default: every other default of the route is cleared in the same write. */
const clearDefaults = (settings: SettingsDoc, route: SavedViewRoute, except: string): [Path, unknown][] =>
  Object.entries(settings.views ?? {})
    .filter(([id, view]) => id !== except && view.route === route && view.isDefault)
    .map(([id]) => [sub(viewPath(id), "isDefault"), false]);

export async function createView(store: CloudStore, changes: { route: SavedViewRoute; name: string; filters: Record<string, unknown>; is_default?: boolean }): Promise<SavedReportView> {
  const settings = await store.settings();
  const name = (changes.name ?? "").trim();
  if (!name) throw new CloudError("Tên chế độ xem là bắt buộc.");
  if (!["dashboard", "analytics", "orders"].includes(changes.route)) throw new CloudError("route không hợp lệ.");
  const filters = sanitizeViewFilters(changes.route, changes.filters ?? {}, true);
  if (duplicateName(settings, changes.route, name)) throw new CloudError("Tên chế độ xem đã tồn tại.", 409);
  if (Object.keys(settings.views ?? {}).length >= MAX_VIEWS) throw new CloudError(`Chỉ lưu được tối đa ${MAX_VIEWS} chế độ xem.`, 409);
  let id = String(1 + Math.floor(Math.random() * 2_000_000_000));
  while (settings.views?.[id]) id = String(1 + Math.floor(Math.random() * 2_000_000_000));
  const now = Date.now();
  const view: StoredView = { route: changes.route, name, filters, isDefault: Boolean(changes.is_default), createdAt: now, updatedAt: now };
  await editSettings(store, [[viewPath(id), view], ...(view.isDefault ? clearDefaults(settings, changes.route, id) : [])]);
  return viewItem(id, view);
}

export async function updateView(store: CloudStore, viewId: number, changes: { name?: string; filters?: Record<string, unknown>; is_default?: boolean }): Promise<SavedReportView> {
  const id = String(viewId);
  return editSettingsOnline(store, "Ghi đè chế độ xem", (settings) => {
    const current = settings.views?.[id];
    if (!current) throw new CloudError("Không tìm thấy chế độ xem.", 404);
    const next: StoredView = { ...current, updatedAt: Date.now() };
    if (changes.name !== undefined) {
      next.name = changes.name.trim();
      if (!next.name) throw new CloudError("Tên chế độ xem là bắt buộc.");
      if (duplicateName(settings, current.route, next.name, id)) throw new CloudError("Tên chế độ xem đã tồn tại.", 409);
    }
    if (changes.filters !== undefined) next.filters = sanitizeViewFilters(current.route, changes.filters, true);
    if (changes.is_default !== undefined) next.isDefault = Boolean(changes.is_default);
    return { writes: [[viewPath(id), next], ...(next.isDefault ? clearDefaults(settings, current.route, id) : [])], result: viewItem(id, next) };
  });
}

export async function deleteView(store: CloudStore, viewId: number) {
  const settings = await store.settings();
  const id = String(viewId);
  if (!settings.views?.[id]) throw new CloudError("Không tìm thấy chế độ xem.", 404);
  await journaled(store, [[viewPath(id), DELETED]], () => updateFields(store.refs.settings, [[viewPath(id), deleteField()]]));
  return { deleted: true };
}

// ---- samples -------------------------------------------------------------------------------------

const sampleNotice = (store: CloudStore, id: string, reason: string) =>
  addNotice({ id: `sample:${id}`, tone: "danger", text: `Mẫu không được lưu: ${reason}`, onDismiss: () => store.outbox.dismiss(id) });

/** Turns outbox fields (dates in ms) into document values. */
const stored = (name: string, value: unknown) => (["deadlineAt", "postedAt", "createdAt"].includes(name) && typeof value === "number" ? Timestamp.fromMillis(value) : value);

/** The numeric ids the legacy pages use for samples, handed out in order of first sight (stable for the session). */
export class SampleIds {
  private readonly byUuid = new Map<string, number>();
  private readonly byNumber = new Map<number, string>();

  numberOf(uuid: string): number {
    let id = this.byUuid.get(uuid);
    if (id === undefined) {
      id = this.byUuid.size + 1;
      this.byUuid.set(uuid, id);
      this.byNumber.set(id, uuid);
    }
    return id;
  }

  uuidOf(id: number): string | undefined {
    return this.byNumber.get(id);
  }
}

/** Sends the fields of one sample write and keeps the outbox and the notices in step with what the server answers. */
async function writeSample(store: CloudStore, id: string, fields: SampleFields, clientUpdatedAt: number, create: boolean): Promise<void> {
  const rejected = (error: CloudError) => {
    store.outbox.reject(id, error.message);
    sampleNotice(store, id, error.message);
  };
  store.outbox.put(id, fields, clientUpdatedAt);
  const values = Object.entries(fields).map(([name, value]) => [name, stored(name, value)] as const);
  const stamps = [["clientUpdatedAt", Timestamp.fromMillis(clientUpdatedAt)], ["updatedAt", serverTimestamp()]] as const;
  const ref = store.refs.sample(id);
  let write: Promise<void>;
  if (create) {
    const batch = createBatch(store.db);
    batch.setWhole(ref, { schema: SCHEMA, ...Object.fromEntries(values), ...Object.fromEntries(stamps) });
    write = batch.commit();
  } else write = updateFields(ref, [...values, ...stamps].map(([name, value]) => [[name], value] as const));
  write.then(() => store.outbox.ack(id, clientUpdatedAt)).catch(() => undefined);
  try {
    await acknowledged(write, rejected);
  } catch (error) {
    rejected(error as CloudError);
    throw error;
  }
}

export async function createSamples(store: CloudStore, ids: SampleIds, input: { account: string; product_names: string[]; deadline_at: string; note?: string; live?: boolean }, now = Date.now()): Promise<SampleTask[]> {
  const settings = await store.settings();
  if (!settings.accounts?.[input.account]) throw new CloudError("Account access denied", 403);
  const names = input.product_names.filter((name) => name.trim()).map(cleanName);
  if (!names.length) throw new CloudError("Nhập ít nhất một tên sản phẩm.");
  if (names.length > MAX_NAMES_PER_REQUEST) throw new CloudError(`Mỗi lần thêm tối đa ${MAX_NAMES_PER_REQUEST} sản phẩm.`);
  const deadlineAt = parseWithOffset(input.deadline_at);
  const note = cleanText(input.note, "Ghi chú");
  return Promise.all(names.map((productName) => addSample(store, ids, { account: input.account, productName, deadlineAt, status: "todo", extended: false, videoUrl: input.live ? LIVE_URL : null, note, postedAt: null, createdAt: now }, now)));
}

async function addSample(store: CloudStore, ids: SampleIds, fields: SampleFields & { account: string; status: string }, now: number): Promise<SampleTask> {
  const id = newSampleId();
  const task = toSampleTask(ids.numberOf(id), applyFields({ account: fields.account, status: fields.status, clientUpdatedAt: { toMillis: () => now } }, fields));
  await writeSample(store, id, fields, now, true);
  return task;
}

/** Puts a deleted sample back as a new one: the rules freeze a tombstone, so its old id cannot come alive again. */
export async function restoreSample(store: CloudStore, ids: SampleIds, task: SampleTask, now = Date.now()): Promise<SampleTask> {
  const settings = await store.settings();
  if (!settings.accounts?.[task.account]) throw new CloudError("Account access denied", 403);
  const ms = (value: string | null) => (value ? parseWithOffset(value) : null);
  return addSample(store, ids, {
    account: task.account, productName: task.product_name, deadlineAt: ms(task.deadline_at), status: task.status, extended: task.extended,
    videoUrl: task.video_url, note: task.note, postedAt: ms(task.posted_at), createdAt: now,
  }, now);
}

async function editableSample(store: CloudStore, ids: SampleIds, numeric: number) {
  const id = ids.uuidOf(numeric);
  const current = id ? await store.sample(id).catch((error) => {
    throw error instanceof CloudError ? error : new CloudError("Chưa đọc được mẫu này. Hãy kiểm tra kết nối mạng rồi thử lại.", 503);
  }) : undefined;
  if (!id || !current || current.status === "deleted") throw new CloudError("Không tìm thấy mẫu. Có thể mẫu đã bị xoá ở thiết bị khác.", 404);
  return { id, current };
}

/**
 * The stamp of an edit: this device's clock, but always past the copy it edits, because the rules refuse an older one
 * and a slower clock could then change nothing. Strictly past, as the outbox reads an equal stamp as a refusal.
 */
const stampAfter = (current: SampleDoc, now: number) => Math.max(now, (current.clientUpdatedAt?.toMillis() ?? 0) + 1);

export async function updateSample(store: CloudStore, ids: SampleIds, numeric: number, changes: SampleChanges, now = Date.now()): Promise<SampleTask> {
  const { id, current } = await editableSample(store, ids, numeric);
  const settings = await store.settings();
  const fields = sampleUpdate(current, changes, now, new Set(Object.keys(settings.accounts ?? {})));
  if (!Object.keys(fields).length) return toSampleTask(numeric, current);
  await writeSample(store, id, fields, stampAfter(current, now), false);
  return toSampleTask(numeric, applyFields(current, fields));
}

export async function deleteSample(store: CloudStore, ids: SampleIds, numeric: number, now = Date.now()) {
  const { id, current } = await editableSample(store, ids, numeric);
  // A tombstone, never a hard delete: a missing document could be recreated as "todo" by a stale offline write.
  await writeSample(store, id, { status: "deleted" }, stampAfter(current, now), false);
  return { deleted: true };
}

export function sampleList(ids: SampleIds, records: readonly (SampleDoc & { id: string })[]): SampleTask[] {
  return records
    .filter((record) => record.status === "todo" || record.status === "posted")
    .sort((a, b) => (a.deadlineAt?.toMillis() ?? 0) - (b.deadlineAt?.toMillis() ?? 0) || (a.id < b.id ? -1 : 1))
    .map((record) => toSampleTask(ids.numberOf(record.id), record));
}

// ---- outbox after a restart ----------------------------------------------------------------------

/** A settings write the last run left unacknowledged: either the server holds it now, or the user is told it is not there. */
/** Waits for the queued writes; false when some still have no answer after ACK_WAIT_MS. */
const writesAnswered = (store: CloudStore) =>
  Promise.race([waitForPendingWrites(store.db).then(() => true, () => false), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ACK_WAIT_MS))]);

async function reconcileSettings(store: CloudStore): Promise<void> {
  const entries = store.journal.list();
  if (!entries.length || !online()) return;
  const mark = store.journal.added.length;
  if (!(await writesAnswered(store))) return; // still sending: nothing is lost yet, so judge on a later check
  const snap = await getDocFromServer(store.refs.settings).catch(() => null);
  if (!snap) return; // offline again: try on the next start
  countDoc("settings", snap);
  const left = new Set(store.journal.list().map((entry) => entry.id));
  const during = store.journal.added.slice(mark);
  for (const [index, entry] of entries.entries()) {
    if (!left.has(entry.id)) continue; // its own write answered meanwhile, and reported a refusal itself
    if (!settingsMatch(snap.data(), entry, [...entries.slice(index + 1), ...during])) {
      addNotice({
        id: `settings:${entry.id}`,
        tone: "danger",
        text: "Một thay đổi về tài khoản, mục tiêu, chế độ xem đã lưu, ghi chú hoặc tuỳ chọn chưa được lưu lên máy chủ (hoặc đã bị thiết bị khác ghi đè). Hãy kiểm tra lại và làm lại nếu cần.",
      });
    }
    store.journal.ack(entry.id);
  }
}

/**
 * Reconciles at the start of a session and again whenever the connection comes back, until the session ends. Runs never
 * overlap: whatever arrives during one queues a single further run.
 */
export function reconcileOnReconnect(store: CloudStore, events: EventTarget | undefined = globalThis.window): void {
  let running = false;
  let again = false;
  const run = () => {
    if (running) return void (again = true);
    running = true;
    void reconcileOutbox(store).catch(() => undefined).finally(() => {
      running = false;
      const rerun = again && !store.disposed;
      again = false;
      if (rerun) run();
    });
  };
  events?.addEventListener("online", run);
  store.onDispose(() => events?.removeEventListener("online", run));
  run();
}

const PLAIN = ["schema", "clientUpdatedAt", "updatedAt"];

function serverSample(data: Record<string, unknown> | undefined): ServerSample {
  if (!data) return null;
  const fields: SampleFields = {};
  for (const [name, value] of Object.entries(data)) {
    if (PLAIN.includes(name)) continue;
    fields[name] = value && typeof (value as { toMillis?: unknown }).toMillis === "function" ? (value as Timestamp).toMillis() : (value as SampleFields[string]);
  }
  return { status: String(data.status), clientUpdatedAt: (data.clientUpdatedAt as Timestamp | undefined)?.toMillis() ?? 0, fields };
}

/**
 * Compares every sample write still in the outbox with the server once the app is online again: a match clears it, a
 * server that is still behind gets the write again (same clock, so the rules' `>=` accepts it), anything else becomes a
 * notice. Rejected entries from an earlier run are shown again until the user dismisses them.
 */
export async function reconcileOutbox(store: CloudStore): Promise<void> {
  await reconcileSettings(store);
  for (const entry of store.outbox.list().filter((e) => e.status === "rejected")) {
    sampleNotice(store, entry.id, entry.reason ?? "máy chủ từ chối.");
  }
  const pending: OutboxEntry[] = store.outbox.pending();
  if (!pending.length || !online()) return;
  await writesAnswered(store);
  for (const entry of pending) {
    const snap = await getDocFromServer(store.refs.sample(entry.id)).catch(() => null);
    if (!snap) return; // offline again: try on the next start
    countDoc("samples", snap);
    // The wait is long enough for another edit of the same sample: that one is answered by its own write.
    if (store.outbox.pending().find((item) => item.id === entry.id)?.clientUpdatedAt !== entry.clientUpdatedAt) continue;
    const verdict = judge(entry, serverSample(snap.data()));
    if (verdict.kind === "match") store.outbox.ack(entry.id, entry.clientUpdatedAt);
    else if (verdict.kind === "rejected") {
      store.outbox.reject(entry.id, verdict.reason);
      sampleNotice(store, entry.id, verdict.reason);
    } else {
      try {
        await writeSample(store, entry.id, entry.fields, entry.clientUpdatedAt, !snap.exists());
      } catch {
        // writeSample already rejected the entry and raised the notice
      }
    }
  }
}
