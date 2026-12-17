// Counts the documents the server sent us (what Spark bills), per kind. `window.__cloudMeter` exists in emulator builds
// only, so the read-budget e2e can assert "warm reopen: at most 40 server reads and no chunk read".
import type { DocumentSnapshot, QuerySnapshot } from "firebase/firestore";

export type ReadKind = "index" | "settings" | "shard" | "chunk" | "samples" | "other";

export interface CloudMeter {
  reads: Record<ReadKind, number>;
  readonly total: number;
  reset(): void;
}

function create(): CloudMeter {
  const zero = (): Record<ReadKind, number> => ({ index: 0, settings: 0, shard: 0, chunk: 0, samples: 0, other: 0 });
  const meter: CloudMeter = {
    reads: zero(),
    get total() {
      return Object.values(meter.reads).reduce((sum, count) => sum + count, 0);
    },
    reset() {
      meter.reads = zero();
    },
  };
  return meter;
}

export const meter = create();

export function countRead(kind: ReadKind, documents = 1) {
  meter.reads[kind] += documents;
}

/** A getDoc answer: one read when it came from the server (a missing document bills one too). */
export function countDoc(kind: ReadKind, snap: DocumentSnapshot) {
  if (!snap.metadata.fromCache) countRead(kind);
}

/** A query answer: every document the server sent, counting a metadata-only change as the upper bound of a resumed listener. */
export function countQuery(kind: ReadKind, snap: QuerySnapshot) {
  if (!snap.metadata.fromCache) countRead(kind, snap.docChanges({ includeMetadataChanges: true }).length);
}

// The flag is read here, not through firebase-config, so the bundler sees a literal and drops the branch from releases.
if (process.env.NEXT_PUBLIC_FIREBASE_EMULATOR === "1" && typeof window !== "undefined") (window as unknown as { __cloudMeter: CloudMeter }).__cloudMeter = meter;
