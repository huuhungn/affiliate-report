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

function chunk(overrides = {}) {
  return {
    schema: 1,
    batchId: "SARAH.REIGN_b1",
    attemptId: "ab12cd34",
    index: 0,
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

const CHUNK_PATH = "users/alice/chunks/SARAH.REIGN_b1~ab12cd34~000";
const SAMPLE_PATH = "users/alice/samples/s1";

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
  await assertFails(setDoc(doc(db(), "users/bob/chunks/x~ab12cd34~000"), chunk()));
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
  await assertSucceeds(
    setDoc(doc(db(), "users/alice/chunks/b2~ab12cd35~001"), chunk({ payload: "x".repeat(899_999) })),
  );
  await assertFails(
    setDoc(doc(db(), "users/alice/chunks/b3~ab12cd35~001"), chunk({ payload: "x".repeat(900_000) })),
  );
  await assertFails(setDoc(doc(db(), "users/alice/chunks/b4~ab12cd35~001"), chunk({ rowCount: 5001 })));
  await assertFails(setDoc(doc(db(), "users/alice/chunks/b5~ab12cd35~001"), chunk({ extra: 1 })));
  await assertFails(setDoc(doc(db(), "users/alice/chunks/b6~ab12cd35~001"), chunk({ payload: ["a"] })));
  for (const badId of ["b1~AB12CD34~000", "b1~ab12cd3~000", "b1~ab12cd34~00", "b1 x~ab12cd34~000", "b1"]) {
    await assertFails(setDoc(doc(db(), `users/alice/chunks/${badId}`), chunk()));
  }
});

test("chunks are immutable: identical rewrite allowed, changed content denied, delete allowed", async () => {
  await seed(CHUNK_PATH, chunk());
  await assertSucceeds(setDoc(doc(db(), CHUNK_PATH), chunk()));
  await assertFails(setDoc(doc(db(), CHUNK_PATH), chunk({ payload: "{}" })));
  await assertFails(updateDoc(doc(db(), CHUNK_PATH), { rowCount: 3 }));
  await assertSucceeds(deleteDoc(doc(db(), CHUNK_PATH)));
});

test("sample create validates enums, caps and server time", async () => {
  await assertSucceeds(setDoc(doc(db(), SAMPLE_PATH), sample()));
  await assertFails(setDoc(doc(db(), "users/alice/samples/s2"), sample({ status: "filmed" })));
  await assertFails(setDoc(doc(db(), "users/alice/samples/s3"), sample({ productName: "x".repeat(201) })));
  await assertFails(setDoc(doc(db(), "users/alice/samples/s4"), sample({ videoUrl: "x".repeat(501) })));
  await assertFails(setDoc(doc(db(), "users/alice/samples/s5"), sample({ note: "x".repeat(501) })));
  await assertFails(setDoc(doc(db(), "users/alice/samples/s6"), sample({ updatedAt: Timestamp.now() })));
  await assertFails(setDoc(doc(db(), "users/alice/samples/s7"), sample({ unknown: true })));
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

test("deleted sample is terminal and cannot be hard-deleted", async () => {
  const t0 = Date.now() - 60_000;
  await seed(SAMPLE_PATH, {
    ...sample({ status: "deleted", clientUpdatedAt: Timestamp.fromMillis(t0) }),
    updatedAt: Timestamp.now(),
  });
  await assertFails(setDoc(doc(db(), SAMPLE_PATH), sample({ status: "todo" })));
  await assertFails(setDoc(doc(db(), SAMPLE_PATH), sample({ status: "posted" })));
  await assertSucceeds(setDoc(doc(db(), SAMPLE_PATH), sample({ status: "deleted" })));
  await assertFails(deleteDoc(doc(db(), SAMPLE_PATH)));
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

  const report = { schema: 1, counts: { batches: 3 }, totals: {}, drift: {}, verifiedAt: Timestamp.now() };
  await assertSucceeds(setDoc(doc(db(), "users/alice/meta/migration_dev-1"), report));
  await assertFails(setDoc(doc(db(), "users/alice/meta/migration_dev-1"), { ...report, extra: 1 }));
  await assertFails(setDoc(doc(db(), "users/alice/meta/other"), report));
});

test("unknown paths are denied", async () => {
  await assertFails(setDoc(doc(db(), "public/doc"), { a: 1 }));
  await assertFails(getDoc(doc(db(), "public/doc")));
  await assertFails(setDoc(doc(db(), "users/alice/other/doc"), { a: 1 }));
  await assertFails(setDoc(doc(db(), "users/alice/samples/s1/nested/doc"), { a: 1 }));
});
