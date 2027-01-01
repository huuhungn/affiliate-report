import { collection, doc, type Firestore } from "firebase/firestore";

/** Every document path of one user (docs/FIRESTORE-ARCHITECTURE.md, "Document model"). */
export function refsFor(db: Firestore, uid: string) {
  return {
    index: doc(db, "users", uid, "meta", "index"),
    settings: doc(db, "users", uid, "meta", "settings"),
    manifest: collection(db, "users", uid, "manifest"),
    shard: (shardId: string) => doc(db, "users", uid, "manifest", shardId),
    chunks: collection(db, "users", uid, "chunks"),
    chunk: (chunkId: string) => doc(db, "users", uid, "chunks", chunkId),
    samples: collection(db, "users", uid, "samples"),
    sample: (id: string) => doc(db, "users", uid, "samples", id),
    devices: collection(db, "users", uid, "devices"),
    device: (deviceId: string) => doc(db, "users", uid, "devices", deviceId),
    meta: collection(db, "users", uid, "meta"),
  };
}

export type Refs = ReturnType<typeof refsFor>;
