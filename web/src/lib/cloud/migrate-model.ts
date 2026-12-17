// The migration payload and the rules around it on plain data, no SDK: reading the NDJSON the legacy export (and the
// JSON backup) writes, what a sample document may hold, which settings the cloud still lacks, how rows are compared and
// when a verification report counts as passed. docs/FIRESTORE-ARCHITECTURE.md, "Migration of existing SQLite data".
import { ORDER_COLUMNS, type OrderRow } from "../engine/fold.ts";
import { accountPath, prefPath, targetPath, viewPath, type Path } from "./field-paths.ts";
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
  counts: { accounts: number; targets: number; views: number; batches: number; rawRows: number; samples: { todo: number; posted: number; total: number } };
  peers?: Peers;
}

export interface AccountLine { t: "account"; code: string; displayName: string; active: boolean; displayOrder: number; createdAt: number | null }
export interface TargetLine { t: "target"; account: string; month: string; value: number; at: number | null }
export interface PrefLine { t: "pref"; values: Record<string, unknown> }
export interface ViewLine { t: "view"; id: string; route: SavedViewRoute; name: string; filters: Record<string, unknown>; isDefault: boolean; createdAt: number | null; updatedAt: number | null }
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

export interface Summary { t: "summary"; drift: ParserDrift; undoDelta: UndoDelta }

export interface Payload {
  header: Header;
  accounts: AccountLine[];
  targets: TargetLine[];
  pref: PrefLine | null;
  views: ViewLine[];
  samples: SampleLine[];
  batches: BatchLine[];
  /** Legacy exports end with the checks only Python can make; a cloud backup has none. */
  summary: Summary | null;
}

const bad = (why: string) => new CloudError(`Dữ liệu chuyển không hợp lệ: ${why}`, 422);

/** Reads the NDJSON of `/api/v1/legacy/export` or of a cloud backup; every line must be known and the header first. */
export function parsePayload(text: string): Payload {
  const payload: Payload = { header: undefined as unknown as Header, accounts: [], targets: [], pref: null, views: [], samples: [], batches: [], summary: null };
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
    else if (item.t === "batch") payload.batches.push(item as BatchLine);
    else if (item.t === "summary") payload.summary = item as Summary;
    else throw bad(`dòng lạ "${String(item.t)}"`);
  }
  if (!payload.header) throw bad("tệp trống");
  const { counts } = payload.header;
  // A cut export would silently migrate part of the data: every count in the header must match what arrived.
  if (payload.batches.length !== counts.batches || payload.samples.length !== counts.samples.total || payload.accounts.length !== counts.accounts || payload.targets.length !== counts.targets || payload.views.length !== counts.views) {
    throw bad("số lượng trong tệp không khớp phần đầu (tệp bị cắt?)");
  }
  if (payload.header.source === "legacy" && !payload.summary) throw bad("thiếu phần tổng kết (tệp bị cắt?)");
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

/**
 * A sample as the rules accept it. Nothing is dropped: a link the rules would refuse (not http or https) moves into the
 * note, text over a cap is cut, and every change is listed so the report can show it.
 */
export function sampleFields(line: SampleLine): { fields: Record<string, unknown>; adjusted: string[] } {
  const adjusted: string[] = [];
  const name = (line.productName ?? "").trim();
  let productName = clip(name, MAX_NAME_LENGTH);
  if (productName !== name) adjusted.push("productName");
  let note = (line.note ?? "").trim();
  let videoUrl = (line.videoUrl ?? "").trim();
  if (videoUrl && (!/^https?:\/\//i.test(videoUrl) || [...videoUrl].length > MAX_TEXT_LENGTH)) {
    note = [note, videoUrl].filter(Boolean).join(" ");
    videoUrl = "";
    adjusted.push("videoUrl");
  }
  if ([...note].length > MAX_TEXT_LENGTH) {
    note = clip(note, MAX_TEXT_LENGTH);
    adjusted.push("note");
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
  return { fields, adjusted };
}

export const SAMPLE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ---- settings --------------------------------------------------------------------------------------

export interface SettingsPlan {
  writes: [Path, unknown][];
  added: { accounts: number; targets: number; prefs: number; views: number };
  skipped: string[];
}

/**
 * The settings fields the cloud still lacks, as field writes. Whatever the cloud already holds stays: an account, a target
 * month, a preference or a view with the same route and name is never replaced by the legacy value.
 */
export function planSettings(cloud: SettingsDoc, payload: Pick<Payload, "accounts" | "targets" | "pref" | "views">, referencedAccounts: readonly string[], nowMs: number, randomId: () => string): SettingsPlan {
  const writes: [Path, unknown][] = [];
  const skipped: string[] = [];
  const added = { accounts: 0, targets: 0, prefs: 0, views: 0 };
  const known: Record<string, { displayOrder: number }> = { ...(cloud.accounts ?? {}) };
  const addAccount = (code: string, account: { displayName: string; displayOrder: number; active: boolean; createdAt: number }) => {
    known[code] = account;
    writes.push([accountPath(code), account]);
    added.accounts++;
  };
  for (const line of payload.accounts) {
    if (known[line.code]) continue;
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
  for (const line of payload.targets) {
    if (cloud.targets?.[line.account]?.[line.month]) continue;
    try {
      checkMonth(line.month);
      checkTarget(line.value);
    } catch {
      skipped.push(`target ${line.account} ${line.month}`);
      continue;
    }
    if (line.account !== "ALL" && !known[line.account]) {
      skipped.push(`target ${line.account} ${line.month}`);
      continue;
    }
    writes.push([targetPath(line.account, line.month), { value: line.value, at: line.at ?? nowMs }]);
    added.targets++;
  }
  if (payload.pref) {
    const have = cloud.prefs ?? {};
    let any = false;
    for (const [name, value] of Object.entries(payload.pref.values)) {
      if (name === "updated_at" || have[name] !== undefined) continue;
      try {
        if (name === "dashboard_layout") validateLayout(value);
        else if (name === "theme" && !["system", "light", "dark"].includes(value as string)) throw new Error("theme");
      } catch {
        skipped.push(`pref ${name}`);
        continue;
      }
      writes.push([prefPath(name), value]);
      added.prefs++;
      any = true;
    }
    if (any && have.updated_at === undefined && payload.pref.values.updated_at) writes.push([prefPath("updated_at"), payload.pref.values.updated_at]);
  }
  const views = { ...(cloud.views ?? {}) };
  const defaults = new Set(Object.values(views).filter((view) => view.isDefault).map((view) => view.route));
  for (const line of payload.views) {
    if (Object.values(views).some((view) => view.route === line.route && view.name === line.name)) continue; // the cloud has this view
    if (Object.keys(views).length >= MAX_VIEWS) {
      skipped.push(`view ${line.name}`);
      continue;
    }
    let id = line.id;
    while (views[id]) id = randomId();
    const isDefault = line.isDefault && !defaults.has(line.route);
    const view = { route: line.route, name: line.name, filters: sanitizeViewFilters(line.route, line.filters ?? {}, false), isDefault, createdAt: line.createdAt ?? nowMs, updatedAt: line.updatedAt ?? nowMs };
    views[id] = view;
    if (isDefault) defaults.add(line.route);
    writes.push([viewPath(id), view]);
    added.views++;
  }
  return { writes, added, skipped };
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

/** Current rows per order month ("none" when a row has no order date), the figures the oracle reports. */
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

export interface OracleResult {
  account: string;
  batches: number;
  targets: number;
  samples: number;
  currentRows: number;
  months: Record<string, MonthTotals>;
  overview: unknown[];
}

export interface MigrationReport {
  source: string;
  counts: {
    batches: { exported: number; uploaded: number; alreadyThere: number; repaired: number; blocked: string[] };
    rows: number;
    samples: { before: { todo: number; posted: number }; after: { todo: number; posted: number; deleted: number }; created: number; updated: number; kept: number; missing: string[]; adjusted: number };
    settings: SettingsPlan["added"] & { skipped: string[] };
  };
  parserDrift: ParserDrift & { acknowledged: boolean };
  engine: {
    batchesChecked: number;
    batchDifferences: { id: string; filename: string; detail: string }[];
    oracle: { account: string; ok: boolean; differences: string[] }[];
    skipped: string[];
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
  if (!driftIsZero(report.parserDrift) && !report.parserDrift.acknowledged) found.push("Có khác biệt do bộ đọc dữ liệu mới và chưa được xác nhận.");
  if (report.engine.batchDifferences.length) found.push(`${report.engine.batchDifferences.length} lần nhập trên đám mây khác dữ liệu đã xuất.`);
  const failed = report.engine.oracle.filter((entry) => !entry.ok);
  if (failed.length) found.push(`Số liệu của ${failed.map((entry) => entry.account).join(", ")} lệch so với bộ tính cũ.`);
  if (report.undoDelta.unexplained > 0) found.push(`${report.undoDelta.unexplained} dòng đơn khác kết quả cũ mà không do hoàn tác.`);
  return found;
}
