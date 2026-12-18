// "Delete my data" (replaces the legacy /api/v1/admin/reset-data): removes every document of the signed-in user, then
// the sign-in account itself. Each step reads what is left on the server, so a run that stopped half way (no network,
// app closed, `auth/requires-recent-login`) is finished by running it again. Nothing here is undone: the caller asks
// for a typed confirmation and offers the backup first.
import { deleteUser, EmailAuthProvider, GoogleAuthProvider, reauthenticateWithCredential, reauthenticateWithPopup, type User } from "firebase/auth";
import { getDocsFromServer, limit, query, serverTimestamp, Timestamp, type DocumentReference, type QuerySnapshot } from "firebase/firestore";
import { androidGoogleSignIn } from "../android-native.ts";
import type { Cloud } from "./app.ts";
import { chunkIds, type ShardDoc } from "./entries.ts";
import { CloudError } from "./sample-model.ts";
import { quotaResetText, type CloudStore } from "./store.ts";
import { createBatch, type Batch } from "./write.ts";

/** One step of the run, for the progress line. */
export type EraseStep = "chunks" | "samples" | "manifest" | "devices" | "settings" | "account";

/** Firestore takes at most 500 writes in one batch. */
const PER_BATCH = 400;

const quotaError = () => new CloudError(`Đã dùng hết hạn mức miễn phí trong ngày. Chưa xoá xong; hãy chạy lại sau ${quotaResetText(Date.now())} giờ Việt Nam.`, 429);

const commit = (batch: Batch) =>
  batch.commit().catch((error) => {
    throw (error as { code?: string })?.code === "resource-exhausted" ? quotaError() : error;
  });

async function removeAll(store: CloudStore, refs: DocumentReference[]): Promise<number> {
  for (let offset = 0; offset < refs.length; offset += PER_BATCH) {
    const batch = createBatch(store.db);
    refs.slice(offset, offset + PER_BATCH).forEach((ref) => batch.delete(ref));
    await commit(batch);
  }
  return refs.length;
}

const server = <T>(snap: Promise<QuerySnapshot<T>>) =>
  snap.catch((error) => {
    const code = (error as { code?: string })?.code;
    if (code === "permission-denied") throw error;
    throw code === "resource-exhausted" ? quotaError() : new CloudError("Cần kết nối mạng để xoá dữ liệu trên đám mây. Chưa xoá xong; hãy chạy lại khi có mạng.", 503);
  });

/**
 * Deletes every Firestore document of the user. Chunks go first, by the ids the manifest derives (no chunk payload is
 * downloaded), then a sweep of the chunk collection catches what no manifest names (normally nothing, one read).
 * Live samples become tombstones before they are removed: the rules only let a tombstone be deleted.
 */
export async function eraseCloudData(store: CloudStore, onStep: (step: EraseStep) => void | Promise<void> = () => undefined, now = Date.now()): Promise<number> {
  let found = 0;
  await onStep("chunks");
  const manifest = await server(getDocsFromServer(store.refs.manifest));
  const derived = manifest.docs.flatMap((doc) =>
    Object.entries((doc.data() as ShardDoc).batches ?? {}).flatMap(([batchId, entry]) => [
      ...chunkIds(batchId, entry.attemptId, Math.max(entry.plannedChunkCount ?? 0, entry.chunkCount ?? 0)),
      ...(entry.staleAttempts ?? []).flatMap((stale) => chunkIds(batchId, stale.attemptId, stale.plannedChunkCount)),
    ]),
  );
  await removeAll(store, derived.map((id) => store.refs.chunk(id))); // derived ids may name chunks long gone: not counted
  for (;;) {
    const left = await server(getDocsFromServer(query(store.refs.chunks, limit(20))));
    if (left.empty) break;
    found += await removeAll(store, left.docs.map((doc) => doc.ref));
  }

  await onStep("samples");
  const samples = await server(getDocsFromServer(store.refs.samples));
  const live = samples.docs.filter((doc) => doc.data().status !== "deleted");
  for (let offset = 0; offset < live.length; offset += PER_BATCH) {
    const batch = createBatch(store.db);
    for (const doc of live.slice(offset, offset + PER_BATCH)) {
      const previous = (doc.data().clientUpdatedAt as Timestamp | undefined)?.toMillis() ?? 0;
      batch.updateFields(doc.ref, [
        [["status"], "deleted"],
        [["clientUpdatedAt"], Timestamp.fromMillis(Math.max(now, previous))],
        [["updatedAt"], serverTimestamp()],
      ]);
    }
    await commit(batch);
  }
  found += await removeAll(store, samples.docs.map((doc) => doc.ref));

  await onStep("manifest");
  found += await removeAll(store, manifest.docs.map((doc) => doc.ref));
  await onStep("devices");
  found += await removeAll(store, (await server(getDocsFromServer(store.refs.devices))).docs.map((doc) => doc.ref));
  await onStep("settings");
  // The index goes last of the data: while it is there, other devices still see where the data was.
  const meta = await server(getDocsFromServer(store.refs.meta));
  const index = meta.docs.filter((doc) => doc.id === "index").map((doc) => doc.ref);
  found += await removeAll(store, meta.docs.filter((doc) => doc.id !== "index").map((doc) => doc.ref));
  await removeAll(store, [store.refs.user]); // never read (no rule-free way to list it): not counted
  found += await removeAll(store, index);
  store.clearLocal();
  return found;
}

/** Sweeps until a whole pass finds nothing, so a write another device made during the run is not left behind. */
export async function eraseUntilEmpty(store: CloudStore, onStep?: (step: EraseStep) => void | Promise<void>, passes = 3): Promise<void> {
  for (let pass = 0; pass < passes; pass++) {
    if ((await eraseCloudData(store, onStep)) === 0) return;
  }
  throw new CloudError("Một thiết bị khác vẫn đang ghi dữ liệu vào tài khoản này. Hãy đăng xuất ở các thiết bị khác rồi xoá lại; tài khoản đăng nhập chưa bị xoá.", 409);
}

/** Signs the user in again with the method they used, when Firebase wants a recent sign-in to delete the account. */
export async function reauthenticate(user: User, password: string | null, nativeIdToken: (() => Promise<string>) | null = androidGoogleSignIn()): Promise<void> {
  if (password !== null) {
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email ?? "", password));
    return;
  }
  if (nativeIdToken) await reauthenticateWithCredential(user, GoogleAuthProvider.credential(await nativeIdToken()));
  else await reauthenticateWithPopup(user, new GoogleAuthProvider());
}

export type EraseResult = { status: "done" } | { status: "needs-recent-login"; methods: ("password" | "google")[] };

/** Data first, then the sign-in account. Repeat after `needs-recent-login` once `reauthenticate` succeeded. */
export async function eraseAccount(cloud: Cloud, store: CloudStore, onStep?: (step: EraseStep) => void | Promise<void>): Promise<EraseResult> {
  const user = cloud.auth.currentUser;
  if (!user || user.uid !== store.uid) throw new CloudError("Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.", 401);
  await eraseUntilEmpty(store, onStep);
  await onStep?.("account");
  try {
    await deleteUser(user);
  } catch (error) {
    if ((error as { code?: string })?.code !== "auth/requires-recent-login") throw error;
    const methods = user.providerData.flatMap((info) => (info.providerId === "password" ? ["password" as const] : info.providerId === "google.com" ? ["google" as const] : []));
    return { status: "needs-recent-login", methods };
  }
  return { status: "done" };
}
