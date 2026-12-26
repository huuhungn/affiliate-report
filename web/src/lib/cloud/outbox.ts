// Mirror of the sample writes still waiting for the server (docs/FIRESTORE-ARCHITECTURE.md, "Offline behavior and
// outbox"). The SDK queues offline writes in IndexedDB; this small localStorage copy lets a restarted app compare each
// of them with the server and raise a visible notice for the ones the server did not take, never a silent drop.
export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Sample fields as written: dates are epoch ms, everything JSON-safe. */
export type SampleFields = Record<string, string | number | boolean | null>;

export interface OutboxEntry {
  /** The sample document id. */
  id: string;
  /** Fields this write set, by their document names. */
  fields: SampleFields;
  /** The LWW clock the write carried (epoch ms). */
  clientUpdatedAt: number;
  status: "pending" | "rejected";
  reason?: string;
}

export class Outbox {
  private readonly storage: KeyValue;
  private readonly key: string;

  constructor(storage: KeyValue, key: string) {
    this.storage = storage;
    this.key = key;
  }

  list(): OutboxEntry[] {
    try {
      const parsed = JSON.parse(this.storage.getItem(this.key) ?? "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private save(entries: OutboxEntry[]) {
    if (entries.length) this.storage.setItem(this.key, JSON.stringify(entries));
    else this.storage.removeItem(this.key);
  }

  /** Records a write; a later edit of the same sample merges into it and keeps the newest clock. */
  put(id: string, fields: SampleFields, clientUpdatedAt: number) {
    const entries = this.list();
    const mine = entries.find((entry) => entry.id === id && entry.status === "pending");
    if (mine) {
      mine.fields = { ...mine.fields, ...fields };
      mine.clientUpdatedAt = Math.max(mine.clientUpdatedAt, clientUpdatedAt);
    } else entries.push({ id, fields, clientUpdatedAt, status: "pending" });
    this.save(entries);
  }

  /** The server took the write with this clock; a newer queued edit of the same sample stays. */
  ack(id: string, clientUpdatedAt: number) {
    this.save(this.list().filter((entry) => !(entry.id === id && entry.status === "pending" && entry.clientUpdatedAt <= clientUpdatedAt)));
  }

  /** The server refused the write: it stays listed as rejected until the user dismisses it. */
  reject(id: string, reason: string) {
    this.save(this.list().map((entry) => (entry.id === id && entry.status === "pending" ? { ...entry, status: "rejected", reason } : entry)));
  }

  dismiss(id: string) {
    this.save(this.list().filter((entry) => !(entry.id === id && entry.status === "rejected")));
  }

  pending(): OutboxEntry[] {
    return this.list().filter((entry) => entry.status === "pending");
  }
}

/** A sample document reduced to the outbox's field names (timestamps in ms), or null when it does not exist. */
export type ServerSample = { status: string; clientUpdatedAt: number; fields: SampleFields } | null;

export type Verdict = { kind: "match" } | { kind: "behind" } | { kind: "rejected"; reason: string };

/** Compares one pending write with the server's copy of its sample. */
export function judge(entry: OutboxEntry, server: ServerSample): Verdict {
  const deleting = entry.fields.status === "deleted";
  if (!server) return entry.fields.createdAt === undefined ? { kind: "rejected", reason: "Mẫu này không còn trên máy chủ." } : { kind: "behind" };
  if (server.status === "deleted" && !deleting) return { kind: "rejected", reason: "Mẫu đã bị xoá ở thiết bị khác nên chỉnh sửa này không được lưu." };
  if (server.clientUpdatedAt < entry.clientUpdatedAt) return { kind: "behind" };
  const same = Object.entries(entry.fields).every(([name, value]) => (server.fields[name] ?? null) === value);
  if (same) return { kind: "match" };
  return { kind: "rejected", reason: "Mẫu đã được sửa muộn hơn ở thiết bị khác nên chỉnh sửa này không được lưu." };
}

/** Marks a field a settings write deleted (a JSON journal cannot hold the SDK's deleteField sentinel). */
export const DELETED = "__deleted__";

export interface SettingsEntry {
  id: string;
  /** Field path segments and the value written there (DELETED for a removal). */
  writes: [string[], unknown][];
}

// Firestore hands maps back with sorted keys, so compare with sorted keys on both sides.
const canonical = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, canonical(v)])) : value;
const sameJson = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/** What is left to expect of a written value once `later` entries of this device wrote the same path, a parent or a part of it. */
function expected(path: string[], value: unknown, later: readonly SettingsEntry[]): { value: unknown } | null {
  const result = structuredClone(value);
  for (const [other, newer] of later.flatMap((entry) => entry.writes)) {
    if (!other.every((segment, index) => index >= path.length || segment === path[index])) continue;
    if (other.length <= path.length || !result || typeof result !== "object") return null;
    const inner = other.slice(path.length);
    const last = inner.pop()!;
    let at = result as Record<string, unknown>;
    for (const segment of inner) at = (at[segment] ??= {}) as Record<string, unknown>;
    if (newer === DELETED) delete at[last];
    else at[last] = newer;
  }
  return { value: result };
}

/**
 * Whether the settings document already holds every field a journal entry wrote. Timestamps compare as written (ms).
 * What a `later` entry of this device wrote again is expected in its newer form.
 */
export function settingsMatch(data: Record<string, unknown> | undefined, entry: SettingsEntry, later: readonly SettingsEntry[] = []): boolean {
  return entry.writes.every(([path, written]) => {
    const want = expected(path, written, later);
    if (!want) return true;
    let at: unknown = data;
    for (const segment of path) at = at && typeof at === "object" ? (at as Record<string, unknown>)[segment] : undefined;
    return want.value === DELETED ? at === undefined : sameJson(at, want.value);
  });
}

/** The settings counterpart of the Outbox: writes the SDK took but the server has not acknowledged yet. */
export class SettingsJournal {
  private readonly storage: KeyValue;
  private readonly key: string;

  constructor(storage: KeyValue, key: string) {
    this.storage = storage;
    this.key = key;
  }

  /** Everything put through this instance, answered or not: a check that began earlier counts it as later. */
  readonly added: SettingsEntry[] = [];

  list(): SettingsEntry[] {
    try {
      const parsed = JSON.parse(this.storage.getItem(this.key) ?? "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private save(entries: SettingsEntry[]) {
    if (entries.length) this.storage.setItem(this.key, JSON.stringify(entries));
    else this.storage.removeItem(this.key);
  }

  put(entry: SettingsEntry) {
    this.added.push(entry);
    this.save([...this.list(), entry].slice(-50)); // shortcut: only the newest 50 unacknowledged edits are remembered
  }

  /** The write was settled (taken or refused); either way it is no longer waiting. */
  ack(id: string) {
    this.save(this.list().filter((entry) => entry.id !== id));
  }
}
