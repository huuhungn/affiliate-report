// The migration uploader against the emulator, on payloads the retired Python export wrote from real databases of
// released versions (tests/fixtures/legacy), frozen in fixtures/legacy-payloads. The v3.1 release moves real data; this
// keeps the uploader that a backup restore shares with it honest on real shapes.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Timestamp, getDocFromServer, serverTimestamp } from "firebase/firestore";
import test from "node:test";
import { adminList, client, device, mod, resetEmulators, stop } from "./harness.mjs";

const { runMigration, restoreBackup, cloudBackup, reportDoc } = mod.migrate;
const { parsePayload } = mod.model;
const { createBatch, setWhole } = await import("../src/lib/cloud/write.ts");

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const FIXTURES = here("./fixtures/legacy-payloads");
assert.ok(existsSync(FIXTURES), FIXTURES);
const tags = readdirSync(FIXTURES).filter((name) => name.endsWith(".ndjson")).map((name) => name.replace(/\.ndjson$/, ""));
assert.ok(tags.length >= 5, `expected one payload per legacy fixture, found ${tags}`);
const textOf = (tag) => readFileSync(`${FIXTURES}/${tag}.ndjson`, "utf-8");

let counter = 0;
const open = async () => {
  await resetEmulators();
  return client(`migrate-${++counter}`);
};
const migrate = (c, text, extra = {}) => runMigration(c.store, parsePayload(text), { device, ...extra });

/** What the server holds, reduced to what must not change when a run is repeated or resumed. */
async function state(c) {
  const batches = {};
  for (const shardId of await adminList(`users/${c.uid}/manifest`)) {
    const doc = (await getDocFromServer(c.store.refs.shard(shardId))).data();
    for (const [id, entry] of Object.entries(doc.batches)) batches[id] = { shardId, state: entry.state, chunkCount: entry.chunkCount, rowCount: entry.rowCount, order: entry.order, importedAt: entry.importedAt.toMillis() };
  }
  return { batches, chunks: (await adminList(`users/${c.uid}/chunks`)).length, samples: (await adminList(`users/${c.uid}/samples`)).sort() };
}

const linesOf = (tag) => textOf(tag).split("\n").filter(Boolean).map((raw) => JSON.parse(raw));
const asText = (lines) => lines.map((line) => JSON.stringify(line)).join("\n");
/** The payload of a fixture with its header counts kept in step with the lines a test adds. */
const withLines = (tag, change) => {
  const lines = linesOf(tag);
  change(lines);
  const header = lines[0];
  header.counts.tombstones = lines.filter((line) => line.t === "tombstone").length;
  header.counts.samples.total = lines.filter((line) => line.t === "sample").length;
  return asText(lines);
};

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
    assert.deepEqual(Object.keys(report.totals).sort(), [...new Set(payload.batches.map((b) => b.account))].sort());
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
    assert.deepEqual(report.counts.settings, { accounts: 0, targets: 0, prefs: 0, views: 0, updated: { targets: 0, prefs: 0, views: 0 }, skipped: [], conflicts: [] });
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

test("settings follow the later edit and list what the cloud keeps", async () => {
  const c = await open();
  const payload = parsePayload(textOf("v2.9.1"));
  const [account] = payload.accounts;
  const [target, other] = payload.targets;
  assert.ok(other, "the fixture has two target months");
  await setWhole(c.store.refs.settings, {
    schema: 1,
    accounts: { [account.code]: { displayName: "Kept name", displayOrder: 9, active: true, createdAt: 1 } },
    targets: { [target.account]: { [target.month]: { value: 7, at: 1 }, ...(other.account === target.account ? { [other.month]: { value: 8, at: 9e12 } } : {}) } },
    prefs: {},
    views: {},
  });
  const text = withLines("v2.9.1", (lines) => {
    lines.filter((line) => line.t === "target").forEach((line) => (line.at = 5000)); // edited in the old app after the cloud's first copy
  });
  const { report, problems } = await migrate(c, text);
  assert.deepEqual(problems, []);
  const settings = (await getDocFromServer(c.store.refs.settings)).data();
  assert.equal(settings.accounts[account.code].displayName, "Kept name", "accounts are never replaced");
  assert.ok(report.counts.settings.conflicts.some((item) => item.startsWith(`account ${account.code}`)), "and the difference is listed");
  assert.equal(settings.targets[target.account][target.month].value, target.value, "the old edit is newer than the cloud's copy");
  assert.ok(report.counts.settings.updated.targets >= 1);
  if (other.account === target.account) {
    assert.equal(settings.targets[other.account][other.month].value, 8, "a newer cloud edit stays");
    assert.ok(report.counts.settings.conflicts.some((item) => item.startsWith(`target ${other.account} ${other.month}`)));
  }
  await stop(c);
});

test("a rerun after a partial run still brings over what the old app changed in between", async () => {
  const c = await open();
  const first = parsePayload(textOf("v2.9.1"));
  const target = first.targets[0];
  await migrate(c, textOf("v2.9.1"));
  const changed = withLines("v2.9.1", (lines) => {
    const line = lines.find((item) => item.t === "target" && item.account === target.account && item.month === target.month);
    line.value += 11;
    line.at = 9e12;
  });
  const { report, problems } = await migrate(c, changed);
  assert.deepEqual(problems, []);
  assert.equal(report.counts.settings.updated.targets, 1);
  assert.equal((await getDocFromServer(c.store.refs.settings)).data().targets[target.account][target.month].value, target.value + 11);
  await stop(c);
});

test("a sample deleted in the old app is deleted in the cloud, unless the cloud copy is newer", async () => {
  const c = await open();
  const payload = parsePayload(textOf("v2.9.1"));
  const [first, second, third] = payload.samples;
  const ghost = "99999999-9999-4999-8999-999999999999"; // a sample whose row is gone: only its tombstone remains
  const text = withLines("v2.9.1", (lines) => {
    lines.push({ t: "tombstone", kind: "sample", id: first.id, at: first.clientUpdatedAt + 10 });
    lines.push({ t: "tombstone", kind: "sample", id: ghost, at: 1234 });
    lines.push({ t: "tombstone", kind: "sample", id: second.id, at: second.clientUpdatedAt - 10 }); // an edit after the deletion: the sample is alive
  });
  await setWhole(c.store.refs.sample(third.id), { schema: 1, account: third.account, productName: "cloud edit", status: "todo", clientUpdatedAt: Timestamp.fromMillis(third.clientUpdatedAt + 99), updatedAt: serverTimestamp() });
  const { report, problems } = await migrate(c, text);
  assert.deepEqual(problems, []);
  assert.equal((await getDocFromServer(c.store.refs.sample(first.id))).data().status, "deleted");
  const stored = (await getDocFromServer(c.store.refs.sample(ghost))).data();
  assert.deepEqual([stored.status, stored.account, stored.clientUpdatedAt.toMillis()], ["deleted", "ALL", 1234]);
  assert.notEqual((await getDocFromServer(c.store.refs.sample(second.id))).data().status, "deleted");
  assert.deepEqual(report.counts.samples.keptCloud, [third.id], "the newer cloud copy stayed and is listed");
  assert.equal(report.counts.samples.deleted, 2);
  assert.equal(report.counts.samples.after.deleted, 2);
  await stop(c);
});

test("a tombstoned import batch that the cloud still holds blocks the freeze", async () => {
  const c = await open();
  const payload = parsePayload(textOf("v2.9.1"));
  await migrate(c, textOf("v2.9.1"));
  const [kept] = payload.batches;
  const text = withLines("v2.9.1", (lines) => lines.push({ t: "tombstone", kind: "import_batch", id: kept.id, at: 1 }));
  const { report, problems } = await migrate(c, text);
  assert.deepEqual(report.engine.tombstoned, [kept.filename]);
  assert.equal(problems.length, 1);
  await stop(c);
});

test("a note over its cap is listed in full and only cut after the user agreed; the link is never cut", async () => {
  const c = await open();
  const payload = parsePayload(textOf("v2.9.1"));
  const [target] = payload.samples;
  const link = "ftp://files.example.test/clip.mp4";
  const text = withLines("v2.9.1", (lines) => {
    const line = lines.find((item) => item.t === "sample" && item.id === target.id);
    Object.assign(line, { note: "n".repeat(700), videoUrl: link });
  });
  const refused = await migrate(c, text);
  assert.equal(refused.report.counts.samples.cuts.length, 1);
  assert.equal(refused.report.counts.samples.cuts[0].accepted, false);
  assert.ok(refused.problems.some((item) => /cắt bớt/.test(item)));
  assert.equal((await getDocFromServer(c.store.refs.sample(target.id))).exists(), false, "nothing of it was written without consent");
  const agreed = await migrate(c, text, { acceptTruncation: true });
  assert.deepEqual(agreed.problems, []);
  const stored = (await getDocFromServer(c.store.refs.sample(target.id))).data();
  assert.equal(stored.note.length, 500);
  assert.ok(stored.note.endsWith(` ${link}`));
  assert.equal(stored.videoUrl ?? null, null);
  assert.equal(agreed.report.counts.samples.cuts[0].accepted, true);
  await stop(c);
});

test("a sample the cloud holds differently without being newer is a verification difference", async () => {
  const c = await open();
  const [target] = parsePayload(textOf("v2.9.1")).samples;
  await setWhole(c.store.refs.sample(target.id), { schema: 1, account: target.account, productName: "x", note: "someone else wrote this", status: "todo", clientUpdatedAt: Timestamp.fromMillis(target.clientUpdatedAt), updatedAt: serverTimestamp() });
  const { report, problems } = await migrate(c, textOf("v2.9.1"));
  assert.ok(report.counts.samples.differences.some((item) => item.startsWith(`${target.id}: `)));
  assert.ok(problems.some((item) => /hàng mẫu/.test(item)));
  await stop(c);
});

test("the stored report stays small however long its lists are", () => {
  const report = {
    source: "legacy",
    counts: { batches: { exported: 0, uploaded: 0, alreadyThere: 0, repaired: 0, blocked: Array(4000).fill("b".repeat(900)) }, rows: 0, samples: { before: { todo: 0, posted: 0 }, after: { todo: 0, posted: 0, deleted: 0 }, created: 0, updated: 0, kept: 0, deleted: 0, missing: Array(4000).fill("m"), adjusted: 0, differences: Array(4000).fill("d"), keptCloud: [], cuts: [] }, settings: { accounts: 0, targets: 0, prefs: 0, views: 0, updated: { targets: 0, prefs: 0, views: 0 }, skipped: Array(4000).fill("s"), conflicts: Array(4000).fill("c") } },
    parserDrift: { versionsChecked: 0, versionsDiffer: 0, keysDiffer: 0, keyChanged: 0, orphanVersions: 0, acknowledged: false },
    engine: { batchesChecked: 0, batchDifferences: [], skipped: Array(4000).fill("k"), undone: Array(4000).fill("u"), tombstoned: [] },
    undoDelta: { total: 0, d1: 0, unexplained: 0, keys: Array(4000).fill("k") },
    totals: {},
  };
  assert.ok(JSON.stringify(reportDoc(report, Array(4000).fill("p"))).length < 20000);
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

test("restore refuses a prototype target account without writing destination settings", async () => {
  const c = await open();
  try {
    const backup = await cloudBackup(c.store, { appVersion: "test", device });
    const lines = backup.split("\n").filter(Boolean).map((raw) => JSON.parse(raw));
    lines[0].counts.targets = 1;
    lines.push({ t: "target", account: "__proto__", month: "2026-12", value: 1, at: 1 });
    await assert.rejects(restoreBackup(c.store, asText(lines), { device }), /không hợp lệ/);
    assert.equal(Object.hasOwn(Object.prototype, "2026-12"), false);
    assert.equal((await getDocFromServer(c.store.refs.settings)).exists(), false);
  } finally {
    await stop(c);
  }
});

test("compacted histories still verify and restore with every sample and total", async () => {
  const { compact } = await import("../src/lib/engine/compact.ts");
  const { encodeChunks } = await import("../src/lib/engine/chunk.ts");
  const c = await open();
  let backup;
  let original;
  try {
    original = await migrate(c, textOf("v2.9.1"));
    const loaded = await c.store.loaded();
    const index = (await getDocFromServer(c.store.refs.index)).data();
    for (const account of new Set(loaded.live.map((item) => item.account))) {
      const sources = loaded.live.filter((item) => item.account === account);
      const covered = new Set(sources.map((item) => item.id));
      const rows = compact({ batches: loaded.input.batches.filter((batch) => covered.has(batch.id)) }, covered);
      const last = sources.at(-1);
      const id = `snapshot-${account}-${last.id}`;
      const chunks = encodeChunks(rows);
      for (const [i, chunk] of chunks.entries()) {
        await setWhole(c.store.refs.chunk(`${id}~snap1234~${String(i).padStart(3, "0")}`), { ...chunk, batchId: id, attemptId: "snap1234", index: i });
      }
      const writes = createBatch(c.store.db);
      for (const shardId of new Set(sources.map((item) => item.shardId))) {
        const shard = (await getDocFromServer(c.store.refs.shard(shardId))).data();
        for (const source of sources.filter((item) => item.shardId === shardId)) {
          shard.batches[source.id] = { ...source.entry, state: "compacted" };
          for (let i = 0; i < source.entry.chunkCount; i++) writes.delete(c.store.refs.chunk(`${source.id}~${source.entry.attemptId}~${String(i).padStart(3, "0")}`));
        }
        if (shardId === last.shardId) shard.batches[id] = { ...last.entry, state: "committed", rowCount: rows.length, chunkCount: chunks.length, plannedChunkCount: chunks.length, attemptId: "snap1234" };
        writes.setWhole(c.store.refs.shard(shardId), shard);
        index.shards[shardId]++;
      }
      writes.setWhole(c.store.refs.index, index);
      await writes.commit();
    }
    await c.store.serverIndex();
    c.store.invalidate();
    const checked = await migrate(c, textOf("v2.9.1"));
    assert.deepEqual(checked.problems, []);
    assert.deepEqual(checked.report.engine.skipped, []);
    backup = await cloudBackup(c.store, { appVersion: "test", device });
    assert.ok(!parsePayload(backup).batches.some((batch) => batch.id.startsWith("snapshot-")));
  } finally {
    await stop(c);
  }
  const empty = await open();
  try {
    const restored = await restoreBackup(empty.store, backup, { device });
    assert.deepEqual(restored.problems, []);
    assert.deepEqual(restored.report.totals, original.report.totals);
    assert.deepEqual(restored.report.counts.samples.after, original.report.counts.samples.after);
  } finally {
    await stop(empty);
  }
});

test("a backup written from the cloud restores into an empty user with the same totals and sample counts", async () => {
  const c = await open();
  const original = await migrate(c, textOf("v2.9.1"));
  await mod.commands.saveDayNote(c.store, "2026-12-12", "Flash sale");
  const backup = await cloudBackup(c.store, { appVersion: "test", device });
  const before = await state(c);
  await stop(c);
  const empty = await open();
  const { problems, report } = await restoreBackup(empty.store, backup, { device });
  assert.deepEqual(problems, []);
  const restored = await state(empty);
  assert.deepEqual(Object.keys(restored.batches).sort(), Object.keys(before.batches).sort());
  assert.deepEqual(restored.samples, before.samples);
  assert.deepEqual(await mod.commands.loadDayNotes(empty.store), [{ day: "2026-12-12", text: "Flash sale" }]);
  assert.equal(report.counts.samples.missing.length, 0);
  assert.deepEqual(report.totals, original.report.totals, "every account and month adds up to the same figures");
  assert.deepEqual(report.counts.samples.after, original.report.counts.samples.after, "open, posted and deleted samples are the same");
  assert.ok(report.counts.samples.after.todo + report.counts.samples.after.posted > 0);
  await stop(empty);
});

test("a restore counts the undone imports and deleted samples it leaves alone", async () => {
  const c = await open();
  try {
    await migrate(c, textOf("v2.9.1"));
    const backup = await cloudBackup(c.store, { appVersion: "test", device });
    const clean = await restoreBackup(c.store, backup, { device });
    assert.equal(clean.deletedSamples, 0);
    assert.deepEqual(clean.report.engine.undone, []);
    await mod.importer.undoBatch(c.store, (await c.store.loaded()).live[0].id);
    const [live] = mod.commands.sampleList(c.ids, await c.store.samples());
    await mod.commands.deleteSample(c.store, c.ids, live.id);
    const { problems, report, deletedSamples } = await restoreBackup(c.store, backup, { device });
    assert.deepEqual(problems, []);
    assert.equal(report.engine.undone.length, 1);
    assert.equal(deletedSamples, 1);
  } finally {
    await stop(c);
  }
});

test("backup refuses a history changed after the local model was loaded", async () => {
  const c = await open();
  try {
    await migrate(c, textOf("v2.9.1"));
    const loaded = c.store.loaded.bind(c.store);
    c.store.loaded = async () => {
      const result = await loaded();
      const first = result.live[0];
      const shard = (await getDocFromServer(c.store.refs.shard(first.shardId))).data();
      shard.batches[first.id] = { ...first.entry, state: "undone" };
      await setWhole(c.store.refs.shard(first.shardId), shard);
      return result;
    };
    await assert.rejects(cloudBackup(c.store, { appVersion: "test", device }), /thay đổi/);
  } finally {
    await stop(c);
  }
});

test("a backup refuses to be written when a committed batch lost its data or the server can not be reached", async () => {
  const c = await open();
  await migrate(c, textOf("v2.9.1"));
  const [chunk] = await adminList(`users/${c.uid}/chunks`);
  const wipe = createBatch(c.store.db);
  wipe.delete(c.store.refs.chunk(chunk));
  await wipe.commit();
  await stop(c);
  const again = await client(`migrate-backup-${++counter}`);
  await assert.rejects(cloudBackup(again.store, { appVersion: "test", device }), /thiếu dữ liệu/);
  await stop(again);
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
