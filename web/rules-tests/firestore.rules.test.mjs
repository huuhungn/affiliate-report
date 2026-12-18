// Runs only inside the Firestore emulator: `pnpm test:rules` (firebase emulators:exec sets
// FIRESTORE_EMULATOR_HOST, which initializeTestEnvironment reads).
import { readFileSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  FieldPath,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  setLogLevel,
  Timestamp,
  updateDoc,
  where,
} from "firebase/firestore";

import { targetPath } from "../src/lib/cloud/field-paths.ts";
import { createBatch, runTx, setMergedFields, updateFields } from "../src/lib/cloud/write.ts";

const RULES = readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8");
const OWNER = "owner@example.test"; // the only hash in the committed allowlist
const DAY_MS = 24 * 60 * 60 * 1000;

let env;

// Denied writes are the expected outcome here; the SDK would log each one as an error.
setLogLevel("silent");

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-affiliate-report",
    firestore: { rules: RULES },
  });
});

after(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
});

function db(uid = "alice", claims = { email: OWNER, email_verified: true }) {
  return env.authenticatedContext(uid, claims).firestore();
}

async function seed(path, data) {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), path), data));
}

// The body is bound to its id: batchId~attemptId~index.
function chunk(id = CHUNK_ID, overrides = {}) {
  const [batchId, attemptId = "ab12cd34", index = "000"] = id.split("~");
  return {
    schema: 1,
    batchId,
    attemptId,
    index: Number(index),
    rowCount: 2,
    payload: JSON.stringify({ orderId: ["1", "2"] }),
    ...overrides,
  };
}

function sample(overrides = {}) {
  return {
    schema: 1,
    account: "SARAH.REIGN",
    productName: "Mug",
    deadlineAt: Timestamp.fromMillis(Date.now() + 3 * DAY_MS),
    status: "todo",
    extended: false,
    videoUrl: null,
    note: null,
    postedAt: null,
    createdAt: Timestamp.now(),
    clientUpdatedAt: Timestamp.now(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

const CHUNK_ID = "SARAH.REIGN_b1~ab12cd34~000";
const CHUNK_PATH = `users/alice/chunks/${CHUNK_ID}`;
// Sample ids are lower-case UUIDs (the legacy sync_id).
const sampleId = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const samplePath = (n, uid = "alice") => `users/${uid}/samples/${sampleId(n)}`;
const SAMPLE_PATH = samplePath(1);

test("allowlisted verified owner reads and writes their own data", async () => {
  await assertSucceeds(setDoc(doc(db(), "users/alice"), { schema: 1, displayName: "Alice" }));
  await assertSucceeds(getDoc(doc(db(), "users/alice")));
  // The rules lower-case the token email before hashing.
  const mixedCase = db("alice", { email: "Owner@Example.TEST", email_verified: true });
  await assertSucceeds(getDoc(doc(mixedCase, "users/alice")));
});

test("another uid is denied even when allowlisted", async () => {
  await seed("users/bob", { schema: 1 });
  await assertFails(getDoc(doc(db(), "users/bob")));
  await assertFails(setDoc(doc(db(), "users/bob/chunks/x~ab12cd34~000"), chunk("x~ab12cd34~000")));
});

test("unauthenticated, unverified and non-allowlisted users are denied", async () => {
  await seed("users/alice", { schema: 1 });
  const unauth = env.unauthenticatedContext().firestore();
  const unverified = db("alice", { email: OWNER, email_verified: false });
  const stranger = db("alice", { email: "stranger@example.test", email_verified: true });
  const noEmail = db("alice", { email_verified: true });
  for (const client of [unauth, unverified, stranger, noEmail]) {
    await assertFails(getDoc(doc(client, "users/alice")));
    await assertFails(setDoc(doc(client, SAMPLE_PATH), sample()));
  }
});

test("chunk create checks id, keys, payload and row count", async () => {
  await assertSucceeds(setDoc(doc(db(), CHUNK_PATH), chunk()));
  const put = (id, overrides) => setDoc(doc(db(), `users/alice/chunks/${id}`), chunk(id, overrides));
  await assertSucceeds(put("b2~ab12cd35~001", { payload: "x".repeat(899_999) }));
  await assertFails(put("b3~ab12cd35~001", { payload: "x".repeat(900_000) }));
  await assertFails(put("b4~ab12cd35~001", { rowCount: 5001 }));
  await assertFails(put("b5~ab12cd35~001", { extra: 1 }));
  await assertFails(put("b6~ab12cd35~001", { payload: ["a"] }));
  const noPayload = chunk("b7~ab12cd35~001");
  delete noPayload.payload;
  await assertFails(setDoc(doc(db(), "users/alice/chunks/b7~ab12cd35~001"), noPayload));
  for (const badId of ["b1~AB12CD34~000", "b1~ab12cd3~000", "b1~ab12cd34~00", "b1 x~ab12cd34~000", "b1"]) {
    await assertFails(put(badId));
  }
});

test("chunks are immutable: identical rewrite allowed, changed content denied, delete allowed", async () => {
  await seed(CHUNK_PATH, chunk());
  await assertSucceeds(setDoc(doc(db(), CHUNK_PATH), chunk()));
  await assertFails(setDoc(doc(db(), CHUNK_PATH), chunk(CHUNK_ID, { payload: "{}" })));
  await assertFails(updateDoc(doc(db(), CHUNK_PATH), { rowCount: 3 }));
  await assertSucceeds(deleteDoc(doc(db(), CHUNK_PATH)));
});

test("sample create validates enums, caps and server time", async () => {
  await assertSucceeds(setDoc(doc(db(), SAMPLE_PATH), sample()));
  const bad = [
    { status: "filmed" },
    { productName: "x".repeat(201) },
    { videoUrl: "x".repeat(501) },
    { videoUrl: "javascript:alert(1)" },
    { videoUrl: "data:text/html,x" },
    { note: "x".repeat(501) },
    { updatedAt: Timestamp.now() },
    { unknown: true },
    { extended: "yes" },
    { clientUpdatedAt: new Date().toISOString() },
  ];
  for (const [i, overrides] of bad.entries()) {
    await assertFails(setDoc(doc(db(), samplePath(10 + i)), sample(overrides)));
  }
});

test("sample video links may be web URLs of either case, empty or absent", async () => {
  for (const [i, videoUrl] of ["https://example.test/v/1", "HTTP://example.test/v", "", null].entries()) {
    await assertSucceeds(setDoc(doc(db(), samplePath(40 + i)), sample({ videoUrl })));
  }
});

test("sample requires account, clientUpdatedAt and updatedAt", async () => {
  for (const [i, key] of ["account", "clientUpdatedAt", "updatedAt"].entries()) {
    const missing = sample();
    delete missing[key];
    await assertFails(setDoc(doc(db(), samplePath(20 + i)), missing));
  }
});

test("sample account mirrors ACCOUNT_CODE_RE and the id must be a lower-case UUID", async () => {
  for (const [i, account] of ["sarah.reign", "", "SARAH REIGN", "A".repeat(65)].entries()) {
    await assertFails(setDoc(doc(db(), samplePath(30 + i)), sample({ account })));
  }
  await assertSucceeds(setDoc(doc(db(), samplePath(34)), sample({ account: "A".repeat(64) })));
  const upper = "ABCDEF00-0000-4000-8000-000000000035";
  for (const badId of ["s1", upper, sampleId(36).replaceAll("-", ""), `${sampleId(37)}0`]) {
    await assertFails(setDoc(doc(db(), `users/alice/samples/${badId}`), sample()));
  }
});

test("sample clientUpdatedAt more than one day ahead is denied", async () => {
  const ahead = Timestamp.fromMillis(Date.now() + DAY_MS + 60_000);
  await assertFails(setDoc(doc(db(), SAMPLE_PATH), sample({ clientUpdatedAt: ahead })));
  const justInside = Timestamp.fromMillis(Date.now() + DAY_MS - 60_000);
  await assertSucceeds(setDoc(doc(db(), SAMPLE_PATH), sample({ clientUpdatedAt: justInside })));
});

test("sample last writer wins on clientUpdatedAt", async () => {
  const t0 = Date.now() - 60_000;
  await seed(SAMPLE_PATH, { ...sample({ clientUpdatedAt: Timestamp.fromMillis(t0) }), updatedAt: Timestamp.now() });
  await assertFails(
    setDoc(doc(db(), SAMPLE_PATH), sample({ status: "posted", clientUpdatedAt: Timestamp.fromMillis(t0 - 1000) })),
  );
  await assertSucceeds(
    setDoc(doc(db(), SAMPLE_PATH), sample({ status: "posted", clientUpdatedAt: Timestamp.fromMillis(t0) })),
  );
  await assertSucceeds(
    setDoc(doc(db(), SAMPLE_PATH), sample({ status: "posted", clientUpdatedAt: Timestamp.fromMillis(t0 + 1000) })),
  );
});

test("a live sample cannot be hard-deleted; a tombstone can (delete my data)", async () => {
  await seed(SAMPLE_PATH, { ...sample({ clientUpdatedAt: Timestamp.fromMillis(Date.now() - 60_000) }), updatedAt: Timestamp.now() });
  await assertFails(deleteDoc(doc(db(), SAMPLE_PATH)));
  await assertSucceeds(setDoc(doc(db(), SAMPLE_PATH), sample({ status: "deleted", clientUpdatedAt: Timestamp.now() })));
  await assertSucceeds(deleteDoc(doc(db(), SAMPLE_PATH)));
});

test("deleted sample is a frozen tombstone", async () => {
  const t0 = Date.now() - 60_000;
  const tombstone = sample({ status: "deleted", clientUpdatedAt: Timestamp.fromMillis(t0) });
  await seed(SAMPLE_PATH, { ...tombstone, updatedAt: Timestamp.now() });
  const later = (overrides) => ({ ...tombstone, clientUpdatedAt: Timestamp.now(), ...overrides });
  await assertFails(setDoc(doc(db(), SAMPLE_PATH), later({ status: "todo" })));
  await assertFails(setDoc(doc(db(), SAMPLE_PATH), later({ status: "posted" })));
  await assertFails(setDoc(doc(db(), SAMPLE_PATH), later({ note: "edited" })));
  await assertFails(setDoc(doc(db(), SAMPLE_PATH), later({ productName: "Cup" })));
  await assertSucceeds(setDoc(doc(db(), SAMPLE_PATH), later()));
});

test("recently-posted samples query is allowed for the owner", async () => {
  await seed(SAMPLE_PATH, { ...sample({ status: "posted", postedAt: Timestamp.now() }), updatedAt: Timestamp.now() });
  const cutoff = Timestamp.fromMillis(Date.now() - 7 * DAY_MS);
  const recent = query(
    collection(db(), "users/alice/samples"),
    where("status", "==", "posted"),
    where("postedAt", ">=", cutoff),
    orderBy("postedAt", "desc"),
  );
  const snap = await assertSucceeds(getDocs(recent));
  if (snap.size !== 1) throw new Error(`expected 1 posted sample, got ${snap.size}`);
});

test("dotted account codes work as FieldPath map keys and in shard ids", async () => {
  const settings = doc(db(), "users/alice/meta/settings");
  await assertSucceeds(setDoc(settings, { schema: 1, targets: {} }));
  await assertSucceeds(
    updateDoc(settings, new FieldPath("targets", "SARAH.REIGN", "2026-12"), { value: 5000000, at: Timestamp.now() }),
  );
  const saved = await getDoc(settings);
  if (saved.get(new FieldPath("targets", "SARAH.REIGN", "2026-12")).value !== 5000000) {
    throw new Error("target under the dotted account key was not stored");
  }

  const shard = doc(db(), "users/alice/manifest/SARAH.REIGN_2026");
  await assertSucceeds(setDoc(shard, { schema: 1, batches: {} }));
  await assertSucceeds(
    updateDoc(shard, new FieldPath("batches", "SARAH.REIGN_b1.v2"), { state: "pending", rowCount: 2 }),
  );
  const index = doc(db(), "users/alice/meta/index");
  await assertSucceeds(setDoc(index, { schema: 1, shards: {}, settingsRev: 0 }));
  await assertSucceeds(updateDoc(index, new FieldPath("shards", "SARAH.REIGN_2026"), 1));
  await assertFails(setDoc(doc(db(), "users/alice/manifest/sarah.reign_2026"), { schema: 1, batches: {} }));
});

test("write.ts stores a dotted account code as one key through update, merge, batch and transaction", async () => {
  const store = db();
  const settings = doc(store, "users/alice/meta/settings");
  await assertSucceeds(setDoc(settings, { schema: 1, targets: {} }));
  const at = Timestamp.now();
  const target = (account, month, value) => [targetPath(account, month), { value, at }];
  await assertSucceeds(updateFields(settings, [target("SARAH.REIGN", "2026-12", 1), target("CHIISTORE", "2026-12", 2)]));
  await assertSucceeds(createBatch(store).updateFields(settings, [target("SARAH.REIGN", "2027-01", 3)]).commit());
  await assertSucceeds(
    runTx(store, async (tx) => {
      await tx.get(settings);
      tx.updateFields(settings, [target("SARAH.REIGN", "2027-02", 4)]);
    }),
  );
  await assertSucceeds(setMergedFields(settings, { targets: { "SARAH.REIGN": { "2027-03": { value: 5, at } } } }, [targetPath("SARAH.REIGN", "2027-03")]));
  const { targets } = (await getDoc(settings)).data();
  if (JSON.stringify(Object.keys(targets).sort()) !== JSON.stringify(["CHIISTORE", "SARAH.REIGN"])) {
    throw new Error(`target keys were split: ${Object.keys(targets)}`);
  }
  const months = Object.fromEntries(Object.entries(targets["SARAH.REIGN"]).map(([month, entry]) => [month, entry.value]));
  if (JSON.stringify(months) !== JSON.stringify({ "2026-12": 1, "2027-01": 3, "2027-02": 4, "2027-03": 5 })) {
    throw new Error(`unexpected months: ${JSON.stringify(months)}`);
  }
});

test("manifest shard caps batches at 900 and whitelists keys", async () => {
  const batches = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`b${i}`, { state: "committed" }]));
  const shard = doc(db(), "users/alice/manifest/SARAH.REIGN_2026");
  await assertSucceeds(setDoc(shard, { schema: 1, batches: batches(900) }));
  await assertFails(setDoc(shard, { schema: 1, batches: batches(901) }));
  await assertFails(setDoc(shard, { schema: 1, batches: {}, extra: true }));
});

test("settings, devices and migration reports are whitelisted and capped", async () => {
  const views = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`v${i}`, { name: "x" }]));
  await assertSucceeds(setDoc(doc(db(), "users/alice/meta/settings"), { views: views(200) }));
  await assertFails(setDoc(doc(db(), "users/alice/meta/settings"), { views: views(201) }));
  await assertFails(setDoc(doc(db(), "users/alice/meta/settings"), { secrets: {} }));

  const device = { label: "Laptop", platform: "windows", appVersion: "2.10.0", lastSeenAt: Timestamp.now(), fcmToken: null };
  await assertSucceeds(setDoc(doc(db(), "users/alice/devices/dev-1"), device));
  await assertFails(setDoc(doc(db(), "users/alice/devices/dev-2"), { ...device, label: "x".repeat(41) }));
  await assertFails(setDoc(doc(db(), "users/alice/devices/dev-3"), { ...device, fcmToken: "t" }));
  for (const badId of ["dev.4", "x".repeat(65)]) {
    await assertFails(setDoc(doc(db(), `users/alice/devices/${badId}`), device));
  }

  const report = { schema: 1, counts: { batches: 3 }, totals: {}, drift: {}, verifiedAt: Timestamp.now() };
  await assertSucceeds(setDoc(doc(db(), "users/alice/meta/migration_dev-1"), report));
  await assertFails(setDoc(doc(db(), "users/alice/meta/migration_dev-1"), { ...report, extra: 1 }));
  await assertFails(setDoc(doc(db(), "users/alice/meta/other"), report));
  // Delete my data lists meta to find every report; only the owner may.
  await assertSucceeds(getDocs(collection(db(), "users/alice/meta")));
  await assertFails(getDocs(collection(db("bob"), "users/alice/meta")));
  await assertFails(getDoc(doc(db(), "users/alice/meta/other")));

  await assertFails(setDoc(doc(db(), "users/alice"), { schema: 1, role: "admin" }));
  await assertFails(setDoc(doc(db(), "users/alice/meta/index"), { schema: 1, shards: {}, extra: 1 }));
});

test("unknown paths are denied", async () => {
  await assertFails(setDoc(doc(db(), "public/doc"), { a: 1 }));
  await assertFails(getDoc(doc(db(), "public/doc")));
  await assertFails(setDoc(doc(db(), "users/alice/other/doc"), { a: 1 }));
  await assertFails(setDoc(doc(db(), "users/alice/samples/s1/nested/doc"), { a: 1 }));
});

test("chunk body must match its id, and the index cannot be negative", async () => {
  const put = (body) => setDoc(doc(db(), CHUNK_PATH), body);
  await assertFails(put(chunk(CHUNK_ID, { batchId: "OTHER_b1" })));
  await assertFails(put(chunk(CHUNK_ID, { attemptId: "zz12cd34" })));
  await assertFails(put(chunk(CHUNK_ID, { index: 1 })));
  await assertFails(put(chunk(CHUNK_ID, { index: -1 })));
  await assertFails(put(chunk(CHUNK_ID, { index: "000" })));
  await assertSucceeds(setDoc(doc(db(), "users/alice/chunks/b1~ab12cd34~012"), chunk("b1~ab12cd34~012")));
});

test("another user's samples, settings, manifest and devices are denied, read and write", async () => {
  const bob = {
    [samplePath(1, "bob")]: sample(),
    "users/bob/meta/settings": { schema: 1, prefs: {} },
    "users/bob/manifest/SARAH.REIGN_2026": { schema: 1, batches: {} },
    "users/bob/devices/dev-1": { label: "Phone" },
  };
  for (const [path, data] of Object.entries(bob)) {
    await seed(path, data);
    await assertFails(getDoc(doc(db(), path)));
    await assertFails(setDoc(doc(db(), path), data));
  }
  await assertFails(getDocs(collection(db(), "users/bob/samples")));
});

test("collection-group queries on samples are denied", async () => {
  await seed(SAMPLE_PATH, { ...sample(), updatedAt: Timestamp.now() });
  await assertFails(getDocs(collectionGroup(db(), "samples")));
  await assertFails(getDocs(query(collectionGroup(db(), "samples"), where("account", "==", "SARAH.REIGN"))));
});
