// The only module that writes Firestore fields. Account codes contain "." (SARAH.REIGN) and the SDK reads a dotted
// string as a nested path, so a write names its field as segments (see field-paths.ts) and this module builds the
// `FieldPath`. eslint.config.mjs forbids importing updateDoc, setDoc, writeBatch, runTransaction and FieldPath from
// the SDK anywhere else, and the batch and transaction wrappers below hide the raw `.update`, so no caller can
// hand the SDK a string path. Reads: a query on a map key builds its field with `fieldPath(...segments)` the same way.
import {
  FieldPath,
  runTransaction,
  setDoc,
  updateDoc,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type SetOptions,
} from "firebase/firestore";

/** A field path as segments, at least one; no segment is parsed, so "SARAH.REIGN" stays one key. */
export type Segments = readonly [string, ...string[]];
export type FieldWrite = readonly [path: Segments, value: unknown];

export function fieldPath(...segments: Segments): FieldPath {
  if (!segments.length) throw new TypeError("a field path needs at least one segment");
  return new FieldPath(...segments); // the SDK itself refuses an empty segment
}

function pairs(writes: readonly FieldWrite[]): [FieldPath, unknown, ...unknown[]] {
  if (!writes.length) throw new TypeError("a field update needs at least one field");
  return writes.flatMap(([path, value]) => [fieldPath(...path), value]) as [FieldPath, unknown, ...unknown[]];
}

/** `updateDoc` of several fields at once, each named by its segments. */
export function updateFields(ref: DocumentReference, writes: readonly FieldWrite[]): Promise<void> {
  const [first, value, ...rest] = pairs(writes);
  return updateDoc(ref, first, value, ...rest);
}

/** `setDoc` that merges only the fields named by `paths`; `data` carries their values. */
export function setMergedFields(ref: DocumentReference, data: DocumentData, paths: readonly Segments[]): Promise<void> {
  const options: SetOptions = { mergeFields: paths.map((path) => fieldPath(...path)) };
  return setDoc(ref, data, options);
}

/** `setDoc` of a whole document (replaces it). */
export const setWhole = (ref: DocumentReference, data: DocumentData): Promise<void> => setDoc(ref, data);

export interface FieldWriter<Self> {
  updateFields(ref: DocumentReference, writes: readonly FieldWrite[]): Self;
  setWhole(ref: DocumentReference, data: DocumentData): Self;
}

export interface Batch extends FieldWriter<Batch> {
  delete(ref: DocumentReference): Batch;
  commit(): Promise<void>;
}

export function createBatch(db: Firestore): Batch {
  const raw = writeBatch(db);
  const batch: Batch = {
    updateFields(ref, writes) {
      const [first, value, ...rest] = pairs(writes);
      raw.update(ref, first, value, ...rest);
      return batch;
    },
    setWhole(ref, data) {
      raw.set(ref, data);
      return batch;
    },
    delete(ref) {
      raw.delete(ref);
      return batch;
    },
    commit: () => raw.commit(),
  };
  return batch;
}

export interface Tx extends FieldWriter<Tx> {
  get(ref: DocumentReference): Promise<DocumentSnapshot>;
}

/** `runTransaction` with a transaction that can only write through field segments. */
export function runTx<T>(db: Firestore, work: (tx: Tx) => Promise<T>): Promise<T> {
  return runTransaction(db, (raw) => {
    const tx: Tx = {
      get: (ref) => raw.get(ref),
      updateFields(ref, writes) {
        const [first, value, ...rest] = pairs(writes);
        raw.update(ref, first, value, ...rest);
        return tx;
      },
      setWhole(ref, data) {
        raw.set(ref, data);
        return tx;
      },
    };
    return work(tx);
  });
}
