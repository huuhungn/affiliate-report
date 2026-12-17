// Read side of the cloud store for one signed-in user: the index and settings listeners, the manifest shards, the
// immutable chunks and the report model folded from them. Everything is cache-first: a shard is re-read only when its
// revision in `meta/index` moved, a chunk only when it is not in the local cache (chunk ids never change content).
import {
  getDoc,
  getDocFromCache,
  getDocFromServer,
  onSnapshot,
  query,
  where,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type FirestoreError,
  type Unsubscribe,
} from "firebase/firestore";
import { CHUNK_SCHEMA, decodeChunk, type ChunkRow } from "../engine/chunk.ts";
import { fold, type FoldInput, type FoldResult } from "../engine/fold.ts";
import { buildReportModel, type ReportModel, type ReportSettings } from "../engine/report-model.ts";
import { SchemaTooNew, assemble, assertKnownSchema, liveEntries, neededChunkIds, type LiveEntry, type ShardDoc } from "./entries.ts";
import { addNotice, removeNotice } from "./notices.ts";
import { countDoc, countQuery, countRead, type ReadKind } from "./meter.ts";
import { Outbox, type KeyValue } from "./outbox.ts";
import { CloudError, type SampleDoc } from "./sample-model.ts";
import { type SettingsDoc } from "./settings-model.ts";
import { refsFor, type Refs } from "./refs.ts";

/** How long the first answer of a listener may wait for the server before the cache is used (offline start). */
export const FRESH_WAIT_MS = 4000;

export interface IndexDoc {
  schema?: number;
  shards?: Record<string, number>;
  settingsRev?: number;
}

export type SampleRecord = SampleDoc & { id: string };

/** What a report needs: the folded history and the model over it, for one revision of the index and of the settings. */
export interface Loaded {
  input: FoldInput;
  model: ReportModel;
  fold: FoldResult;
  live: LiveEntry[];
  /** Batch id -> rank, the numeric id the legacy pages use. */
  rankOf: ReadonlyMap<string, number>;
  /** Rank -> batch id. */
  batchOfRank: ReadonlyMap<number, string>;
}

export const DENIED_MESSAGE = "Email này chưa được cấp quyền dùng dữ liệu đám mây. Hãy nhờ chủ ứng dụng thêm email của bạn vào danh sách được phép.";

export function memoryStorage(): KeyValue {
  const map = new Map<string, string>();
  return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => void map.set(key, value), removeItem: (key) => void map.delete(key) };
}

export const browserStorage = (): KeyValue => (typeof localStorage === "undefined" ? memoryStorage() : localStorage);

export class CloudStore {
  readonly db: Firestore;
  readonly uid: string;
  private readonly storage: KeyValue;
  readonly refs: Refs;
  readonly outbox: Outbox;
  private readonly unsubscribers: Unsubscribe[] = [];
  private index: IndexDoc | null = null;
  private settingsDoc: SettingsDoc | null = null;
  private sampleRecords = new Map<string, SampleRecord>();
  private sampleListeners = new Set<(items: SampleRecord[]) => void>();
  private readonly decoded = new Map<string, ChunkRow[] | null>();
  private cache: { key: string; loaded: Promise<Loaded> } | null = null;
  private failure: CloudError | null = null;
  readonly ready: Promise<void>;
  private readyPieces: Promise<void>[] = [];

  constructor(db: Firestore, uid: string, storage: KeyValue = browserStorage()) {
    this.db = db;
    this.uid = uid;
    this.storage = storage;
    this.refs = refsFor(db, uid);
    this.outbox = new Outbox(storage, `ar.cloud.outbox.${uid}`);
    this.watchDoc(this.refs.index, "index", (data) => {
      assertKnownSchema(data as IndexDoc | undefined);
      this.index = (data as IndexDoc | undefined) ?? null;
    });
    this.watchDoc(this.refs.settings, "settings", (data) => {
      assertKnownSchema(data as SettingsDoc | undefined);
      this.settingsDoc = (data as SettingsDoc | undefined) ?? null;
    });
    this.watchSamples();
    this.ready = Promise.all(this.readyPieces).then(() => undefined);
    this.ready.catch(() => undefined); // surfaced by loaded(); a listener error alone must not be an unhandled rejection
  }

  // ---- listeners ---------------------------------------------------------------------------------

  private fail(error: unknown) {
    if (error instanceof SchemaTooNew) this.failure = new CloudError(error.message, 409);
    else if ((error as FirestoreError)?.code === "permission-denied") this.failure = new CloudError(DENIED_MESSAGE, 403);
    else if ((error as FirestoreError)?.code === "resource-exhausted") {
      this.failure = new CloudError("Đã dùng hết hạn mức đọc miễn phí trong ngày. Dữ liệu đã lưu trên máy vẫn xem được; hạn mức làm mới lúc 15:00 giờ Việt Nam.", 429);
      addNotice({ id: "quota", tone: "warning", text: this.failure.message });
    }
  }

  private watchDoc(ref: DocumentReference, kind: ReadKind, apply: (data: unknown) => void) {
    let fromCache = true;
    let last = "";
    this.readyPieces.push(
      new Promise<void>((resolve, reject) => {
        let settled = false;
        const finish = (error?: unknown) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (error) reject(error);
          else resolve();
        };
        const timer = setTimeout(() => finish(), FRESH_WAIT_MS); // offline: answer from the cache
        this.unsubscribers.push(
          onSnapshot(
            ref,
            { includeMetadataChanges: true },
            (snap) => {
              try {
                apply(snap.data());
              } catch (error) {
                this.fail(error);
                return finish(error);
              }
              const body = JSON.stringify(snap.data() ?? null);
              if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites && (fromCache || body !== last)) countRead(kind);
              if (!snap.metadata.fromCache) last = body;
              fromCache = snap.metadata.fromCache;
              if (!snap.metadata.fromCache || snap.metadata.hasPendingWrites) finish();
            },
            (error) => {
              this.fail(error);
              finish(error);
            },
          ),
        );
      }),
    );
  }

  private watchSamples() {
    const open = query(this.refs.samples, where("status", "in", ["todo", "posted"]));
    let settled = false;
    this.readyPieces.push(
      new Promise<void>((resolve) => {
        const timer = setTimeout(() => resolve(), FRESH_WAIT_MS);
        this.unsubscribers.push(
          onSnapshot(
            open,
            { includeMetadataChanges: true },
            (snap) => {
              countQuery("samples", snap);
              this.sampleRecords = new Map(snap.docs.map((d) => [d.id, { id: d.id, ...(d.data() as Omit<SampleRecord, "id">) }]));
              this.sampleListeners.forEach((listener) => listener([...this.sampleRecords.values()]));
              if (!snap.metadata.fromCache && !settled) {
                settled = true;
                clearTimeout(timer);
                resolve();
              }
            },
            (error) => {
              this.fail(error);
              resolve();
            },
          ),
        );
      }),
    );
  }

  /** Every open sample, after the first answer; later changes come through `onSamples`. */
  async samples(): Promise<SampleRecord[]> {
    await this.ready.catch(() => undefined);
    this.assertAllowed();
    return [...this.sampleRecords.values()];
  }

  onSamples(listener: (items: SampleRecord[]) => void): () => void {
    this.sampleListeners.add(listener);
    return () => this.sampleListeners.delete(listener);
  }

  sample(id: string): SampleRecord | undefined {
    return this.sampleRecords.get(id);
  }

  dispose() {
    this.unsubscribers.splice(0).forEach((unsubscribe) => unsubscribe());
  }

  /** Forgets what this device keeps in localStorage for the user (sign-out wipes the SDK cache the same way). */
  clearLocal() {
    this.storage.removeItem(this.seenKey());
    this.storage.removeItem(`ar.cloud.outbox.${this.uid}`);
  }

  private assertAllowed() {
    if (this.failure) throw this.failure;
  }

  // ---- index and settings ------------------------------------------------------------------------

  /** The index as last seen; null when the user has no data yet (the first import creates it). */
  currentIndex(): IndexDoc | null {
    return this.index;
  }

  async settings(): Promise<SettingsDoc> {
    await this.ready.catch(() => undefined);
    this.assertAllowed();
    return this.settingsDoc ?? {};
  }

  /** Reads the index from the server (an import or undo needs the network) and refreshes what the listener holds. */
  async serverIndex(): Promise<IndexDoc | null> {
    let snap: DocumentSnapshot;
    try {
      snap = await getDocFromServer(this.refs.index);
    } catch (error) {
      this.fail(error);
      this.assertAllowed();
      throw new CloudError("Cần kết nối mạng để nhập hoặc hoàn tác một lần nhập.", 503);
    }
    countDoc("index", snap);
    const data = snap.data() as IndexDoc | undefined;
    assertKnownSchema(data);
    this.index = data ?? null;
    return this.index;
  }

  /** Forgets the folded history: the next report folds again (an import or undo just changed it). */
  invalidate() {
    this.cache = null;
  }

  // ---- shards and chunks -------------------------------------------------------------------------

  private seenKey = () => `ar.cloud.shardRev.${this.uid}`;

  private seenRevs(): Record<string, number> {
    try {
      return JSON.parse(this.storage.getItem(this.seenKey()) ?? "{}");
    } catch {
      return {};
    }
  }

  private rememberRev(shardId: string, rev: number) {
    this.storage.setItem(this.seenKey(), JSON.stringify({ ...this.seenRevs(), [shardId]: rev }));
  }

  /** The shard documents of an index: a shard whose revision this device already read comes from the cache. */
  async readShards(index: IndexDoc | null): Promise<Map<string, ShardDoc>> {
    const shards = new Map<string, ShardDoc>();
    const seen = this.seenRevs();
    await Promise.all(
      Object.entries(index?.shards ?? {}).map(async ([shardId, rev]) => {
        const ref = this.refs.shard(shardId);
        let snap: DocumentSnapshot | null = null;
        if (seen[shardId] === rev) snap = await getDocFromCache(ref).catch(() => null);
        if (!snap?.exists()) {
          snap = await getDoc(ref);
          countDoc("shard", snap);
          if (!snap.metadata.fromCache) this.rememberRev(shardId, rev);
        }
        if (snap.exists()) shards.set(shardId, snap.data() as ShardDoc);
      }),
    );
    return shards;
  }

  /** The decoded rows of one chunk, from the cache when this device has it; null when the server has no such chunk. */
  private async chunkRows(id: string): Promise<ChunkRow[] | null> {
    if (this.decoded.has(id)) return this.decoded.get(id)!;
    const ref = this.refs.chunk(id);
    let snap = await getDocFromCache(ref).catch(() => null);
    if (!snap?.exists()) {
      snap = await getDoc(ref);
      countDoc("chunk", snap);
    }
    let rows: ChunkRow[] | null = null;
    if (snap.exists()) {
      const data = snap.data() as { schema?: number; rowCount: number; payload: string };
      if ((data.schema ?? 1) > CHUNK_SCHEMA) throw new CloudError(new SchemaTooNew().message, 409);
      rows = decodeChunk({ schema: data.schema ?? 1, rowCount: data.rowCount, payload: data.payload });
    }
    this.decoded.set(id, rows);
    return rows;
  }

  private async entryRows(item: LiveEntry): Promise<ChunkRow[] | null> {
    const parts = await Promise.all(neededChunkIds(item).map((id) => this.chunkRows(id)));
    if (parts.some((part) => part === null)) return null;
    const rows = parts.flat() as ChunkRow[];
    return rows.length === item.entry.rowCount || item.entry.state !== "committed" ? rows : null;
  }

  // ---- the model ---------------------------------------------------------------------------------

  /** The report model of the current index and settings; computed once per revision of either. */
  async loaded(): Promise<Loaded> {
    await this.ready.catch(() => undefined);
    this.assertAllowed();
    const settings = this.settingsDoc ?? {};
    const key = JSON.stringify([this.index?.shards ?? {}, settings.accounts ?? {}, settings.targets ?? {}]);
    if (this.cache?.key !== key) {
      const loaded = this.build(this.index, settings);
      this.cache = { key, loaded };
      loaded.catch(() => {
        if (this.cache?.loaded === loaded) this.cache = null; // a failed load must not stick
      });
    }
    return this.cache.loaded;
  }

  private async build(index: IndexDoc | null, settings: SettingsDoc): Promise<Loaded> {
    const shards = await this.readShards(index);
    const live = liveEntries(shards);
    const rows = new Map<string, ChunkRow[] | null>();
    await Promise.all(live.map(async (item) => rows.set(item.id, await this.entryRows(item))));
    const { input, metas, missing } = assemble(live, (item) => rows.get(item.id) ?? null);
    for (const item of missing) {
      addNotice({ id: `reimport:${item.id}`, tone: "warning", text: `Lần nhập "${item.entry.filename}" cần được nhập lại: thiếu dữ liệu trên đám mây nên chưa tính vào số liệu.` });
    }
    live.filter((item) => !missing.includes(item)).forEach((item) => removeNotice(`reimport:${item.id}`));
    const reportSettings = { accounts: settings.accounts ?? {}, targets: settings.targets ?? {} } as ReportSettings;
    const folded = fold(input);
    const model = buildReportModel(input, metas, reportSettings, folded);
    return {
      input,
      model,
      fold: folded,
      live: live.filter((item) => !missing.includes(item)),
      rankOf: new Map(model.batches.map((b) => [b.id, b.rank])),
      batchOfRank: new Map(model.batches.map((b) => [b.rank, b.id])),
    };
  }
}
