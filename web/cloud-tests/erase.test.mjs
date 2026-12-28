import assert from "node:assert/strict";
import test, { after } from "node:test";
import { deleteApp, initializeApp } from "firebase/app";
import { connectAuthEmulator, inMemoryPersistence, initializeAuth, signInWithEmailAndPassword } from "firebase/auth";
import { connectFirestoreEmulator, disableNetwork, enableNetwork, initializeFirestore, memoryLocalCache, memoryLruGarbageCollector } from "firebase/firestore";
import { adminList, client, device, fixture, mod, PASSWORD, PROJECT, resetEmulators, stop, OWNER } from "./harness.mjs";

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

/** A second device whose cache survives a restart, like the app's (the default one in Node forgets a document once nothing listens to it). */
async function otherDevice(name) {
  const app = initializeApp(firebaseConfig, name);
  const auth = initializeAuth(app, { persistence: inMemoryPersistence });
  connectAuthEmulator(auth, emulatorHosts.auth, { disableWarnings: true });
  const db = initializeFirestore(app, { localCache: memoryLocalCache({ garbageCollector: memoryLruGarbageCollector() }) });
  connectFirestoreEmulator(db, emulatorHosts.firestoreHost, emulatorHosts.firestorePort);
  await signInWithEmailAndPassword(auth, OWNER, PASSWORD);
  return { app, db };
}

test("a device that was closed during an erase shows the new import, not the erased orders it still holds", async () => {
  await resetEmulators();
  const a = await seeded("erase-other-device");
  const { app, db } = await otherDevice("erase-closed-device");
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

/** Dates a sample's last change weeks back: the "changed lately" listener must not be what finds it. */
async function age(uid, id) {
  const path = `projects/${PROJECT}/databases/(default)/documents/users/${uid}/samples/${id}`;
  const response = await fetch(`http://127.0.0.1:8088/v1/${path}?updateMask.fieldPaths=updatedAt`, {
    method: "PATCH",
    headers: { authorization: "Bearer owner", "content-type": "application/json" },
    body: JSON.stringify({ fields: { updatedAt: { timestampValue: new Date(NOW - 20 * 86_400_000).toISOString() } } }),
  });
  assert.ok(response.ok, `ageing failed: ${response.status}`);
}

/** What a second device lists of everything an erase removes; the sign-in's device records are never listed by the app. */
async function listed(store) {
  const settings = await store.settings();
  return {
    samples: (await store.samples()).length,
    imports: (await store.loaded()).model.batches.length,
    accounts: Object.keys(settings.accounts ?? {}).length,
    targets: Object.keys(settings.targets ?? {}).length,
    notes: Object.keys(settings.prefs?.day_notes ?? {}).length,
    fund: Object.keys(settings.prefs?.dream_fund ?? {}).length,
    mappings: Object.keys(settings.prefs?.column_aliases ?? {}).length,
    views: Object.keys(settings.views ?? {}).length,
  };
}
const everything = { samples: 1, imports: 1, accounts: 1, targets: 1, notes: 1, fund: 1, mappings: 1, views: 1 };
const nothing = { samples: 0, imports: 0, accounts: 0, targets: 0, notes: 0, fund: 0, mappings: 0, views: 0 };

/** Account, target, note, fund, mapping, view, import and one sample posted weeks ago (only the history lists it). */
async function filled(name) {
  const c = await client(name);
  clients.push(c);
  await c.store.ready;
  const { commands } = mod;
  await createAccount(c.store, { code: "SARAH.REIGN", display_name: "Sarah" });
  await saveTarget(c.store, "SARAH.REIGN", "2026-12", 1_000_000);
  await commands.saveDayNote(c.store, "2026-12-01", "sale");
  await commands.saveDreamFund(c.store, { name: "Camera", price: 1_000_000, since: "2026-12-01" });
  await commands.saveColumnAliases(c.store, [{ header: "Revenue", field: "GMV" }]);
  await commands.createView(c.store, { route: "orders", name: "Mine", filters: {} });
  await mod.importer.importFile(c.store, { account: "SARAH.REIGN", filename: "affiliate_orders_e2e-sample.xlsx", bytes: fixture("affiliate_orders_e2e-sample.xlsx"), device });
  const before = NOW - 40 * 86_400_000;
  const [task] = await createSamples(c.store, c.ids, { account: "SARAH.REIGN", product_names: ["Shirt"], deadline_at: DEADLINE }, before);
  await commands.updateSample(c.store, c.ids, task.id, { status: "posted", posted_at: new Date(before + 86_400_000).toISOString() }, before + 2 * 86_400_000);
  await age(c.uid, c.ids.uuidOf(task.id));
  return c;
}

const until = async (check) => {
  for (let i = 0; i < 100 && !(await check()); i++) await new Promise((resolve) => setTimeout(resolve, 100));
};

test("a device that was closed during an erase lists nothing of the erased data", async () => {
  await resetEmulators();
  const a = await filled("erase-listed-closed");
  const { app, db } = await otherDevice("erase-listed-closed-b");
  const storage = mod.store.memoryStorage();
  let b = new mod.store.CloudStore(db, a.uid, storage);
  try {
    assert.deepEqual(await listed(b), everything);
    const readAt = () => storage.getItem(`ar.cloud.sampleHistory.${a.uid}`);
    const first = readAt();
    b.dispose();
    b = new mod.store.CloudStore(db, a.uid, storage);
    assert.deepEqual(await listed(b), everything);
    assert.equal(readAt(), first, "a reopen with nothing erased reads no history again");
    b.dispose();
    await eraseCloudData(a.store);
    await createAccount(a.store, { code: "SARAH.REIGN", display_name: "Sarah" });
    b = new mod.store.CloudStore(db, a.uid, storage);
    assert.deepEqual(await listed(b), { ...nothing, accounts: 1 });
  } finally {
    b.dispose();
    await deleteApp(app);
  }
});

test("a device that was offline during an erase drops the erased data when it reconnects", async () => {
  await resetEmulators();
  const a = await filled("erase-listed-offline");
  const { app, db } = await otherDevice("erase-listed-offline-b");
  const b = new mod.store.CloudStore(db, a.uid, mod.store.memoryStorage());
  try {
    assert.deepEqual(await listed(b), everything);
    await disableNetwork(db);
    await eraseCloudData(a.store);
    await enableNetwork(db);
    await until(async () => {
      b.invalidate();
      return Object.values(await listed(b)).every((count) => count === 0);
    });
    assert.deepEqual(await listed(b), nothing);
  } finally {
    b.dispose();
    await deleteApp(app);
  }
});
