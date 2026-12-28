// Read side of the cloud store for one signed-in user: the index and settings listeners, the manifest shards, the
// immutable chunks and the report model folded from them. Everything is cache-first: a shard is re-read only when its
// revision in `meta/index` moved, a chunk only when it is not in the local cache (chunk ids never change content).
import {
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocsFromServer,
  onSnapshot,
  query,
  Timestamp,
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
import { SchemaTooNew, assemble, assertKnownSchema, liveEntries, neededChunkIds, publicBatchIds, type LiveEntry, type ShardDoc } from "./entries.ts";
import { addNotice, removeNotice } from "./notices.ts";
import { countDoc, countQuery, countRead, type ReadKind } from "./meter.ts";
import { LIVE_SESSION_KEY } from "../sample-live.ts";
import { Outbox, SettingsJournal, type KeyValue } from "./outbox.ts";
import { CloudError, type SampleDoc } from "./sample-model.ts";
import { type SettingsDoc } from "./settings-model.ts";
import { refsFor, type Refs } from "./refs.ts";

/** How long the first answer of a listener may wait for the server before the cache is used (offline start). */
export const FRESH_WAIT_MS = 4000;
const FIRST_ANSWER_MESSAGE = "Chưa tải được dữ liệu của bạn lần đầu trên máy này. Hãy kiểm tra kết nối mạng; trang tự mở khi có phản hồi.";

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
  /** Batch id -> the numeric id the legacy pages use; stable when an older batch is undone (see publicBatchIds). */
  rankOf: ReadonlyMap<string, number>;
  /** Rank -> batch id. */
  batchOfRank: ReadonlyMap<number, string>;
  /** The engine's replay-order rank -> the stable number above (the engine numbers its history rows by replay order). */
  engineRank: ReadonlyMap<number, number>;
}

/** Posted samples older than this are not listened to (the page shows the keep-live window and recent history). */
export const POSTED_WINDOW_DAYS = 14;

/** Spark quotas reset around midnight Pacific time (14:00 or 15:00 in Vietnam, depending on US daylight saving). */
export function quotaResetAt(now: number): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  // shortcut: on a daylight-saving change day this is off by an hour, which only delays or advances one retry.
  return now - ((part("hour") * 60 + part("minute")) * 60 + part("second")) * 1000 - (now % 1000) + 86_400_000;
}

/** The reset time as the user reads it, in Vietnam time. */
export const quotaResetText = (now: number) =>
  new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(quotaResetAt(now));

const quotaMessage = (now: number) => `Đã dùng hết hạn mức đọc miễn phí trong ngày. Dữ liệu đã lưu trên máy vẫn xem được; hạn mức làm mới lúc ${quotaResetText(now)} giờ Việt Nam.`;
const SIGNED_OUT_MESSAGE = "Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.";

export const DENIED_MESSAGE = "Email này chưa được cấp quyền dùng dữ liệu đám mây. Hãy nhờ chủ ứng dụng thêm email của bạn vào danh sách được phép.";

const seenKey = (uid: string) => `ar.cloud.shardRev.${uid}`;
const outboxKey = (uid: string) => `ar.cloud.outbox.${uid}`;
const journalKey = (uid: string) => `ar.cloud.settingsJournal.${uid}`;

/** Everything this device keeps in localStorage for a user; sign-out calls it even when no store was started. */
export function clearLocalFor(storage: KeyValue, uid: string) {
  [seenKey(uid), outboxKey(uid), journalKey(uid), `ar.cloud.sampleHistory.${uid}`, LIVE_SESSION_KEY].forEach((key) => storage.removeItem(key));
}

const OWNER_KEY = "ar.cloud.owner";

/**
 * The LIVE being run is kept per device, not per user. A sign-out removes it; a session ended from outside does not, so
 * the same user finds it again, and another user must not.
 */
export function claimDevice(storage: KeyValue, uid: string) {
  const last = storage.getItem(OWNER_KEY);
  if (last === uid) return;
  if (last !== null) storage.removeItem(LIVE_SESSION_KEY);
  try {
    storage.setItem(OWNER_KEY, uid);
  } catch { /* storage is full: reports must still open, and the next start tries again */ }
}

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
  readonly journal: SettingsJournal;
  /** The session sets this so a permission error after the user vanished reads as "sign in", not "not allowlisted". */
  signedIn: () => boolean = () => true;
  /** Until when the server is not asked (the daily quota ran out); 0 when it may be. */
  private quotaUntil = 0;
  private readonly signatures = new Map<string, string>();
  private readonly revisionListeners = new Set<() => void>();
  private revisionTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly unsubscribers: Unsubscribe[] = [];
  disposed = false;
  private index: IndexDoc | null = null;
  private settingsDoc: SettingsDoc | null = null;
  /** A page was told that the first answer is missing, so it has to hear when that answer arrives. */
  private awaitingFirstAnswer = false;
  private sampleRecords = new Map<string, SampleRecord>();
  /** A sample listener ended on an error: what it last listed stays on screen but no longer follows any change. */
  private samplesFrozen = false;
  private sampleListeners = new Set<(items: SampleRecord[]) => void>();
  private readonly decoded = new Map<string, ChunkRow[] | null>();
  private cache: { shards: string; settings: string; stale: { shard: boolean }; folded: Promise<Loaded>; loaded: Promise<Loaded> } | null = null;
  private failure: CloudError | null = null;
  readonly ready: Promise<void>;
  private readyPieces: Promise<void>[] = [];

  constructor(db: Firestore, uid: string, storage: KeyValue = browserStorage()) {
    this.db = db;
    this.uid = uid;
    this.storage = storage;
    claimDevice(storage, uid);
    this.refs = refsFor(db, uid);
    this.outbox = new Outbox(storage, outboxKey(uid));
    this.journal = new SettingsJournal(storage, journalKey(uid));
    this.watchDoc(this.refs.index, "index", (data) => {
      assertKnownSchema(data as IndexDoc | undefined);
      this.index = (data as IndexDoc | undefined) ?? null;
      this.revised("index", JSON.stringify(this.index?.shards ?? {}));
    });
    this.watchDoc(this.refs.settings, "settings", (data, fromServer) => {
      assertKnownSchema(data as SettingsDoc | undefined);
      this.settingsDoc = (data as SettingsDoc | undefined) ?? null;
      this.revised("settings", JSON.stringify(data ?? null));
      if (fromServer) return this.refreshHistory(this.settingsDoc);
    });
    this.watchSamples();
    this.watchConnection();
    this.ready = Promise.all(this.readyPieces).then(() => undefined);
    this.ready.catch(() => undefined); // surfaced by loaded(); a listener error alone must not be an unhandled rejection
  }

  // ---- listeners ---------------------------------------------------------------------------------

  private fail(error: unknown) {
    if (error instanceof SchemaTooNew) this.failure = new CloudError(error.message, 409);
    else if ((error as FirestoreError)?.code === "permission-denied") this.failure = this.signedIn() ? new CloudError(DENIED_MESSAGE, 403) : new CloudError(SIGNED_OUT_MESSAGE, 401);
    else if ((error as FirestoreError)?.code === "resource-exhausted") {
      // Not a failure: what the cache holds stays readable, only fetching from the server stops until the reset.
      const now = Date.now();
      this.quotaUntil = quotaResetAt(now);
      addNotice({ id: "quota", tone: "warning", text: quotaMessage(now) });
    }
  }

  /** Runs `listener` (debounced) when the index or the settings changed after their first answer: other devices' imports, undos and edits. */
  onRevision(listener: () => void): () => void {
    this.revisionListeners.add(listener);
    return () => this.revisionListeners.delete(listener);
  }

  /** Nothing else announces that a fold made from a cached shard can now be redone: the index looks the same as before. */
  private watchConnection(events: EventTarget | undefined = globalThis.window) {
    const online = () => {
      if (this.cache?.stale.shard) this.announceRevision();
    };
    events?.addEventListener("online", online);
    this.onDispose(() => events?.removeEventListener("online", online));
  }

  private revised(kind: string, signature: string) {
    const before = this.signatures.get(kind);
    this.signatures.set(kind, signature);
    if (before === undefined || before === signature) return;
    this.announceRevision();
  }

  private announceRevision() {
    clearTimeout(this.revisionTimer);
    this.revisionTimer = setTimeout(() => this.revisionListeners.forEach((listener) => listener()), 250);
  }

  /** True while the daily quota is spent. */
  quotaSpent(now = Date.now()): boolean {
    return now < this.quotaUntil;
  }

  /** The quota ran out earlier and has reset since: listeners stopped on the error, so the session starts a new store. */
  quotaLifted(now = Date.now()): boolean {
    return this.quotaUntil > 0 && !this.quotaSpent(now);
  }

  /** One document from the server, or only from the cache while the daily quota is spent. */
  private async fetch(ref: DocumentReference): Promise<DocumentSnapshot> {
    try {
      return this.quotaSpent() ? await getDocFromCache(ref) : await getDoc(ref);
    } catch (error) {
      this.fail(error);
      if (this.quotaSpent()) throw new CloudError(quotaMessage(Date.now()), 429);
      throw error;
    }
  }

  private watchDoc(ref: DocumentReference, kind: ReadKind, apply: (data: unknown, fromServer: boolean) => Promise<void> | void) {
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
              let applied: Promise<void> | void;
              try {
                applied = apply(snap.data(), !snap.metadata.fromCache);
              } catch (error) {
                this.fail(error);
                return finish(error);
              }
              const body = JSON.stringify(snap.data() ?? null);
              if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites && (fromCache || body !== last)) countRead(kind);
              if (!snap.metadata.fromCache) last = body;
              fromCache = snap.metadata.fromCache;
              if (!snap.metadata.fromCache && kind === "settings" && this.awaitingFirstAnswer) {
                this.awaitingFirstAnswer = false;
                this.announceRevision();
              }
              if (!snap.metadata.fromCache || snap.metadata.hasPendingWrites) void Promise.resolve(applied).then(() => finish());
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

  /**
   * Open samples, the recently posted ones and whatever changed lately are listened to on the server (three queries;
   * the status+postedAt index serves the second, the last is on one field and needs none). Older posted samples (the history) are listened to in the local cache only, which also shows
   * this device's own edits at once, and refreshed from the server at most once a day: their read cost does not grow
   * with every reopen. `refreshHistory` runs on the settings' server answer, so an erase made elsewhere is seen at once.
   */
  private watchSamples() {
    const cutoff = Timestamp.fromMillis(Date.now() - POSTED_WINDOW_DAYS * 86_400_000);
    // The history first: when a document sits in two parts for a moment, the server-listened one wins the merge.
    const parts = new Map<string, Map<string, SampleRecord>>([["history", new Map()], ["changed", new Map()], ["todo", new Map()], ["posted", new Map()]]);
    const history = this.historyQuery(cutoff);
    const queries = {
      todo: query(this.refs.samples, where("status", "==", "todo")),
      posted: query(this.refs.samples, where("status", "==", "posted"), where("postedAt", ">=", cutoff)),
      history,
      // A sample another device just dated weeks back fits none of the above until the history is read again, up to a
      // day later. Two days back covers that day and a device clock that is off.
      changed: query(this.refs.samples, where("updatedAt", ">", Timestamp.fromMillis(Date.now() - 2 * 86_400_000))),
    };
    for (const [name, listened] of Object.entries(queries)) {
      const cacheOnly = name === "history";
      let settled = false;
      this.readyPieces.push(
        new Promise<void>((resolve) => {
          const timer = setTimeout(() => resolve(), FRESH_WAIT_MS);
          this.unsubscribers.push(
            onSnapshot(
              listened,
              { includeMetadataChanges: true, source: cacheOnly ? "cache" : "default" },
              (snap) => {
                if (!cacheOnly) countQuery("samples", snap);
                const records = snap.docs.map((d) => [d.id, { id: d.id, ...(d.data() as Omit<SampleRecord, "id">) }] as const);
                // Of the changed ones only posted samples: the open ones have their own listener, a deleted one is gone.
                parts.set(name, new Map(name === "changed" ? records.filter(([, record]) => record.status === "posted") : records));
                this.sampleRecords = new Map([...parts.values()].flatMap((part) => [...part]));
                this.sampleListeners.forEach((listener) => listener([...this.sampleRecords.values()]));
                if ((cacheOnly || !snap.metadata.fromCache) && !settled) {
                  settled = true;
                  clearTimeout(timer);
                  resolve();
                }
              },
              (error) => {
                this.samplesFrozen = true;
                this.fail(error);
                // Anything else (a missing index, once) would leave part of the samples out without a word.
                if (!this.failure && !this.quotaSpent()) {
                  console.error(`The "${name}" samples stopped loading.`, error);
                  addNotice({ id: "samples", tone: "danger", text: "Không tải được một phần danh sách hàng mẫu nên có thể thiếu mẫu. Hãy tải lại trang; nếu vẫn thấy thông báo này, báo cho chủ ứng dụng." });
                }
                resolve();
              },
            ),
          );
        }),
      );
    }
  }

  private historyQuery(cutoff = Timestamp.fromMillis(Date.now() - POSTED_WINDOW_DAYS * 86_400_000)) {
    return query(this.refs.samples, where("status", "==", "posted"), where("postedAt", "<", cutoff));
  }

  private historyKey = () => `ar.cloud.sampleHistory.${this.uid}`;

  private historyCheck: { epoch: string; done: Promise<void> } | undefined;

  /**
   * Reads the posted history from the server into the cache once a day (the cache listener above shows it), and at once
   * when the data was erased since: the cache still lists what no listener can report as gone. An erase removes the
   * accounts and new ones are dated later, so the oldest account's date tells, without a read of its own.
   */
  private refreshHistory(settings: SettingsDoc | null): Promise<void> {
    const epoch = String(Math.min(...Object.values(settings?.accounts ?? {}).map((account) => account.createdAt ?? 0)));
    if (this.historyCheck?.epoch !== epoch) this.historyCheck = { epoch, done: this.readHistory(epoch) };
    return this.historyCheck.done;
  }

  private async readHistory(epoch: string, now = Date.now()): Promise<void> {
    const [at, seen = epoch] = (this.storage.getItem(this.historyKey()) ?? "").split(":");
    const last = Number(at);
    if (seen === epoch && Number.isFinite(last) && last <= now && now - last < 86_400_000) return;
    await getDocsFromServer(this.historyQuery())
      .then((snap) => {
        countRead("samples", Math.max(1, snap.size));
        this.storage.setItem(this.historyKey(), `${now}:${epoch}`);
      })
      .catch((error) => this.fail(error)); // offline: the cache answers, and the next start tries again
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

  /** One sample: as listed, else read by its id. A sample on screen must stay editable even when no listener holds it. */
  async sample(id: string): Promise<SampleRecord | undefined> {
    const listed = this.sampleRecords.get(id);
    if (listed && !this.samplesFrozen) return listed;
    let snap: DocumentSnapshot;
    try {
      snap = await this.fetch(this.refs.sample(id));
    } catch (error) {
      if (listed) return listed;
      throw error;
    }
    countDoc("samples", snap);
    return snap.exists() ? { id, ...(snap.data() as Omit<SampleRecord, "id">) } : undefined;
  }

  /** `stop` runs when the session ends. */
  onDispose(stop: () => void) {
    this.unsubscribers.push(stop);
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.revisionTimer);
    this.unsubscribers.splice(0).forEach((unsubscribe) => unsubscribe());
  }

  /** Forgets what this device keeps in localStorage for the user (sign-out wipes the SDK cache the same way). */
  clearLocal() {
    clearLocalFor(this.storage, this.uid);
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
    // An acknowledged local write can precede its listener callback; read-your-writes comes from the SDK cache.
    try {
      const snap = await getDocFromCache(this.refs.settings);
      const data = snap.data() as SettingsDoc | undefined;
      assertKnownSchema(data);
      return data ?? {};
    } catch (error) {
      if ((error as FirestoreError)?.code !== "unavailable") throw error;
      if (this.settingsDoc) return this.settingsDoc;
      // The listener stopped on the quota error, so this answer cannot come by itself.
      if (this.quotaSpent()) throw new CloudError(quotaMessage(Date.now()), 429);
      // Neither the cache nor the server has said anything yet. "No accounts" would offer to set the app up from scratch.
      this.awaitingFirstAnswer = true;
      throw new CloudError(FIRST_ANSWER_MESSAGE, 503);
    }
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

  private seenKey = () => seenKey(this.uid);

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
  async readShards(index: IndexDoc | null, onStale?: () => void): Promise<Map<string, ShardDoc>> {
    const shards = new Map<string, ShardDoc>();
    const seen = this.seenRevs();
    await Promise.all(
      Object.entries(index?.shards ?? {}).map(async ([shardId, rev]) => {
        const ref = this.refs.shard(shardId);
        let snap: DocumentSnapshot | null = null;
        if (seen[shardId] === rev) snap = await getDocFromCache(ref).catch(() => null);
        if (!snap?.exists()) {
          snap = await this.fetch(ref);
          countDoc("shard", snap);
          if (!snap.metadata.fromCache) this.rememberRev(shardId, rev);
          else onStale?.();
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
      snap = await this.fetch(ref);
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

  /**
   * The report model of the current index and settings. The history is folded once per revision of the shards; accounts
   * and targets change no line, so a new revision of them is only attached to the folded model.
   */
  async loaded(): Promise<Loaded> {
    await this.ready.catch(() => undefined);
    this.assertAllowed();
    const settings = this.settingsDoc ?? {};
    const shards = JSON.stringify(this.index?.shards ?? {});
    const reportSettings = { accounts: settings.accounts ?? {}, targets: settings.targets ?? {} } as ReportSettings;
    const key = JSON.stringify(reportSettings);
    // A fold made from a cached copy of a newer shard holds old figures: fold again once the network can be asked.
    const retry = () => this.cache!.stale.shard && (typeof navigator === "undefined" || navigator.onLine !== false) && !this.quotaSpent();
    const held = this.cache?.shards === shards && !retry() ? this.cache : null;
    if (!held || held.settings !== key) {
      const stale = held?.stale ?? { shard: false };
      const folded = held?.folded ?? this.build(this.index, () => (stale.shard = true));
      const loaded = folded.then((built) => ({ ...built, model: { ...built.model, settings: reportSettings } }));
      this.cache = { shards, settings: key, stale, folded, loaded };
      loaded.catch(() => {
        if (this.cache?.loaded === loaded) this.cache = null; // a failed load must not stick
      });
    }
    return this.cache!.loaded;
  }

  /** Everything that comes from the shards; `model.settings` is left empty for `loaded` to fill. */
  private async build(index: IndexDoc | null, onStale: () => void): Promise<Loaded> {
    const shards = await this.readShards(index, onStale);
    const live = liveEntries(shards, (id, shardIds) =>
      addNotice({ id: `duplicate:${id}`, tone: "warning", text: `Một lần nhập được ghi ở nhiều nơi (${shardIds.join(", ")}); số liệu chỉ tính bản mới nhất.` }),
    );
    const rows = new Map<string, ChunkRow[] | null>();
    await Promise.all(live.map(async (item) => rows.set(item.id, await this.entryRows(item))));
    const { input, metas, missing } = assemble(live, (item) => rows.get(item.id) ?? null);
    for (const item of missing) {
      addNotice({ id: `reimport:${item.id}`, tone: "warning", text: `Lần nhập "${item.entry.filename}" cần được nhập lại: thiếu dữ liệu trên đám mây nên chưa tính vào số liệu.` });
    }
    live.filter((item) => !missing.includes(item)).forEach((item) => removeNotice(`reimport:${item.id}`));
    const folded = fold(input);
    const model = buildReportModel(input, metas, { accounts: {}, targets: {} }, folded);
    const publicIds = publicBatchIds(model.batches);
    return {
      input,
      model,
      fold: folded,
      live: live.filter((item) => !missing.includes(item)),
      rankOf: publicIds,
      batchOfRank: new Map([...publicIds].map(([id, n]) => [n, id])),
      engineRank: new Map(model.batches.map((b) => [b.rank, publicIds.get(b.id)!])),
    };
  }
}
