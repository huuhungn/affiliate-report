// What "delete my data" of v3.0 to v3.12 did to the cloud. The app no longer offers it, but a phone or computer that was
// not updated still can, so every other device has to cope with data that is suddenly gone.
import { getDocsFromServer, limit, query, serverTimestamp, Timestamp } from "firebase/firestore";

const { chunkIds } = await import("../src/lib/cloud/entries.ts");
const { clearLocalFor } = await import("../src/lib/cloud/store.ts");
const { createBatch } = await import("../src/lib/cloud/write.ts");

async function removeAll(store, refs) {
  if (!refs.length) return;
  const batch = createBatch(store.db);
  refs.forEach((ref) => batch.delete(ref));
  await batch.commit();
}

/** Deletes every Firestore document of the user: chunks, samples, shards, devices, then `meta` with the index last. */
export async function eraseCloudData(store) {
  const manifest = await getDocsFromServer(store.refs.manifest);
  const derived = manifest.docs.flatMap((doc) => Object.entries(doc.data().batches ?? {}).flatMap(([batchId, entry]) => chunkIds(batchId, entry.attemptId, Math.max(entry.plannedChunkCount ?? 0, entry.chunkCount ?? 0))));
  await removeAll(store, derived.map((id) => store.refs.chunk(id)));
  await removeAll(store, (await getDocsFromServer(query(store.refs.chunks, limit(20)))).docs.map((doc) => doc.ref));

  // The rules only let a tombstone be deleted.
  const samples = await getDocsFromServer(store.refs.samples);
  const live = samples.docs.filter((doc) => doc.data().status !== "deleted");
  if (live.length) {
    const batch = createBatch(store.db);
    for (const doc of live) {
      batch.updateFields(doc.ref, [
        [["status"], "deleted"],
        [["clientUpdatedAt"], Timestamp.fromMillis(Math.max(Date.now(), doc.data().clientUpdatedAt.toMillis()))],
        [["updatedAt"], serverTimestamp()],
      ]);
    }
    await batch.commit();
  }
  await removeAll(store, samples.docs.map((doc) => doc.ref));

  await removeAll(store, manifest.docs.map((doc) => doc.ref));
  await removeAll(store, (await getDocsFromServer(store.refs.devices)).docs.map((doc) => doc.ref));
  const meta = (await getDocsFromServer(store.refs.meta)).docs;
  await removeAll(store, meta.filter((doc) => doc.id !== "index").map((doc) => doc.ref));
  await removeAll(store, meta.filter((doc) => doc.id === "index").map((doc) => doc.ref));
  clearLocalFor(store.storage, store.uid);
}
