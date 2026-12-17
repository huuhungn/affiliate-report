import { collection, doc, type Firestore } from "firebase/firestore";

/** Every document path of one user (docs/FIRESTORE-ARCHITECTURE.md, "Document model"). */
export function refsFor(db: Firestore, uid: string) {
  return {
    user: doc(db, "users", uid),
    index: doc(db, "users", uid, "meta", "index"),
    settings: doc(db, "users", uid, "meta", "settings"),
    shard: (shardId: string) => doc(db, "users", uid, "manifest", shardId),
    chunk: (chunkId: string) => doc(db, "users", uid, "chunks", chunkId),
    samples: collection(db, "users", uid, "samples"),
    sample: (id: string) => doc(db, "users", uid, "samples", id),
    device: (deviceId: string) => doc(db, "users", uid, "devices", deviceId),
    migration: (deviceId: string) => doc(db, "users", uid, "meta", `migration_${deviceId}`),
  };
}

export type Refs = ReturnType<typeof refsFor>;
