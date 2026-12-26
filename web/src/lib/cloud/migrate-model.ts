// The migration payload and the rules around it on plain data, no SDK: reading the NDJSON the legacy export (and the
// JSON backup) writes, what a sample document may hold, which settings the cloud still lacks, how rows are compared and
// when a verification report counts as passed. docs/FIRESTORE-ARCHITECTURE.md, "Migration of existing SQLite data".
import { ORDER_COLUMNS, type OrderRow } from "../engine/fold.ts";
import { MAX_COLUMN_ALIASES, readAlias } from "./column-aliases.ts";
import { MAX_DAY_NOTES, readDayNote } from "./day-notes.ts";
import { FUND_KEY, readDreamFund } from "./dream-fund.ts";
import { accountPath, columnAliasPath, dayNotePath, dreamFundPath, prefPath, targetPath, viewPath, type Path } from "./field-paths.ts";
import { CloudError, MAX_NAME_LENGTH, MAX_TEXT_LENGTH } from "./sample-model.ts";
import { ACCOUNT_CODE_RE, MAX_VIEWS, checkMonth, checkTarget, nextOrder, sanitizeViewFilters, validateLayout, type SettingsDoc } from "./settings-model.ts";
import type { EntryStats } from "./entries.ts";
import type { SavedViewRoute } from "../api.ts";

export const PAYLOAD_SCHEMA = 1;

export interface Peers {
  syncPackages: number;
  recentSyncPackages: number;
  lastSyncAt: string | null;
  peerDevices: number;
  pairedPhoneBatches: number;
  recentPairedBatches: number;
  lastPairedAt: string | null;
  pairingEnabled: boolean;
}

export interface Header {
  t: "header";
  schema: number;
  source: "legacy" | "cloud";
  appVersion: string;
  createdAt: string;
  device: { id: string | null; name: string | null };
  fingerprint?: string;
  counts: { tombstones?: number; accounts: number; targets: number; views: number; batches: number; rawRows: number; samples: { todo: number; posted: number; total: number } };
  peers?: Peers;
}

export interface AccountLine { t: "account"; code: string; displayName: string; active: boolean; displayOrder: number; createdAt: number | null }
export interface TargetLine { t: "target"; account: string; month: string; value: number; at: number | null }
export interface PrefLine { t: "pref"; values: Record<string, unknown> }
export interface ViewLine { t: "view"; id: string; route: SavedViewRoute; name: string; filters: Record<string, unknown>; isDefault: boolean; createdAt: number | null; updatedAt: number | null }
/** A deletion the legacy database remembers: a sample, an undone import batch or a deleted account. */
export interface TombstoneLine { t: "tombstone"; kind: "sample" | "import_batch" | "account"; id: string; at: number }
export interface SampleLine {
  t: "sample";
  id: string;
  account: string;
  productName: string | null;
  deadlineAt: number | null;
  status: string;
  extended: boolean;
  videoUrl: string | null;
  note: string | null;
  postedAt: number | null;
  createdAt: number | null;
  clientUpdatedAt: number;
}
export interface BatchLine {
  t: "batch";
  id: string;
  account: string;
  fileSha: string;
  filename: string;
  importedAt: number;
  order: number;
  state: "committed";
  uploadedBy: { deviceId: string; label: string | null };
  stats: EntryStats;
  rows: OrderRow[];
}

export interface ParserDrift {
  versionsChecked: number;
  versionsDiffer: number;
  keysDiffer: number;
  keyChanged: number;
  orphanVersions: number;
}

export interface UndoDelta {
  total: number;
  d1: number;
  unexplained: number;
  items: { key: string; legacy: string | null; fold: string | null; d1: boolean }[];
}

/** `fingerprint` is the one the database had when the export ended; the header carries the one from its start. */
export interface Summary { t: "summary"; fingerprint?: string; drift: ParserDrift; undoDelta: UndoDelta }

export interface Payload {
  header: Header;
  accounts: AccountLine[];
  targets: TargetLine[];
  pref: PrefLine | null;
  views: ViewLine[];
  samples: SampleLine[];
  tombstones: TombstoneLine[];
  batches: BatchLine[];
  /** Legacy exports end with the checks only Python can make; a cloud backup has none. */
  summary: Summary | null;
}

const bad = (why: string) => new CloudError(`Dữ liệu chuyển không hợp lệ: ${why}`, 422);

/** Reads the NDJSON of `/api/v1/legacy/export` or of a cloud backup; every line must be known and the header first. */
export function parsePayload(text: string): Payload {
  const payload: Payload = { header: undefined as unknown as Header, accounts: [], targets: [], pref: null, views: [], samples: [], tombstones: [], batches: [], summary: null };
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let item: { t?: string };
    try {
      item = JSON.parse(line);
    } catch {
      throw bad("một dòng không đọc được (tệp bị cắt giữa chừng?)");
    }
    if (item.t === "header") {
      if (payload.header) throw bad("có hai dòng đầu");
      if ((item as Header).schema > PAYLOAD_SCHEMA) throw new CloudError("Dữ liệu chuyển được tạo bởi phiên bản mới hơn. Hãy cập nhật ứng dụng.", 409);
      payload.header = item as Header;
      continue;
    }
    if (!payload.header) throw bad("thiếu dòng đầu");
    if (item.t === "account") payload.accounts.push(item as AccountLine);
    else if (item.t === "target") payload.targets.push(item as TargetLine);
    else if (item.t === "pref") payload.pref = item as PrefLine;
    else if (item.t === "view") payload.views.push(item as ViewLine);
    else if (item.t === "sample") payload.samples.push(item as SampleLine);
    else if (item.t === "tombstone") payload.tombstones.push(item as TombstoneLine);
    else if (item.t === "batch") payload.batches.push(item as BatchLine);
    else if (item.t === "summary") payload.summary = item as Summary;
    else throw bad(`dòng lạ "${String(item.t)}"`);
  }
  if (!payload.header) throw bad("tệp trống");
  const { counts } = payload.header;
  // A cut export would silently migrate part of the data: every count in the header must match what arrived.
  if (payload.batches.length !== counts.batches || payload.samples.length !== counts.samples.total || payload.accounts.length !== counts.accounts || payload.targets.length !== counts.targets || payload.views.length !== counts.views || payload.tombstones.length !== (counts.tombstones ?? 0)) {
    throw bad("số lượng trong tệp không khớp phần đầu (tệp bị cắt?)");
  }
  if (payload.header.source === "legacy") {
    if (!payload.summary) throw bad("thiếu phần tổng kết (tệp bị cắt?)");
    // The header was written before the data was read, the summary after: a different fingerprint means the old database
    // changed while the export ran, so the payload may lack that change and the freeze would hide it.
    if (!payload.header.fingerprint || payload.summary.fingerprint !== payload.header.fingerprint) throw bad("dữ liệu cũ đã thay đổi trong lúc đọc, hãy chạy lại bước chuyển dữ liệu");
  }
  return payload;
}

// ---- gates -----------------------------------------------------------------------------------------

/** Why the opt-in screen blocks until the user confirms that every other device runs the cloud release; empty when it need not. */
export function peerReasons(peers: Peers | undefined): string[] {
  if (!peers) return [];
  const reasons: string[] = [];
  if (peers.syncPackages > 0) reasons.push(`Máy này đã trao đổi ${peers.syncPackages} gói đồng bộ với thiết bị khác${peers.lastSyncAt ? ` (gần nhất ${peers.lastSyncAt.slice(0, 10)})` : ""}.`);
  if (peers.recentPairedBatches > 0) reasons.push(`${peers.recentPairedBatches} lần nhập gần đây đến từ điện thoại đã ghép cặp.`);
  if (peers.pairingEnabled) reasons.push("Đang bật ghép cặp điện thoại.");
  return reasons;
}

export const driftIsZero = (drift: ParserDrift) => drift.versionsDiffer === 0 && drift.keyChanged === 0 && drift.orphanVersions === 0;

// ---- samples ---------------------------------------------------------------------------------------

const clip = (text: string, max: number) => [...text].slice(0, max).join("");
const length = (text: string) => [...text].length;

export type SampleCut = "productName" | "note" | "videoUrl";

/**
 * A sample as the rules accept it. A link the rules would refuse (not http or https, or too long to stay a link) moves into
 * the note; that is listed in `adjusted` and loses nothing. Text over a cap would lose something: it is listed in `cuts` and
 * only cut when `acceptCut` says the user saw the full text and agreed. The link itself is never cut: one that cannot fit
 * anywhere keeps the sample `blocked` even then.
 */
export function sampleFields(line: SampleLine, acceptCut = false): { fields: Record<string, unknown>; adjusted: string[]; cuts: SampleCut[]; blocked: boolean } {
  const adjusted: string[] = [];
  const cuts: SampleCut[] = [];
  const name = (line.productName ?? "").trim();
  let productName = name;
  if (length(name) > MAX_NAME_LENGTH) {
    cuts.push("productName");
    if (acceptCut) productName = clip(name, MAX_NAME_LENGTH);
  }
  let note = (line.note ?? "").trim();
  let videoUrl = (line.videoUrl ?? "").trim();
  if (videoUrl && (!/^https?:\/\//i.test(videoUrl) || length(videoUrl) > MAX_TEXT_LENGTH)) {
    const link = videoUrl;
    videoUrl = "";
    adjusted.push("videoUrl");
    const room = MAX_TEXT_LENGTH - length(link) - 1; // what is left for the note beside the link
    if (room < 0) cuts.push("videoUrl");
    else if (length(note) > room) {
      cuts.push("note");
      if (acceptCut) note = clip(note, room);
    }
    note = [note, link].filter(Boolean).join(" ");
  } else if (length(note) > MAX_TEXT_LENGTH) {
    cuts.push("note");
    if (acceptCut) note = clip(note, MAX_TEXT_LENGTH);
  }
  if (!productName && line.status !== "deleted") productName = "(không tên)";
  const fields: Record<string, unknown> = {
    account: line.account,
    productName,
    status: line.status === "posted" || line.status === "deleted" ? line.status : "todo",
    extended: Boolean(line.extended),
    videoUrl: videoUrl || null,
    note: note || null,
    postedAt: line.status === "posted" ? line.postedAt : null,
  };
  if (line.deadlineAt !== null) fields.deadlineAt = line.deadlineAt;
  if (line.createdAt !== null) fields.createdAt = line.createdAt;
  return { fields, adjusted, cuts, blocked: cuts.includes("videoUrl") };
}

export const SAMPLE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Sample tombstones by id: the time the legacy app deleted the sample. */
export const sampleTombstones = (payload: Pick<Payload, "tombstones">) =>
  new Map(payload.tombstones.filter((item) => item.kind === "sample").map((item) => [item.id, item.at] as const));

/** What a restore leaves alone on purpose, and how to get each back; empty when it brought everything. */
export function restoreGaps(undone: readonly string[], deletedSamples: number): string[] {
  return [
    ...(undone.length ? [`${undone.length} lần nhập đã hoàn tác trên đám mây nên không được khôi phục (${undone.join(", ")}). Muốn lấy lại, hãy nhập lại đúng tệp đó ở trang Nhập dữ liệu.`] : []),
    ...(deletedSamples ? [`${deletedSamples} mẫu đã xoá trên đám mây nên vẫn là đã xoá. Muốn có lại, hãy thêm lại mẫu ở trang Hàng mẫu.`] : []),
  ];
}

/** Whether a deletion is newer than the sample's own last edit, so the migrated copy is a tombstone. */
export const deletedAfterEdit = (line: SampleLine, deletedAt: number | undefined) => deletedAt !== undefined && deletedAt >= line.clientUpdatedAt;

export interface SampleCutItem { id: string; account: string; productName: string; note: string; videoUrl: string; fields: SampleCut[]; blocked: boolean }

/** The samples whose text would lose something on the way to the cloud, with their full text for the user to read. */
export function findCuts(payload: Pick<Payload, "samples" | "tombstones">): SampleCutItem[] {
  const deleted = sampleTombstones(payload);
  const found: SampleCutItem[] = [];
  for (const line of payload.samples) {
    if (deletedAfterEdit(line, deleted.get(line.id))) continue;
    const { cuts, blocked } = sampleFields(line);
    if (cuts.length) found.push({ id: line.id, account: line.account, productName: line.productName ?? "", note: line.note ?? "", videoUrl: line.videoUrl ?? "", fields: cuts, blocked });
  }
  return found;
}

// ---- settings --------------------------------------------------------------------------------------

export interface SettingsPlan {
  writes: [Path, unknown][];
  added: { accounts: number; targets: number; prefs: number; views: number };
  /** Values the legacy app edited after the cloud's copy: the legacy value replaces it (last edit wins). */
  updated: { targets: number; prefs: number; views: number };
  /** One entry per planned change, for the re-read check. */
  changed: string[];
  /** Legacy items the cloud cannot hold; they block the freeze. */
  skipped: string[];
  /** Items where the cloud holds a different value that is newer or as new: kept, listed so nothing differs unseen. */
  conflicts: string[];
}

/** Preferences that hold many entries, each saved on its own path with its own `at`, which `prefs.updated_at` does not follow. `read` returns an entry without its `at`, null when it is malformed. */
const PREF_ENTRIES: Record<string, { max: number; path: (key: string) => Path; read: (key: string, item: unknown) => object | null }> = {
  dream_fund: { max: 1, path: dreamFundPath, read: (key, item) => (key === FUND_KEY ? readDreamFund(item) : null) },
  column_aliases: { max: MAX_COLUMN_ALIASES, path: columnAliasPath, read: readAlias },
  day_notes: { max: MAX_DAY_NOTES, path: dayNotePath, read: (day, item) => { const note = readDayNote(day, item); return note && { text: note.text }; } },
};
const entriesOf = (map: unknown) => (typeof map === "object" && map !== null && !Array.isArray(map) ? Object.entries(map as Record<string, unknown>) : null);
const editedAt = (item: unknown) => Number((item as { at?: unknown } | null | undefined)?.at) || 0;

const epoch = (value: unknown) => (typeof value === "string" ? Date.parse(value) || 0 : 0);

/**
 * What to write so the cloud settings hold the legacy ones. Per item the later edit wins: a target month compares the legacy
 * `sync_updated_at` with the cloud `at`, preferences compare `updated_at` (notes and column matches their own `at`, one by one), a view (same route and name) compares `updatedAt`.
 * An equal or newer cloud value is kept and listed. Accounts are never changed: a different name is listed.
 */
export function planSettings(cloud: SettingsDoc, payload: Pick<Payload, "accounts" | "targets" | "pref" | "views">, referencedAccounts: readonly string[], nowMs: number, randomId: () => string, deletedAccounts: ReadonlySet<string> = new Set()): SettingsPlan {
  const writes: [Path, unknown][] = [];
  const skipped: string[] = [];
  const conflicts: string[] = [];
  const changed: string[] = [];
  const added = { accounts: 0, targets: 0, prefs: 0, views: 0 };
  const updated = { targets: 0, prefs: 0, views: 0 };
  const known: Record<string, { displayName?: string; displayOrder: number; active?: boolean }> = { ...(cloud.accounts ?? {}) };
  const addAccount = (code: string, account: { displayName: string; displayOrder: number; active: boolean; createdAt: number }) => {
    known[code] = account;
    writes.push([accountPath(code), account]);
    changed.push(`account ${code}`);
    added.accounts++;
  };
  for (const line of payload.accounts) {
    const have = known[line.code];
    if (have) {
      const name = line.displayName || line.code;
      if (have.displayName !== name || have.active !== line.active) conflicts.push(`account ${line.code}: giữ "${have.displayName}"${have.active === false ? " (đã tắt)" : ""}, bản cũ là "${name}"${line.active ? "" : " (đã tắt)"}`);
      continue;
    }
    if (!ACCOUNT_CODE_RE.test(line.code)) {
      skipped.push(`account ${line.code}`);
      continue;
    }
    addAccount(line.code, { displayName: line.displayName || line.code, displayOrder: line.displayOrder, active: line.active, createdAt: line.createdAt ?? nowMs });
  }
  for (const code of referencedAccounts) {
    // A batch or sample of an account the list does not name: the account is created so its data is reachable.
    if (!known[code] && ACCOUNT_CODE_RE.test(code)) addAccount(code, { displayName: code, displayOrder: nextOrder(known as never), active: true, createdAt: nowMs });
  }
  for (const code of deletedAccounts) if (known[code]) conflicts.push(`account ${code}: đã xoá trên máy cũ nhưng còn trên đám mây`);
  for (const line of payload.targets) {
    if (typeof line.account !== "string" || !ACCOUNT_CODE_RE.test(line.account)) {
      throw new CloudError("Mã tài khoản mục tiêu trong bản sao lưu không hợp lệ.");
    }
    try {
      checkMonth(line.month);
      checkTarget(line.value);
    } catch {
      skipped.push(`target ${line.account} ${line.month}`);
      continue;
    }
    if (line.account !== "ALL" && !Object.hasOwn(known, line.account)) {
      skipped.push(`target ${line.account} ${line.month}`);
      continue;
    }
    const have = cloud.targets?.[line.account]?.[line.month];
    const at = line.at ?? 0;
    if (!have) {
      writes.push([targetPath(line.account, line.month), { value: line.value, at: line.at ?? nowMs }]);
      added.targets++;
    } else if (have.value === line.value) continue;
    else if (at > (have.at ?? 0)) {
      writes.push([targetPath(line.account, line.month), { value: line.value, at }]);
      updated.targets++;
    } else {
      conflicts.push(`target ${line.account} ${line.month}: giữ ${have.value}, bản cũ là ${line.value}`);
      continue;
    }
    changed.push(`target ${line.account} ${line.month}`);
  }
  if (payload.pref) {
    const have = cloud.prefs ?? {};
    const newer = epoch(payload.pref.values.updated_at) > epoch(have.updated_at);
    let wrote = false;
    for (const [name, value] of Object.entries(payload.pref.values)) {
      if (name === "updated_at") continue;
      if (Object.hasOwn(PREF_ENTRIES, name)) {
        const { max, path, read } = PREF_ENTRIES[name];
        const kept = new Map((entriesOf(have[name]) ?? []).filter(([key, item]) => read(key, item)));
        const entries = entriesOf(value);
        if (!entries) skipped.push(`pref ${name}`);
        for (const [key, item] of entries ?? []) {
          const entry = read(key, item);
          const mine = kept.get(key);
          const at = editedAt(item);
          if (!entry || (!mine && kept.size >= max)) {
            skipped.push(`pref ${name} ${key}`);
            continue;
          }
          if (!mine) {
            kept.set(key, item);
            added.prefs++;
          } else if (sameJson(read(key, mine), entry)) continue;
          else if (at > editedAt(mine)) updated.prefs++;
          else {
            conflicts.push(`pref ${name} ${key}: giữ giá trị trên đám mây`);
            continue;
          }
          writes.push([path(key), { ...entry, at: at || nowMs }]);
          changed.push(`pref ${name} ${key}`);
        }
        continue;
      }
      try {
        if (name === "dashboard_layout") validateLayout(value);
        else if (name === "theme" && !["system", "light", "dark"].includes(value as string)) throw new Error("theme");
      } catch {
        skipped.push(`pref ${name}`);
        continue;
      }
      if (have[name] === undefined) added.prefs++;
      else if (sameJson(have[name], value)) continue;
      else if (newer) updated.prefs++;
      else {
        conflicts.push(`pref ${name}: giữ giá trị trên đám mây`);
        continue;
      }
      writes.push([prefPath(name), value]);
      changed.push(`pref ${name}`);
      wrote = true;
    }
    if (wrote && payload.pref.values.updated_at && (have.updated_at === undefined || newer)) writes.push([prefPath("updated_at"), payload.pref.values.updated_at]);
  }
  const views = { ...(cloud.views ?? {}) };
  const defaults = new Set(Object.values(views).filter((view) => view.isDefault).map((view) => view.route));
  for (const line of payload.views) {
    const filters = sanitizeViewFilters(line.route, line.filters ?? {}, false);
    const match = Object.entries(views).find(([, view]) => view.route === line.route && view.name === line.name);
    if (match) {
      const [id, view] = match;
      if (sameJson(view.filters, filters)) continue;
      if ((line.updatedAt ?? 0) > (view.updatedAt ?? 0)) {
        writes.push([viewPath(id), { ...view, filters, updatedAt: line.updatedAt }]);
        updated.views++;
        changed.push(`view ${line.name}`);
      } else conflicts.push(`view ${line.name}: giữ bộ lọc trên đám mây`);
      continue;
    }
    if (Object.keys(views).length >= MAX_VIEWS) {
      skipped.push(`view ${line.name}`);
      continue;
    }
    let id = line.id;
    while (views[id]) id = randomId();
    const isDefault = line.isDefault && !defaults.has(line.route);
    const view = { route: line.route, name: line.name, filters, isDefault, createdAt: line.createdAt ?? nowMs, updatedAt: line.updatedAt ?? nowMs };
    views[id] = view;
    if (isDefault) defaults.add(line.route);
    writes.push([viewPath(id), view]);
    changed.push(`view ${line.name}`);
    added.views++;
  }
  return { writes, added, updated, changed, skipped, conflicts };
}

// ---- comparison ------------------------------------------------------------------------------------

/** The first difference between exported rows and the rows decoded from the cloud, or null when they are the same list. */
export function firstRowDifference(expected: readonly OrderRow[], actual: readonly OrderRow[]): string | null {
  if (expected.length !== actual.length) return `${expected.length} dòng đã xuất, ${actual.length} dòng trên đám mây`;
  for (let i = 0; i < expected.length; i++) {
    for (const name of ORDER_COLUMNS) {
      if (expected[i][name] !== actual[i][name]) return `dòng ${i + 1}, cột ${name}: ${String(expected[i][name])} khác ${String(actual[i][name])}`;
    }
  }
  return null;
}

export interface MonthTotals { currentRows: number; gmv: number; commission: number; finalReceived: number }

/** Current rows per order month ("none" when a row has no order date), the figures a run reports per account. */
export function monthTotals(rows: readonly OrderRow[]): Record<string, MonthTotals> {
  const months: Record<string, MonthTotals> = {};
  for (const row of rows) {
    const entry = (months[row.order_date?.slice(0, 7) ?? "none"] ??= { currentRows: 0, gmv: 0, commission: 0, finalReceived: 0 });
    entry.currentRows++;
    entry.gmv += row.gmv;
    entry.commission += row.estimated_commission;
    entry.finalReceived += row.final_received ?? 0;
  }
  return months;
}

/** JSON equality that ignores key order (Python and the engine do not agree on it) and reads 5 and 5.0 alike. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)); // sums differ in the last bits with the order of addition
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => sameJson(item, b[i]));
  if (a && b && typeof a === "object" && typeof b === "object") {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every((key) => sameJson((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
  }
  return a === b;
}

// ---- the report ------------------------------------------------------------------------------------

export interface MigrationReport {
  source: string;
  counts: {
    batches: { exported: number; uploaded: number; alreadyThere: number; repaired: number; blocked: string[] };
    rows: number;
    samples: {
      before: { todo: number; posted: number };
      after: { todo: number; posted: number; deleted: number };
      created: number;
      updated: number;
      kept: number;
      /** Samples that became deleted because the legacy app had deleted them after their last edit. */
      deleted: number;
      missing: string[];
      /** Links that moved into the note: nothing lost, listed for the user. */
      adjusted: number;
      /** "id: field" where the cloud differs from the export although its copy is not newer; blocks. */
      differences: string[];
      /** Ids whose cloud copy is newer or deleted, so the cloud version stayed; informational. */
      keptCloud: string[];
      /** Samples whose text is over a cap; `accepted` says the user agreed to the cut. */
      cuts: { id: string; account: string; productName: string; fields: SampleCut[]; accepted: boolean; blocked: boolean }[];
    };
    settings: SettingsPlan["added"] & { updated: SettingsPlan["updated"]; skipped: string[]; conflicts: string[] };
  };
  parserDrift: ParserDrift & { acknowledged: boolean };
  engine: {
    batchesChecked: number;
    batchDifferences: { id: string; filename: string; detail: string }[];
    /** Parts that could not be compared at all (compacted history). */
    skipped: string[];
    /** Batches the user undid in the cloud: not compared, informational. */
    undone: string[];
    /** Batches the legacy app undid that the cloud still holds committed; blocks. */
    tombstoned: string[];
  };
  undoDelta: { total: number; d1: number; unexplained: number; keys: string[] };
  /** Account -> order month -> what the cloud history holds once folded. */
  totals: Record<string, Record<string, MonthTotals>>;
}

/** What stops a verified migration from counting as finished. Empty means every report passed. */
export function problems(report: MigrationReport): string[] {
  const found: string[] = [];
  if (report.counts.batches.blocked.length) found.push(`${report.counts.batches.blocked.length} lần nhập không tải lên được.`);
  if (report.counts.samples.missing.length) found.push(`${report.counts.samples.missing.length} hàng mẫu chưa có trên đám mây.`);
  const { cuts, differences } = report.counts.samples;
  if (cuts.some((cut) => cut.blocked)) found.push(`${cuts.filter((cut) => cut.blocked).length} hàng mẫu có liên kết quá dài để lưu.`);
  if (cuts.some((cut) => !cut.accepted && !cut.blocked)) found.push(`${cuts.filter((cut) => !cut.accepted && !cut.blocked).length} hàng mẫu có chữ dài hơn giới hạn và chưa được xác nhận cắt bớt.`);
  if (differences.length) found.push(`${differences.length} chỗ trong hàng mẫu trên đám mây khác dữ liệu đã xuất.`);
  if (report.counts.settings.skipped.length) found.push(`${report.counts.settings.skipped.length} mục cài đặt không chuyển được.`);
  if (report.engine.tombstoned.length) found.push(`${report.engine.tombstoned.length} lần nhập đã hoàn tác trên máy cũ vẫn còn trên đám mây. Hãy hoàn tác chúng trên đám mây rồi chuyển lại.`);
  if (report.source === "legacy" && report.engine.skipped.length) found.push(`${report.engine.skipped.length} phần chưa đối chiếu được với dữ liệu cũ.`);
  if (!driftIsZero(report.parserDrift) && !report.parserDrift.acknowledged) found.push("Có khác biệt do bộ đọc dữ liệu mới và chưa được xác nhận.");
  if (report.engine.batchDifferences.length) found.push(`${report.engine.batchDifferences.length} lần nhập trên đám mây khác dữ liệu đã xuất.`);
  if (report.undoDelta.unexplained > 0) found.push(`${report.undoDelta.unexplained} dòng đơn khác kết quả cũ mà không do hoàn tác.`);
  return found;
}
