// The legacy-to-cloud migration against the emulator, on payloads exported from real databases of released versions
// (tests/fixtures/legacy, `python -m scripts.dev.export_migration_fixtures` writes web/.migration-fixtures).
// MIGRATION_ORACLE=1 also replays every account in the legacy Python code (report 2b); CI sets it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Timestamp, getDocFromServer, serverTimestamp } from "firebase/firestore";
import test from "node:test";
import { adminList, client, device, mod, resetEmulators, stop } from "./harness.mjs";

const { runMigration, restoreBackup, cloudBackup } = mod.migrate;
const { parsePayload } = mod.model;
const { createBatch, setWhole } = await import("../src/lib/cloud/write.ts");

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const FIXTURES = here("../.migration-fixtures");
const REPO = here("../../");
assert.ok(existsSync(FIXTURES), "run `python -m scripts.dev.export_migration_fixtures` first");
const tags = readdirSync(FIXTURES).filter((name) => name.endsWith(".ndjson")).map((name) => name.replace(/\.ndjson$/, ""));
assert.ok(tags.length >= 5, `expected one payload per legacy fixture, found ${tags}`);
const textOf = (tag) => readFileSync(`${FIXTURES}/${tag}.ndjson`, "utf-8");

const python = process.env.MIGRATION_PYTHON ?? (existsSync(`${REPO}.venv/Scripts/python.exe`) ? `${REPO}.venv/Scripts/python.exe` : existsSync(`${REPO}.venv/bin/python`) ? `${REPO}.venv/bin/python` : "python");
const oracle = process.env.MIGRATION_ORACLE
  ? async (account, lines) => {
      const run = spawnSync(python, ["-m", "scripts.dev.export_migration_fixtures", "--oracle", account], { cwd: REPO, input: lines.map((line) => JSON.stringify(line)).join("\n"), encoding: "utf-8", maxBuffer: 1 << 28 });
      assert.equal(run.status, 0, run.stderr);
      return JSON.parse(run.stdout);
    }
  : undefined;

let counter = 0;
const open = async () => {
  await resetEmulators();
  return client(`migrate-${++counter}`);
};
const migrate = (c, text, extra = {}) => runMigration(c.store, parsePayload(text), { device, oracle, ...extra });

/** What the server holds, reduced to what must not change when a run is repeated or resumed. */
async function state(c) {
  const batches = {};
  for (const shardId of await adminList(`users/${c.uid}/manifest`)) {
    const doc = (await getDocFromServer(c.store.refs.shard(shardId))).data();
    for (const [id, entry] of Object.entries(doc.batches)) batches[id] = { shardId, state: entry.state, chunkCount: entry.chunkCount, rowCount: entry.rowCount, order: entry.order, importedAt: entry.importedAt.toMillis() };
  }
  return { batches, chunks: (await adminList(`users/${c.uid}/chunks`)).length, samples: (await adminList(`users/${c.uid}/samples`)).sort() };
}

const stepsOf = async (text) => {
  const c = await open();
  const seen = [];
  await migrate(c, text, { onStep: (step) => void seen.push(step) });
  await stop(c);
  return seen;
};

for (const tag of tags) {
  test(`${tag}: every batch, row and sample reaches the cloud and reads back equal`, async () => {
    const c = await open();
    const text = textOf(tag);
    const payload = parsePayload(text);
    const { report, problems } = await migrate(c, text);
    assert.deepEqual(problems, []);
    assert.equal(report.counts.batches.uploaded, payload.batches.length);
    assert.equal(report.engine.batchesChecked, payload.batches.length);
    assert.deepEqual(report.engine.batchDifferences, []);
    if (oracle) {
      assert.equal(report.engine.oracle.length, new Set(payload.batches.map((b) => b.account)).size);
      for (const entry of report.engine.oracle) assert.deepEqual(entry, { account: entry.account, ok: true, differences: [] });
    }
    assert.equal(report.counts.samples.after.todo, payload.header.counts.samples.todo, "open samples");
    assert.equal(report.counts.samples.after.posted, payload.header.counts.samples.posted, "posted samples");
    assert.equal(report.counts.samples.after.deleted, 0);
    assert.deepEqual(report.counts.samples.missing, []);
    // The stored sample keeps what the owner entered: status, note, link and posted time.
    for (const line of payload.samples) {
      const stored = (await getDocFromServer(c.store.refs.sample(line.id))).data();
      assert.equal(stored.status, line.status === "filmed" ? "todo" : line.status);
      assert.equal(stored.note ?? null, line.note);
      assert.equal(stored.videoUrl ?? null, line.videoUrl);
      assert.equal(stored.postedAt?.toMillis() ?? null, line.postedAt);
      assert.equal(stored.clientUpdatedAt.toMillis(), line.clientUpdatedAt);
    }
    const settings = (await getDocFromServer(c.store.refs.settings)).data();
    for (const account of payload.accounts) assert.equal(settings.accounts[account.code].displayName, account.displayName);
    for (const target of payload.targets) assert.equal(settings.targets[target.account][target.month].value, target.value);
    const stored = (await getDocFromServer(c.store.refs.migration(device.deviceId))).data();
    assert.deepEqual(Object.keys(stored).sort(), ["counts", "drift", "schema", "totals", "verifiedAt"]);
    assert.equal(stored.counts.ok, true);
    await stop(c);
  });

  test(`${tag}: running the migration again changes nothing`, async () => {
    const c = await open();
    const text = textOf(tag);
    await migrate(c, text);
    const before = await state(c);
    const { report, problems } = await migrate(c, text);
    assert.deepEqual(problems, []);
    assert.equal(report.counts.batches.uploaded, 0);
    assert.equal(report.counts.batches.alreadyThere, report.counts.batches.exported);
    assert.equal(report.counts.samples.created + report.counts.samples.updated, 0);
    assert.deepEqual(report.counts.settings, { accounts: 0, targets: 0, prefs: 0, views: 0, skipped: [] });
    assert.deepEqual(await state(c), before);
    await stop(c);
  });
}

for (const tag of ["v2.9.1", "v2.0.29"]) {
  test(`${tag}: stopped after every step and run again ends in the same state`, async () => {
    const text = textOf(tag);
    const steps = await stepsOf(text);
    assert.ok(steps.length >= 4, `steps: ${steps}`);
    const c0 = await open();
    await migrate(c0, text);
    const reference = await state(c0);
    await stop(c0);
    for (const [k, step] of steps.entries()) {
      const c = await open();
      let calls = 0;
      await assert.rejects(migrate(c, text, { onStep: () => { if (calls++ === k) throw new Error(`killed after ${step}`); } }), /killed/);
      await stop(c);
      const again = await client(`migrate-resume-${++counter}`); // a fresh process: nothing carried over
      const { problems } = await migrate(again, text);
      assert.deepEqual(problems, [], `resume after ${step}`);
      assert.deepEqual(await state(again), reference, `state after a kill following ${step}`);
      await stop(again);
    }
  });
}

test("a second device migrating an overlapping database keeps each shared batch once", async () => {
  const c = await open();
  const older = parsePayload(textOf("v2.5.0"));
  const newer = parsePayload(textOf("v2.9.1"));
  const sharedIds = older.batches.map((b) => b.id).filter((id) => newer.batches.some((b) => b.id === id));
  assert.ok(sharedIds.length > 0, "the two fixtures must overlap");
  await migrate(c, textOf("v2.5.0"), { device: { deviceId: "device-one", label: "One" } });
  const { report, problems } = await migrate(c, textOf("v2.9.1"), { device: { deviceId: "device-two", label: "Two" } });
  assert.deepEqual(problems, []);
  assert.equal(report.counts.batches.alreadyThere, sharedIds.length);
  assert.equal(report.counts.batches.uploaded, newer.batches.length - sharedIds.length);
  const after = await state(c);
  const ids = new Set([...older.batches, ...newer.batches].map((b) => b.id));
  assert.deepEqual(Object.keys(after.batches).sort(), [...ids].sort());
  assert.equal(after.chunks, Object.values(after.batches).reduce((sum, b) => sum + b.chunkCount, 0), "no chunk of a second copy");
  assert.ok(Object.values(after.batches).every((b) => b.state === "committed"));
  await stop(c);
});

test("a newer sample replaces the cloud copy, an older one and a deleted one do not", async () => {
  const c = await open();
  const text = textOf("v2.9.1");
  await migrate(c, text);
  const payload = parsePayload(text);
  const [first, second, third] = payload.samples;
  const edit = (line, changes) => ({ ...line, ...changes });
  const lines = text.split("\n").filter(Boolean).map((raw) => JSON.parse(raw));
  const swap = (target, replacement) => lines.splice(lines.findIndex((line) => line.t === "sample" && line.id === target.id), 1, { t: "sample", ...replacement });
  swap(first, edit(first, { note: "newer note", clientUpdatedAt: first.clientUpdatedAt + 5000 }));
  swap(second, edit(second, { note: "older note", clientUpdatedAt: second.clientUpdatedAt - 5000 }));
  swap(third, edit(third, { note: "after a delete", clientUpdatedAt: third.clientUpdatedAt + 5000 }));
  await setWhole(c.store.refs.sample(third.id), { schema: 1, account: third.account, status: "deleted", clientUpdatedAt: Timestamp.fromMillis(third.clientUpdatedAt + 1000), updatedAt: serverTimestamp() });
  const { report, problems } = await migrate(c, lines.map((line) => JSON.stringify(line)).join("\n"));
  assert.equal(report.counts.samples.updated, 1);
  assert.equal(report.counts.samples.kept, 2);
  assert.equal((await getDocFromServer(c.store.refs.sample(first.id))).data().note, "newer note");
  assert.equal((await getDocFromServer(c.store.refs.sample(second.id))).data().note, second.note ?? null);
  assert.equal((await getDocFromServer(c.store.refs.sample(third.id))).data().status, "deleted");
  assert.equal(report.counts.samples.after.deleted, 1);
  assert.deepEqual(problems, []);
  await stop(c);
});

test("settings only fill what the cloud lacks", async () => {
  const c = await open();
  const payload = parsePayload(textOf("v2.9.1"));
  const [account] = payload.accounts;
  const [target] = payload.targets;
  await setWhole(c.store.refs.settings, { schema: 1, accounts: { [account.code]: { displayName: "Kept name", displayOrder: 9, active: true, createdAt: 1 } }, targets: { [target.account]: { [target.month]: { value: 7, at: 1 } } }, prefs: {}, views: {} });
  const { problems } = await migrate(c, textOf("v2.9.1"));
  assert.deepEqual(problems, []);
  const settings = (await getDocFromServer(c.store.refs.settings)).data();
  assert.equal(settings.accounts[account.code].displayName, "Kept name");
  assert.equal(settings.targets[target.account][target.month].value, 7);
  await stop(c);
});

test("peers and parser drift stop the migration until the user confirms", async () => {
  const c = await open();
  const lines = textOf("v2.9.1").split("\n").filter(Boolean).map((raw) => JSON.parse(raw));
  const withPeers = lines.map((line) => (line.t === "header" ? { ...line, peers: { ...line.peers, syncPackages: 3 } } : line));
  const text = withPeers.map((line) => JSON.stringify(line)).join("\n");
  await assert.rejects(migrate(c, text), /thiết bị khác/);
  assert.deepEqual((await state(c)).samples, [], "nothing written before the confirmation");
  const drift = withPeers.map((line) => (line.t === "summary" ? { ...line, drift: { ...line.drift, versionsDiffer: 1 } } : line)).map((line) => JSON.stringify(line)).join("\n");
  await assert.rejects(migrate(c, drift, { peersConfirmed: true }), /khác biệt/);
  const done = await migrate(c, drift, { peersConfirmed: true, acknowledgeDrift: true });
  assert.equal(done.report.parserDrift.acknowledged, true);
  assert.deepEqual(done.problems, []);
  await stop(c);
});

test("a backup written from the cloud restores into an empty user", async () => {
  const c = await open();
  await migrate(c, textOf("v2.9.1"));
  const backup = await cloudBackup(c.store, { appVersion: "test", device, fresh: true });
  const original = await state(c);
  await stop(c);
  const empty = await open();
  const { problems, report } = await restoreBackup(empty.store, backup, { device, oracle });
  assert.deepEqual(problems, []);
  const restored = await state(empty);
  assert.deepEqual(Object.keys(restored.batches).sort(), Object.keys(original.batches).sort());
  assert.deepEqual(restored.samples, original.samples);
  assert.equal(report.counts.samples.missing.length, 0);
  await stop(empty);
});

test("verification flags a cloud batch that differs from the export, and the next run repairs a batch whose chunks vanished", async () => {
  const c = await open();
  const text = textOf("v2.9.1");
  await migrate(c, text);
  const lines = text.split("\n").filter(Boolean).map((raw) => JSON.parse(raw));
  const changed = lines.find((line) => line.t === "batch");
  changed.rows[0].gmv += 1; // the export no longer says what the cloud holds
  const flagged = await migrate(c, lines.map((line) => JSON.stringify(line)).join("\n"));
  assert.equal(flagged.report.engine.batchDifferences.length, 1);
  assert.match(flagged.report.engine.batchDifferences[0].detail, /gmv/);
  assert.equal(flagged.problems.length, 1);

  const [chunk] = await adminList(`users/${c.uid}/chunks`);
  const wipe = createBatch(c.store.db);
  wipe.delete(c.store.refs.chunk(chunk));
  await wipe.commit();
  await stop(c);
  const again = await client(`migrate-repair-${++counter}`); // a new session: the decoded chunks of this one are gone with it
  const repaired = await migrate(again, text);
  assert.equal(repaired.report.counts.batches.repaired, 1);
  assert.deepEqual(repaired.problems, []);
  await stop(again);
});
