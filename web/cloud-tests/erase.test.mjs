import assert from "node:assert/strict";
import test, { after } from "node:test";
import { deleteApp, initializeApp } from "firebase/app";
import { connectAuthEmulator, inMemoryPersistence, initializeAuth, signInWithEmailAndPassword } from "firebase/auth";
import { connectFirestoreEmulator, initializeFirestore, memoryLocalCache, memoryLruGarbageCollector } from "firebase/firestore";
import { adminList, client, device, fixture, mod, PASSWORD, resetEmulators, stop, OWNER } from "./harness.mjs";

const { emulatorHosts, firebaseConfig } = await import("../src/lib/firebase-config.ts");
const { eraseCloudData, eraseAccount, reauthenticate } = await import("../src/lib/cloud/erase.ts");
const { createAccount, createSamples, deleteSample, saveTarget } = mod.commands;
const NOW = Date.now();
const DEADLINE = "2027-01-10T10:00:00+07:00";

const clients = [];
after(async () => {
  for (const c of clients) await stop(c).catch(() => undefined);
});

async function seeded(name) {
  const c = await client(name);
  clients.push(c);
  await c.store.ready;
  await createAccount(c.store, { code: "SARAH.REIGN", display_name: "Sarah" });
  await saveTarget(c.store, "SARAH.REIGN", "2026-12", 1_000_000);
  await mod.importer.importFile(c.store, { account: "SARAH.REIGN", filename: "affiliate_orders_e2e-sample.xlsx", bytes: fixture("affiliate_orders_e2e-sample.xlsx"), device });
  const [kept, gone] = await createSamples(c.store, c.ids, { account: "SARAH.REIGN", product_names: ["Shirt", "Hat"], deadline_at: DEADLINE }, NOW);
  await deleteSample(c.store, c.ids, gone.id, NOW + 1);
  assert.ok(kept);
  return c;
}

const leftovers = async (uid) => {
  const found = {};
  for (const name of ["chunks", "manifest", "samples", "devices", "meta"]) found[name] = await adminList(`users/${uid}/${name}`);
  return found;
};
const empty = { chunks: [], manifest: [], samples: [], devices: [], meta: [] };

test("an interrupted erase is finished by running it again, and leaves no document behind", async () => {
  await resetEmulators();
  const c = await seeded("erase-data");
  const before = await leftovers(c.uid);
  assert.ok(before.chunks.length && before.manifest.length && before.samples.length === 2 && before.meta.includes("index"), JSON.stringify(before));

  await assert.rejects(eraseCloudData(c.store, (step) => {
    if (step === "manifest") throw new Error("app closed");
  }));
  const half = await leftovers(c.uid);
  assert.deepEqual([half.chunks, half.samples], [[], []]);
  assert.ok(half.manifest.length && half.meta.includes("index"), "the index stays until the end");

  await eraseCloudData(c.store);
  assert.deepEqual(await leftovers(c.uid), empty);
  await eraseCloudData(c.store); // nothing left: a repeat is harmless
});

test("erasing the account removes the data and the sign-in; a recent-login demand is answered by re-authenticating", async () => {
  await resetEmulators();
  const c = await seeded("erase-account");
  await reauthenticate(c.cloud.auth.currentUser, PASSWORD, null);
  const steps = [];
  let wrote = false;
  const result = await eraseAccount(c.cloud, c.store, (step) => {
    steps.push(step);
    // Another device adds a sample after this run swept the samples: the next pass must find and remove it.
    if (step === "devices" && !wrote) {
      wrote = true;
      return createSamples(c.store, c.ids, { account: "SARAH.REIGN", product_names: ["Late"], deadline_at: DEADLINE }, NOW + 2).catch(() => undefined);
    }
  });
  assert.deepEqual(result, { status: "done" });
  assert.deepEqual(steps.slice(-6), ["chunks", "samples", "manifest", "devices", "settings", "account"]);
  assert.ok(steps.length > 6, "a second pass ran");
  assert.deepEqual(await leftovers(c.uid), empty);
  assert.equal(c.cloud.auth.currentUser, null);
  const again = mod.app.openCloud("erase-account-again");
  await assert.rejects(mod.auth.signIn(again, OWNER, PASSWORD), (error) => /user-not-found|invalid-credential/.test(error.code));
  await mod.app.closeCloud(again);
});

test("a device that was closed during an erase shows the new import, not the erased orders it still holds", async () => {
  await resetEmulators();
  const a = await seeded("erase-other-device");
  // The app's cache survives a restart; the default one in Node forgets a document once nothing listens to it.
  const app = initializeApp(firebaseConfig, "erase-closed-device");
  const auth = initializeAuth(app, { persistence: inMemoryPersistence });
  connectAuthEmulator(auth, emulatorHosts.auth, { disableWarnings: true });
  const db = initializeFirestore(app, { localCache: memoryLocalCache({ garbageCollector: memoryLruGarbageCollector() }) });
  connectFirestoreEmulator(db, emulatorHosts.firestoreHost, emulatorHosts.firestorePort);
  await signInWithEmailAndPassword(auth, OWNER, PASSWORD);
  const storage = mod.store.memoryStorage();
  const files = async (store) => (await store.loaded()).model.batches.map((batch) => batch.filename);
  let b = new mod.store.CloudStore(db, a.uid, storage);
  try {
    assert.deepEqual(await files(b), ["affiliate_orders_e2e-sample.xlsx"]);
    b.dispose();

    await eraseCloudData(a.store);
    await createAccount(a.store, { code: "SARAH.REIGN", display_name: "Sarah" });
    a.store.invalidate();
    await mod.importer.importFile(a.store, { account: "SARAH.REIGN", filename: "affiliate_orders_e2e-hours.xlsx", bytes: fixture("affiliate_orders_e2e-hours.xlsx"), device });

    b = new mod.store.CloudStore(db, a.uid, storage);
    assert.deepEqual(await files(b), ["affiliate_orders_e2e-hours.xlsx"]);
  } finally {
    b.dispose();
    await deleteApp(app);
  }
});
