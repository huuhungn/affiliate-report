// One-way migration of the legacy SQLite data into the signed-in user's Firestore, and the JSON backup that uses the same
// payload (docs/FIRESTORE-ARCHITECTURE.md, "Migration of existing SQLite data"). Every step is idempotent: batches are
// skipped when the cloud holds them in any state, samples are created or updated only when newer, settings only fill gaps,
// so a run killed at any point resumes by running again and a second run changes nothing.
import { Timestamp, getDocFromServer, getDocsFromCache, getDocsFromServer, serverTimestamp } from "firebase/firestore";
import { decodeChunk, encodeChunks, type ChunkRow } from "../engine/chunk.ts";
import { assertNoCollisions, fold, type OrderRow } from "../engine/fold.ts";
import { ValueError } from "../engine/parser.ts";
import { buildReportModel } from "../engine/report-model.ts";
import { overviewRows } from "../engine/reports.ts";
import { nest } from "./commands.ts";
import { MAX_FILENAME_BYTES, MAX_LABEL_CHARS, SCHEMA, assemble, assertKnownSchema, isSnapshotId, liveEntries, orderOf, truncateUtf8, type LiveEntry, type ShardDoc } from "./entries.ts";
import { MAX_CHUNKS, publishBatch, type Device } from "./importer.ts";
import { batchIdFor, newAttemptId } from "./ids.ts";
import {
  PAYLOAD_SCHEMA,
  SAMPLE_ID_RE,
  driftIsZero,
  firstRowDifference,
  monthTotals,
  parsePayload,
  peerReasons,
  planSettings,
  problems,
  sameJson,
  sampleFields,
  type BatchLine,
  type Header,
  type MigrationReport,
  type OracleResult,
  type Payload,
  type SampleLine,
} from "./migrate-model.ts";
import { CloudError, type SampleDoc } from "./sample-model.ts";
import type { SettingsDoc } from "./settings-model.ts";
import type { CloudStore } from "./store.ts";
import { runTx, setMergedFields, setWhole, type Segments } from "./write.ts";

const SAMPLE_GROUP = 25; // reads and writes of one transaction
const CHUNK_READS = 8;
const MAX_LISTED = 20;
const FALLBACK_LABEL = "Dữ liệu cũ";

export interface MigrateOptions {
  device: Device;
  /** The parser-drift list was read and accepted; required before anything is written when the drift is not zero. */
  acknowledgeDrift?: boolean;
  /** The user confirmed every other device already runs the cloud release; required when the export shows peers. */
  peersConfirmed?: boolean;
  now?: () => number;
  randomId?: () => string;
  /** Replays one account's decoded cloud batches in the legacy Python code (POST /api/v1/legacy/oracle); a backup restore has none. */
  oracle?: (account: string, lines: unknown[]) => Promise<OracleResult>;
  /** Called after every finished step ("settings", "batch:3", "samples:0", "verified"); tests throw from it to stop a run. */
  onStep?: (step: string) => void | Promise<void>;
  /** Progress for the screen. */
  onProgress?: (done: number, total: number, what: string) => void;
}

export interface MigrationOutcome {
  report: MigrationReport;
  problems: string[];
}

const dayOf = (row: OrderRow) => row.order_date?.slice(0, 10) ?? null;

/** The shard documents as the server holds them: a migration must not trust the cache for "is it already there". */
async function serverShards(store: CloudStore): Promise<Map<string, ShardDoc>> {
  const index = await store.serverIndex();
  const shards = new Map<string, ShardDoc>();
  await Promise.all(
    Object.keys(index?.shards ?? {}).map(async (id) => {
      const snap = await getDocFromServer(store.refs.shard(id));
      if (snap.exists()) shards.set(id, snap.data() as ShardDoc);
    }),
  );
  return shards;
}

/** Decoded rows of every committed entry, read from the server; null where a chunk is missing. */
async function serverRows(store: CloudStore, live: readonly LiveEntry[]): Promise<Map<string, ChunkRow[] | null>> {
  const rows = new Map<string, ChunkRow[] | null>();
  const queue = live.filter((item) => item.entry.state === "committed");
  const work = async () => {
    for (let item = queue.pop(); item; item = queue.pop()) {
      const parts: ChunkRow[][] = [];
      let complete = true;
      for (let i = 0; i < item.entry.chunkCount && complete; i++) {
        const id = `${item.id}~${item.entry.attemptId}~${String(i).padStart(3, "0")}`;
        const snap = await getDocFromServer(store.refs.chunk(id));
        if (!snap.exists()) complete = false;
        else {
          const data = snap.data() as { schema?: number; rowCount: number; payload: string };
          parts.push(decodeChunk({ schema: data.schema ?? 1, rowCount: data.rowCount, payload: data.payload }));
        }
      }
      rows.set(item.id, complete ? parts.flat() : null);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CHUNK_READS, queue.length) }, work));
  return rows;
}

const toMillisOrNull = (value: { toMillis(): number } | null | undefined) => (value ? value.toMillis() : null);
const stamp = (ms: number | null | undefined) => (ms == null ? null : Timestamp.fromMillis(ms));

/** The document one sample line becomes; `adjusted` is non-empty when the rules would have refused the legacy text as it was. */
function sampleDoc(line: SampleLine) {
  const { fields, adjusted } = sampleFields(line);
  return {
    adjusted,
    data: {
      schema: SCHEMA,
      ...fields,
      deadlineAt: stamp(fields.deadlineAt as number | undefined),
      createdAt: stamp(fields.createdAt as number | undefined),
      postedAt: stamp(fields.postedAt as number | null),
      clientUpdatedAt: Timestamp.fromMillis(line.clientUpdatedAt),
      updatedAt: serverTimestamp(),
    },
  };
}

async function uploadBatches(store: CloudStore, payload: Payload, opts: MigrateOptions, counts: MigrationReport["counts"]["batches"]) {
  const shards = await serverShards(store);
  const present = new Map<string, LiveEntry["entry"]["state"]>();
  for (const doc of shards.values()) {
    for (const [id, entry] of Object.entries(doc.batches ?? {})) {
      const known = present.get(id);
      if (!known || known === "pending") present.set(id, entry.state);
    }
  }
  // A committed batch whose chunks vanished is repaired, not skipped: the same check the importer makes for a re-import.
  let complete = new Set<string>();
  if (payload.batches.some((b) => present.get(b.id) === "committed")) {
    store.invalidate();
    complete = new Set((await store.loaded()).live.map((item) => item.id));
  }
  const ordered = [...payload.batches].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
  for (const [i, batch] of ordered.entries()) {
    opts.onProgress?.(i, ordered.length, batch.filename);
    const state = present.get(batch.id);
    const repair = state === "committed" && !complete.has(batch.id);
    if (state === "undone" || state === "compacted" || (state === "committed" && !repair)) {
      counts.alreadyThere++;
    } else {
      const problem = await publishOne(store, batch, repair);
      if (problem === "duplicate") counts.alreadyThere++;
      else if (problem) counts.blocked.push(`${batch.filename}: ${problem}`);
      else if (repair) counts.repaired++;
      else counts.uploaded++;
    }
    await opts.onStep?.(`batch:${i}`);
  }
  opts.onProgress?.(ordered.length, ordered.length, "");
}

/** Uploads one batch; returns a reason when the batch cannot be stored as it is, "duplicate" when another run won. */
async function publishOne(store: CloudStore, batch: BatchLine, repair: boolean): Promise<string | null | "duplicate"> {
  if ((await batchIdFor(batch.account, batch.fileSha)) !== batch.id) return "mã lần nhập không khớp account và dấu vân tay tệp";
  try {
    assertNoCollisions(batch.rows);
  } catch (error) {
    if (error instanceof ValueError) return error.message;
    throw error;
  }
  const chunks = encodeChunks(batch.rows);
  if (chunks.length > MAX_CHUNKS) return "quá lớn để lưu thành các phần dữ liệu";
  const days = batch.rows.map(dayOf).filter((day): day is string => day !== null).sort();
  const attemptId = newAttemptId();
  const base = {
    fileSha: batch.fileSha,
    filename: truncateUtf8(batch.filename, MAX_FILENAME_BYTES),
    rowCount: batch.rows.length,
    plannedChunkCount: chunks.length,
    chunkCount: 0,
    attemptId,
    spanFirst: days[0] ?? null,
    spanLast: days.at(-1) ?? null,
    stats: batch.stats,
    undoneAt: null,
    uploadedBy: { deviceId: batch.uploadedBy.deviceId, label: truncateUtf8(batch.uploadedBy.label ?? FALLBACK_LABEL, MAX_LABEL_CHARS) },
  };
  const published = await publishBatch(store, {
    account: batch.account,
    batchId: batch.id,
    attemptId,
    clock: batch.importedAt,
    base,
    chunks,
    repair,
    stamp: { importedAt: Timestamp.fromMillis(batch.importedAt), order: batch.order },
  });
  return published.duplicate ? "duplicate" : null;
}

async function uploadSamples(store: CloudStore, lines: readonly SampleLine[], opts: MigrateOptions) {
  const result = { created: 0, updated: 0, kept: 0, adjusted: 0, rejected: [] as string[] };
  const valid = lines.filter((line) => SAMPLE_ID_RE.test(line.id) || (result.rejected.push(`${line.id}: mã không hợp lệ`), false));
  for (let start = 0, group = 0; start < valid.length; start += SAMPLE_GROUP, group++) {
    const lot = valid.slice(start, start + SAMPLE_GROUP);
    const done = await runTx(store.db, async (tx) => {
      const snaps = await Promise.all(lot.map((line) => tx.get(store.refs.sample(line.id))));
      const tally = { created: 0, updated: 0, kept: 0, adjusted: 0 };
      lot.forEach((line, i) => {
        const current = snaps[i].data() as SampleDoc | undefined;
        const { data, adjusted } = sampleDoc(line);
        if (!current) {
          tx.setWhole(store.refs.sample(line.id), data);
          tally.created++;
          if (adjusted.length) tally.adjusted++;
        } else if (current.status !== "deleted" && line.clientUpdatedAt > current.clientUpdatedAt.toMillis()) {
          tx.setWhole(store.refs.sample(line.id), data);
          tally.updated++;
          if (adjusted.length) tally.adjusted++;
        } else tally.kept++;
      });
      return tally;
    });
    for (const key of ["created", "updated", "kept", "adjusted"] as const) result[key] += done[key];
    opts.onProgress?.(Math.min(start + SAMPLE_GROUP, valid.length), valid.length, "hàng mẫu");
    await opts.onStep?.(`samples:${group}`);
  }
  return result;
}

const sampleCounts = (docs: Iterable<{ status?: string }>) => {
  const count = { todo: 0, posted: 0, deleted: 0 };
  for (const doc of docs) {
    if (doc.status === "posted") count.posted++;
    else if (doc.status === "deleted") count.deleted++;
    else count.todo++;
  }
  return count;
};

/** Reads everything back from the server and checks it three ways (reports 2a, 2b and the sample list). */
async function verify(store: CloudStore, payload: Payload, opts: MigrateOptions, report: MigrationReport, accounts: readonly string[]) {
  store.invalidate();
  const shards = await serverShards(store);
  const live = liveEntries(shards);
  const rows = await serverRows(store, live);
  const byId = new Map(live.map((item) => [item.id, item]));

  // 2a: every exported batch, row by row, against what the cloud decodes.
  for (const batch of payload.batches) {
    report.engine.batchesChecked++;
    const item = byId.get(batch.id);
    const where = { id: batch.id, filename: batch.filename };
    if (!item) {
      // Undone on purpose by the user (an earlier run, another device): not a failure, but not verified either.
      const undone = [...shards.values()].some((doc) => doc.batches?.[batch.id]?.state === "undone");
      if (undone) report.engine.skipped.push(`${batch.filename}: đã hoàn tác trên đám mây`);
      else report.engine.batchDifferences.push({ ...where, detail: "không thấy trên đám mây" });
      continue;
    }
    if (item.entry.state === "compacted") {
      report.engine.skipped.push(`${batch.filename}: đã nén`);
      continue;
    }
    const cloud = rows.get(batch.id);
    if (!cloud) report.engine.batchDifferences.push({ ...where, detail: "thiếu dữ liệu trên đám mây" });
    else {
      const detail = firstRowDifference(batch.rows, cloud as OrderRow[]);
      if (detail) report.engine.batchDifferences.push({ ...where, detail });
    }
  }

  // 2b: the whole account history the cloud holds, folded here and replayed by the old code.
  for (const account of accounts) {
    const own = live.filter((item) => item.account === account);
    if (!own.length) continue;
    if (own.some((item) => item.entry.state !== "committed" || isSnapshotId(item.id) || !rows.get(item.id))) {
      report.engine.skipped.push(`${account}: có phần đã nén hoặc thiếu dữ liệu, không đối chiếu được toàn bộ`);
      continue;
    }
    const { input, metas } = assemble(own, (item) => rows.get(item.id) ?? null);
    const folded = fold(input);
    const model = buildReportModel(input, metas, { accounts: { [account]: { displayName: account, displayOrder: 0, active: true } }, targets: {} }, folded);
    const months = monthTotals(model.lines as unknown as OrderRow[]);
    report.totals[account] = months;
    if (!opts.oracle) {
      report.engine.skipped.push(`${account}: không có bộ tính cũ để đối chiếu`);
      continue;
    }
    const lines = own.map((item) => ({ t: "batch", id: item.id, account, filename: item.entry.filename, order: orderOf(item.entry), rows: rows.get(item.id) }));
    const oracle = await opts.oracle(account, lines);
    const differences: string[] = [];
    if (oracle.batches !== own.length) differences.push(`số lần nhập: ${own.length} khác ${oracle.batches}`);
    if (oracle.currentRows !== model.lines.length) differences.push(`số dòng hiện tại: ${model.lines.length} khác ${oracle.currentRows}`);
    for (const month of new Set([...Object.keys(months), ...Object.keys(oracle.months)])) {
      if (!sameJson(months[month], oracle.months[month])) differences.push(`tháng ${month}: ${JSON.stringify(months[month])} khác ${JSON.stringify(oracle.months[month])}`);
    }
    const overview = overviewRows(model, { accounts: [account], start: null, end: null, statuses: null });
    if (!sameJson(overview, oracle.overview)) differences.push("bảng tổng quan khác nhau");
    report.engine.oracle.push({ account, ok: differences.length === 0, differences: differences.slice(0, MAX_LISTED) });
  }

  // Samples: every exported id must now exist; the counts come from the server, not from what this run wrote.
  const snap = await getDocsFromServer(store.refs.samples);
  const cloud = new Map(snap.docs.map((d) => [d.id, d.data() as SampleDoc]));
  const after = sampleCounts(cloud.values());
  report.counts.samples.after = after;
  for (const line of payload.samples) if (!cloud.has(line.id) && !report.counts.samples.missing.includes(line.id)) report.counts.samples.missing.push(line.id);
  await opts.onStep?.("verified");
}

function emptyReport(payload: Payload): MigrationReport {
  const { header, summary } = payload;
  return {
    source: header.source,
    counts: {
      batches: { exported: payload.batches.length, uploaded: 0, alreadyThere: 0, repaired: 0, blocked: [] },
      rows: payload.batches.reduce((sum, batch) => sum + batch.rows.length, 0),
      samples: {
        before: { todo: header.counts.samples.todo, posted: header.counts.samples.posted },
        after: { todo: 0, posted: 0, deleted: 0 },
        created: 0,
        updated: 0,
        kept: 0,
        missing: [],
        adjusted: 0,
      },
      settings: { accounts: 0, targets: 0, prefs: 0, views: 0, skipped: [] },
    },
    parserDrift: { ...(summary?.drift ?? { versionsChecked: 0, versionsDiffer: 0, keysDiffer: 0, keyChanged: 0, orphanVersions: 0 }), acknowledged: false },
    engine: { batchesChecked: 0, batchDifferences: [], oracle: [], skipped: [] },
    undoDelta: { total: summary?.undoDelta.total ?? 0, d1: summary?.undoDelta.d1 ?? 0, unexplained: summary?.undoDelta.unexplained ?? 0, keys: (summary?.undoDelta.items ?? []).slice(0, MAX_LISTED).map((item) => item.key) },
    totals: {},
  };
}

/** What `meta/migration_{deviceId}` stores: only the keys the rules accept, no `undefined`. */
function reportDoc(report: MigrationReport, found: string[]) {
  const { totals, parserDrift, ...counts } = report;
  const clip = <T,>(list: T[]) => list.slice(0, MAX_LISTED);
  const body = {
    schema: SCHEMA,
    counts: { ...counts, ok: found.length === 0, problems: found, engine: { ...report.engine, batchDifferences: clip(report.engine.batchDifferences), skipped: clip(report.engine.skipped) } },
    totals,
    drift: parserDrift,
  };
  return JSON.parse(JSON.stringify(body)) as typeof body;
}

/** Runs the whole migration of one parsed payload into the store's user; resumable and repeatable. */
export async function runMigration(store: CloudStore, payload: Payload, opts: MigrateOptions): Promise<MigrationOutcome> {
  const now = opts.now ?? Date.now;
  const report = emptyReport(payload);
  if (payload.header.source === "legacy") {
    const reasons = peerReasons(payload.header.peers);
    if (reasons.length && !opts.peersConfirmed) throw new CloudError(`Cần xác nhận các thiết bị khác đã cập nhật trước khi chuyển: ${reasons.join(" ")}`, 409);
    if (!payload.summary) throw new CloudError("Dữ liệu chuyển thiếu phần tổng kết.", 422);
    if (!driftIsZero(payload.summary.drift) && !opts.acknowledgeDrift) throw new CloudError("Có khác biệt do bộ đọc dữ liệu mới. Hãy xem danh sách và xác nhận trước khi chuyển.", 409);
    report.parserDrift.acknowledged = !driftIsZero(payload.summary.drift) && Boolean(opts.acknowledgeDrift);
  }
  const accounts = [...new Set([...payload.batches.map((b) => b.account), ...payload.samples.map((s) => s.account)])].sort();

  // Settings: fill only what the cloud lacks, read fresh from the server.
  const settingsSnap = await getDocFromServer(store.refs.settings);
  const cloud = (settingsSnap.data() ?? {}) as SettingsDoc;
  assertKnownSchema(cloud);
  const plan = planSettings(cloud, payload, accounts, now(), opts.randomId ?? (() => crypto.randomUUID()));
  if (plan.writes.length) {
    const writes = [...plan.writes, [["schema"], SCHEMA] as const];
    await setMergedFields(store.refs.settings, nest(writes), writes.map(([path]) => path as Segments));
  }
  report.counts.settings = { ...plan.added, skipped: plan.skipped };
  await opts.onStep?.("settings");

  await uploadBatches(store, payload, opts, report.counts.batches);
  const samples = await uploadSamples(store, payload.samples, opts);
  Object.assign(report.counts.samples, { created: samples.created, updated: samples.updated, kept: samples.kept, adjusted: samples.adjusted });
  report.counts.samples.missing.push(...samples.rejected);

  await verify(store, payload, opts, report, accounts);
  const found = problems(report);
  await setWhole(store.refs.migration(opts.device.deviceId), { ...reportDoc(report, found), verifiedAt: serverTimestamp() });
  store.invalidate();
  return { report, problems: found };
}

// ---- JSON backup of the cloud data -----------------------------------------------------------------

/**
 * The cloud data of this user as the same NDJSON payload the legacy export writes. Batches and settings come from what this
 * device holds; samples come from the local cache unless `fresh` asks the server (one read per sample). A history that
 * was compacted cannot be written as batches and stops the backup instead of producing a partial one.
 */
export async function cloudBackup(store: CloudStore, opts: { appVersion: string; device: Device; fresh?: boolean; now?: () => number }): Promise<string> {
  const loaded = await store.loaded();
  if (loaded.live.some((item) => item.entry.state !== "committed" || isSnapshotId(item.id))) throw new CloudError("Dữ liệu đã được nén nên chưa sao lưu được thành tệp.", 409);
  const settings = await store.settings();
  const rowsOf = new Map(loaded.input.batches.map((b) => [b.id, b.rows ?? []]));
  const samples = (opts.fresh ? await getDocsFromServer(store.refs.samples) : await getDocsFromCache(store.refs.samples)).docs.map((d) => ({ id: d.id, ...(d.data() as SampleDoc) }));
  const accounts = Object.entries(settings.accounts ?? {}).map(([code, a]) => ({ t: "account", code, displayName: a.displayName, active: a.active, displayOrder: a.displayOrder, createdAt: a.createdAt ?? null }));
  const targets = Object.entries(settings.targets ?? {}).flatMap(([account, months]) => Object.entries(months).map(([month, t]) => ({ t: "target", account, month, value: t.value, at: t.at ?? null })));
  const views = Object.entries(settings.views ?? {}).map(([id, v]) => ({ t: "view", id, ...v }));
  const batches = loaded.live.map((item) => ({
    t: "batch", id: item.id, account: item.account, fileSha: item.entry.fileSha, filename: item.entry.filename, importedAt: item.entry.importedAt?.toMillis() ?? 0,
    order: orderOf(item.entry), state: "committed", uploadedBy: item.entry.uploadedBy, stats: item.entry.stats, rows: rowsOf.get(item.id) ?? [],
  }));
  const sampleLines = samples.map((s) => ({
    t: "sample", id: s.id, account: s.account, productName: s.productName ?? null, deadlineAt: toMillisOrNull(s.deadlineAt), status: s.status, extended: Boolean(s.extended),
    videoUrl: s.videoUrl ?? null, note: s.note ?? null, postedAt: toMillisOrNull(s.postedAt), createdAt: toMillisOrNull(s.createdAt), clientUpdatedAt: s.clientUpdatedAt.toMillis(),
  }));
  const header: Header = {
    t: "header", schema: PAYLOAD_SCHEMA, source: "cloud", appVersion: opts.appVersion, createdAt: new Date((opts.now ?? Date.now)()).toISOString(), device: { id: opts.device.deviceId, name: opts.device.label },
    counts: {
      accounts: accounts.length, targets: targets.length, views: views.length, batches: batches.length, rawRows: batches.reduce((sum, b) => sum + b.rows.length, 0),
      samples: { todo: sampleLines.filter((s) => s.status !== "posted" && s.status !== "deleted").length, posted: sampleLines.filter((s) => s.status === "posted").length, total: sampleLines.length },
    },
  };
  const prefs = settings.prefs && Object.keys(settings.prefs).length ? [{ t: "pref", values: settings.prefs }] : [];
  return [header, ...accounts, ...targets, ...prefs, ...views, ...sampleLines, ...batches].map((line) => JSON.stringify(line)).join("\n") + "\n";
}

/** Restores a cloud backup (or migrates a legacy export given as text) through the same idempotent uploader. */
export const restoreBackup = (store: CloudStore, text: string, opts: MigrateOptions) => runMigration(store, parsePayload(text), opts);
