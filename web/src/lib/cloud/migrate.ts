// One-way migration of the legacy SQLite data into the signed-in user's Firestore, and the JSON backup that uses the same
// payload (docs/FIRESTORE-ARCHITECTURE.md, "Migration of existing SQLite data"). Every step is idempotent: batches are
// skipped when the cloud holds them in any state, samples are created or updated only when newer, settings go by the later
// edit (the cloud's own value wins a tie), so a run killed at any point resumes by running again and a second run changes
// nothing.
import { Timestamp, getDocFromServer, getDocsFromServer, serverTimestamp } from "firebase/firestore";
import { decodeChunk, encodeChunks, type ChunkRow } from "../engine/chunk.ts";
import { assertNoCollisions, expandBatches, fold, type OrderRow } from "../engine/fold.ts";
import { ValueError } from "../engine/parser.ts";
import { buildReportModel } from "../engine/report-model.ts";
import { overviewRows } from "../engine/reports.ts";
import { nest } from "./commands.ts";
import { MAX_FILENAME_BYTES, MAX_LABEL_CHARS, SCHEMA, assemble, assertKnownSchema, isSnapshotId, liveEntries, orderOf, truncateUtf8, type LiveEntry, type ShardDoc } from "./entries.ts";
import { MAX_CHUNKS, publishBatch, type Device } from "./importer.ts";
import { accountIdFor, batchIdFor, newAttemptId } from "./ids.ts";
import {
  PAYLOAD_SCHEMA,
  SAMPLE_ID_RE,
  deletedAfterEdit,
  driftIsZero,
  firstRowDifference,
  monthTotals,
  parsePayload,
  peerReasons,
  planSettings,
  problems,
  sameJson,
  sampleFields,
  sampleTombstones,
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
import { runTx, setWhole, type FieldWrite, type Segments } from "./write.ts";

const SAMPLE_GROUP = 25; // reads and writes of one transaction
const CHUNK_READS = 8;
const MAX_LISTED = 20;
const MAX_LISTED_TEXT = 300;
const FALLBACK_LABEL = "Dữ liệu cũ";

export interface MigrateOptions {
  device: Device;
  /** The parser-drift list was read and accepted; required before anything is written when the drift is not zero. */
  acknowledgeDrift?: boolean;
  /** The user confirmed every other device already runs the cloud release; required when the export shows peers. */
  peersConfirmed?: boolean;
  /** The user read the full text of every sample whose note or name is over its cap and agreed that the excess is cut. */
  acceptTruncation?: boolean;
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
function sampleDoc(line: SampleLine, acceptCut: boolean) {
  const { fields, adjusted } = sampleFields(line, acceptCut);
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

type SampleJob = { id: string; line?: SampleLine; deletedAt?: number };

async function uploadSamples(store: CloudStore, payload: Payload, opts: MigrateOptions, report: MigrationReport["counts"]["samples"]) {
  const result = { created: 0, updated: 0, kept: 0, adjusted: 0, deleted: 0 };
  const accept = Boolean(opts.acceptTruncation);
  const deletions = sampleTombstones(payload);
  const jobs: SampleJob[] = [];
  for (const line of payload.samples) {
    if (!SAMPLE_ID_RE.test(line.id)) {
      report.missing.push(`${line.id}: mã không hợp lệ`);
      continue;
    }
    const deletedAt = deletedAfterEdit(line, deletions.get(line.id)) ? deletions.get(line.id) : undefined;
    const { cuts, blocked } = deletedAt === undefined ? sampleFields(line, accept) : { cuts: [], blocked: false };
    if (cuts.length) report.cuts.push({ id: line.id, account: line.account, productName: line.productName ?? "", fields: cuts, accepted: accept && !blocked, blocked });
    if (!cuts.length || (accept && !blocked)) jobs.push({ id: line.id, line, deletedAt });
  }
  const known = new Set(payload.samples.map((line) => line.id));
  for (const [id, deletedAt] of deletions) if (!known.has(id) && SAMPLE_ID_RE.test(id)) jobs.push({ id, deletedAt });
  for (let start = 0, group = 0; start < jobs.length; start += SAMPLE_GROUP, group++) {
    const lot = jobs.slice(start, start + SAMPLE_GROUP);
    const done = await runTx(store.db, async (tx) => {
      const snaps = await Promise.all(lot.map((job) => tx.get(store.refs.sample(job.id))));
      const tally = { created: 0, updated: 0, kept: 0, adjusted: 0, deleted: 0 };
      lot.forEach((job, i) => {
        const ref = store.refs.sample(job.id);
        const current = snaps[i].data() as SampleDoc | undefined;
        if (job.deletedAt !== undefined) {
          const at = Timestamp.fromMillis(job.deletedAt);
          if (!current) tx.setWhole(ref, { schema: SCHEMA, account: job.line?.account ?? "ALL", status: "deleted", clientUpdatedAt: at, updatedAt: serverTimestamp() });
          else if (current.status === "deleted" || current.clientUpdatedAt.toMillis() > job.deletedAt) return void tally.kept++;
          else tx.updateFields(ref, [[["status"], "deleted"], [["clientUpdatedAt"], at], [["updatedAt"], serverTimestamp()]]);
          return void tally.deleted++;
        }
        const { data, adjusted } = sampleDoc(job.line as SampleLine, accept);
        if (!current) {
          tx.setWhole(ref, data);
          tally.created++;
          if (adjusted.length) tally.adjusted++;
        } else if (current.status !== "deleted" && (job.line as SampleLine).clientUpdatedAt > current.clientUpdatedAt.toMillis()) {
          tx.setWhole(ref, data);
          tally.updated++;
          if (adjusted.length) tally.adjusted++;
        } else tally.kept++;
      });
      return tally;
    });
    for (const key of ["created", "updated", "kept", "adjusted", "deleted"] as const) result[key] += done[key];
    opts.onProgress?.(Math.min(start + SAMPLE_GROUP, jobs.length), jobs.length, "hàng mẫu");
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
  const assembled = assemble(live, (item) => rows.get(item.id) ?? null);
  const expanded = new Map(expandBatches(assembled.input).map((batch) => [batch.id, batch.rows]));

  // Settings: read back from the server, planning again must find nothing left to write.
  const freshSettings = ((await getDocFromServer(store.refs.settings)).data() ?? {}) as SettingsDoc;
  const again = planSettings(freshSettings, payload, accounts, (opts.now ?? Date.now)(), opts.randomId ?? (() => crypto.randomUUID()));
  if (again.changed.length) report.counts.settings.skipped.push(`chưa khớp khi đọc lại: ${again.changed.slice(0, MAX_LISTED).join(", ")}`);

  // A batch the legacy app undid must not be committed in the cloud: it would count in the reports there and not in the old ones.
  for (const tombstone of payload.tombstones) {
    const item = tombstone.kind === "import_batch" ? byId.get(tombstone.id) : undefined;
    if (item?.entry.state === "committed" || item?.entry.state === "compacted") report.engine.tombstoned.push(item.entry.filename);
  }

  // 2a: every exported batch, row by row, against what the cloud decodes.
  for (const batch of payload.batches) {
    report.engine.batchesChecked++;
    const item = byId.get(batch.id);
    const where = { id: batch.id, filename: batch.filename };
    if (!item) {
      // Undone on purpose by the user (an earlier run, another device): not a failure, but not verified either.
      const undone = [...shards.values()].some((doc) => doc.batches?.[batch.id]?.state === "undone");
      if (undone) report.engine.undone.push(batch.filename);
      else report.engine.batchDifferences.push({ ...where, detail: "không thấy trên đám mây" });
      continue;
    }
    const cloud = expanded.get(batch.id);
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
    const { input, metas, missing } = assemble(own, (item) => rows.get(item.id) ?? null);
    if (missing.length) {
      report.engine.skipped.push(`${account}: thiếu dữ liệu, không đối chiếu được toàn bộ`);
      continue;
    }
    const folded = fold(input);
    const model = buildReportModel(input, metas, { accounts: { [account]: { displayName: account, displayOrder: 0, active: true } }, targets: {} }, folded);
    const months = monthTotals(model.lines as unknown as OrderRow[]);
    report.totals[account] = months;
    if (!opts.oracle) {
      report.engine.skipped.push(`${account}: không có bộ tính cũ để đối chiếu`);
      continue;
    }
    const lines = own.filter((item) => !isSnapshotId(item.id)).map((item) => ({ t: "batch", id: item.id, account, filename: item.entry.filename, order: orderOf(item.entry), rows: expanded.get(item.id) }));
    const oracle = await opts.oracle(account, lines);
    const differences: string[] = [];
    if (oracle.batches !== lines.length) differences.push(`số lần nhập: ${lines.length} khác ${oracle.batches}`);
    if (oracle.currentRows !== model.lines.length) differences.push(`số dòng hiện tại: ${model.lines.length} khác ${oracle.currentRows}`);
    for (const month of new Set([...Object.keys(months), ...Object.keys(oracle.months)])) {
      if (!sameJson(months[month], oracle.months[month])) differences.push(`tháng ${month}: ${JSON.stringify(months[month])} khác ${JSON.stringify(oracle.months[month])}`);
    }
    const overview = overviewRows(model, { accounts: [account], start: null, end: null, statuses: null });
    if (!sameJson(overview, oracle.overview)) differences.push("bảng tổng quan khác nhau");
    report.engine.oracle.push({ account, ok: differences.length === 0, differences: differences.slice(0, MAX_LISTED) });
  }

  // Samples: the counts come from the server, and every exported sample is compared field by field with what is there.
  const snap = await getDocsFromServer(store.refs.samples);
  const cloud = new Map(snap.docs.map((d) => [d.id, d.data() as SampleDoc]));
  report.counts.samples.after = sampleCounts(cloud.values());
  const samples = report.counts.samples;
  const deletions = sampleTombstones(payload);
  const notSent = new Set(samples.cuts.filter((cut) => cut.blocked || !cut.accepted).map((cut) => cut.id));
  const gap = (id: string, what: string) => samples.differences.push(`${id}: ${what}`);
  const check = (id: string, doc: SampleDoc | undefined, editedAt: number, expected: Record<string, unknown> | null) => {
    if (!doc) return void (samples.missing.includes(id) || samples.missing.push(id));
    const newer = doc.clientUpdatedAt.toMillis() > editedAt;
    if (expected === null) {
      if (doc.status !== "deleted") {
        if (newer) samples.keptCloud.push(id);
        else gap(id, "chưa xoá");
      }
      return;
    }
    if (doc.status === "deleted" || newer) return void samples.keptCloud.push(id);
    for (const [name, want] of Object.entries(expected)) {
      const have = name === "deadlineAt" || name === "postedAt" || name === "createdAt" ? toMillisOrNull(doc[name as "deadlineAt"]) : ((doc as unknown as Record<string, unknown>)[name] ?? null);
      if (have !== want) gap(id, name);
    }
  };
  for (const line of payload.samples) {
    if (notSent.has(line.id) || !SAMPLE_ID_RE.test(line.id)) continue;
    const deletedAt = deletions.get(line.id);
    if (deletedAfterEdit(line, deletedAt)) check(line.id, cloud.get(line.id), deletedAt as number, null);
    else check(line.id, cloud.get(line.id), line.clientUpdatedAt, sampleFields(line, Boolean(opts.acceptTruncation)).fields);
  }
  const known = new Set(payload.samples.map((line) => line.id));
  for (const [id, at] of deletions) if (!known.has(id) && SAMPLE_ID_RE.test(id)) check(id, cloud.get(id), at, null);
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
        deleted: 0,
        missing: [],
        adjusted: 0,
        differences: [],
        keptCloud: [],
        cuts: [],
      },
      settings: { accounts: 0, targets: 0, prefs: 0, views: 0, updated: { targets: 0, prefs: 0, views: 0 }, skipped: [], conflicts: [] },
    },
    parserDrift: { ...(summary?.drift ?? { versionsChecked: 0, versionsDiffer: 0, keysDiffer: 0, keyChanged: 0, orphanVersions: 0 }), acknowledged: false },
    engine: { batchesChecked: 0, batchDifferences: [], oracle: [], skipped: [], undone: [], tombstoned: [] },
    undoDelta: { total: summary?.undoDelta.total ?? 0, d1: summary?.undoDelta.d1 ?? 0, unexplained: summary?.undoDelta.unexplained ?? 0, keys: (summary?.undoDelta.items ?? []).slice(0, MAX_LISTED).map((item) => item.key) },
    totals: {},
  };
}

/** Lists cut to MAX_LISTED entries and long texts to MAX_LISTED_TEXT characters, so the report stays far under the 1 MiB document cap. */
function bounded(value: unknown): unknown {
  if (Array.isArray(value)) return value.slice(0, MAX_LISTED).map(bounded);
  if (typeof value === "string") return value.length > MAX_LISTED_TEXT ? value.slice(0, MAX_LISTED_TEXT) : value;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, bounded(item)]));
  return value;
}

/** What `meta/migration_{deviceId}` stores: only the keys the rules accept, no `undefined`. */
export function reportDoc(report: MigrationReport, found: string[]) {
  const { totals, parserDrift, ...counts } = report;
  const body = {
    schema: SCHEMA,
    counts: bounded({ ...counts, ok: found.length === 0, problems: found }),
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

  // Settings: the later edit wins per item, planned and written in one transaction so a concurrent edit can not be overwritten unseen.
  const deletedAccounts = new Set<string>();
  const accountTombstones = new Set(payload.tombstones.filter((item) => item.kind === "account").map((item) => item.id));
  if (accountTombstones.size) {
    const there = ((await getDocFromServer(store.refs.settings)).data() ?? {}) as SettingsDoc;
    for (const code of Object.keys(there.accounts ?? {})) if (accountTombstones.has(await accountIdFor(code))) deletedAccounts.add(code);
  }
  const plan = await runTx(store.db, async (tx) => {
    const snap = await tx.get(store.refs.settings);
    const cloud = (snap.data() ?? {}) as SettingsDoc;
    assertKnownSchema(cloud);
    const planned = planSettings(cloud, payload, accounts, now(), opts.randomId ?? (() => crypto.randomUUID()), deletedAccounts);
    if (planned.writes.length) {
      const writes = [...planned.writes, [["schema"], SCHEMA] as const];
      if (snap.exists()) tx.updateFields(store.refs.settings, writes.map(([path, value]) => [path as Segments, value] as FieldWrite));
      else tx.setWhole(store.refs.settings, nest(writes));
    }
    return planned;
  });
  report.counts.settings = { ...plan.added, updated: plan.updated, skipped: plan.skipped, conflicts: plan.conflicts };
  await opts.onStep?.("settings");

  await uploadBatches(store, payload, opts, report.counts.batches);
  Object.assign(report.counts.samples, await uploadSamples(store, payload, opts, report.counts.samples));

  await verify(store, payload, opts, report, accounts);
  const found = problems(report);
  await setWhole(store.refs.migration(opts.device.deviceId), { ...reportDoc(report, found), verifiedAt: serverTimestamp() });
  store.invalidate();
  return { report, problems: found };
}

// ---- JSON backup of the cloud data -----------------------------------------------------------------

/**
 * The cloud data of this user as the same NDJSON payload the legacy export writes. Batches and settings come from what this
 * device holds; samples are read from the server, never from the cache, and the backup fails loudly when it cannot reach it.
 * Compacted histories expand back to their original batches; incomplete histories fail rather than produce a partial backup.
 */
export async function cloudBackup(store: CloudStore, opts: { appVersion: string; device: Device; now?: () => number }): Promise<string> {
  store.invalidate();
  const loaded = await store.loaded();
  const complete = new Map(loaded.live.map((item) => [item.id, item]));
  const fresh = liveEntries(await serverShards(store));
  const missing = fresh.filter((item) => !complete.has(item.id));
  if (missing.length) throw new CloudError(`${missing.length} lần nhập đã lưu nhưng thiếu dữ liệu trên đám mây, nên chưa sao lưu được. Hãy nhập lại các tệp đó rồi thử lại.`, 409);
  if (fresh.length !== complete.size || fresh.some((item) => !sameJson(item, complete.get(item.id)))) {
    throw new CloudError("Lịch sử nhập đã thay đổi trong khi sao lưu. Hãy thử sao lưu lại.", 409);
  }
  const settings = await store.settings();
  const rowsOf = new Map(expandBatches(loaded.input).map((batch) => [batch.id, batch.rows]));
  const samples = (await getDocsFromServer(store.refs.samples).catch(() => {
    throw new CloudError("Không đọc được hàng mẫu từ máy chủ, nên chưa sao lưu được. Hãy kiểm tra kết nối rồi thử lại.", 503);
  })).docs.map((d) => ({ id: d.id, ...(d.data() as SampleDoc) }));
  const accounts = Object.entries(settings.accounts ?? {}).map(([code, a]) => ({ t: "account", code, displayName: a.displayName, active: a.active, displayOrder: a.displayOrder, createdAt: a.createdAt ?? null }));
  const targets = Object.entries(settings.targets ?? {}).flatMap(([account, months]) => Object.entries(months).map(([month, t]) => ({ t: "target", account, month, value: t.value, at: t.at ?? null })));
  const views = Object.entries(settings.views ?? {}).map(([id, v]) => ({ t: "view", id, ...v }));
  const batches = loaded.live.filter((item) => !isSnapshotId(item.id)).map((item) => ({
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
      tombstones: 0, accounts: accounts.length, targets: targets.length, views: views.length, batches: batches.length, rawRows: batches.reduce((sum, b) => sum + b.rows.length, 0),
      samples: { todo: sampleLines.filter((s) => s.status !== "posted" && s.status !== "deleted").length, posted: sampleLines.filter((s) => s.status === "posted").length, total: sampleLines.length },
    },
  };
  const prefs = settings.prefs && Object.keys(settings.prefs).length ? [{ t: "pref", values: settings.prefs }] : [];
  return [header, ...accounts, ...targets, ...prefs, ...views, ...sampleLines, ...batches].map((line) => JSON.stringify(line)).join("\n") + "\n";
}

/** Restores a cloud backup (or migrates a legacy export given as text) through the same idempotent uploader. */
export const restoreBackup = (store: CloudStore, text: string, opts: MigrateOptions) => runMigration(store, parsePayload(text), opts);
