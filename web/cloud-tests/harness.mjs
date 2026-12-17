// Shared setup of the emulator tests (`pnpm test:cloud`). The flag must be set before any cloud module is loaded.
process.env.NEXT_PUBLIC_FIREBASE_EMULATOR = "1";

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const PROJECT = "demo-affiliate-report";
const AUTH = "http://127.0.0.1:9099";
const FIRESTORE = "http://127.0.0.1:8088";
const KEY = "?key=demo-key";

// The only email whose hash the committed rules allowlist holds (rules-tests/allowlist).
export const OWNER = "owner@example.test";
export const STRANGER = "stranger@example.test";
export const PASSWORD = "correct-horse-1";

export const fixture = (name) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../../tests/fixtures/${name}`, import.meta.url))));

export const mod = {
  app: await import("../src/lib/cloud/app.ts"),
  auth: await import("../src/lib/cloud/auth.ts"),
  store: await import("../src/lib/cloud/store.ts"),
  importer: await import("../src/lib/cloud/importer.ts"),
  migrate: await import("../src/lib/cloud/migrate.ts"),
  model: await import("../src/lib/cloud/migrate-model.ts"),
  commands: await import("../src/lib/cloud/commands.ts"),
  notices: await import("../src/lib/cloud/notices.ts"),
  entries: await import("../src/lib/cloud/entries.ts"),
  fold: await import("../src/lib/engine/fold.ts"),
  parser: await import("../src/lib/engine/parser.ts"),
};

export async function resetEmulators() {
  await fetch(`${FIRESTORE}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: "DELETE" });
}

async function verifyEmail(email) {
  const { oobCodes } = await (await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/oobCodes`)).json();
  const code = oobCodes.filter((c) => c.email === email && c.requestType === "VERIFY_EMAIL").at(-1);
  if (!code) throw new Error(`no verification code for ${email}`);
  const response = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:update${KEY}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ oobCode: code.oobCode }),
  });
  if (!response.ok) throw new Error(`verification failed: ${response.status}`);
}

/** A signed-in, verified client under its own app name; `storage` lets a test keep the outbox across a restart. */
export async function client(name, email = OWNER, storage = mod.store.memoryStorage()) {
  const cloud = mod.app.openCloud(name);
  let user;
  try {
    user = await mod.auth.signUp(cloud, email, PASSWORD);
    await verifyEmail(email);
  } catch (error) {
    if (error?.code !== "auth/email-already-in-use") throw error;
    user = await mod.auth.signIn(cloud, email, PASSWORD);
  }
  await mod.auth.refreshVerification(cloud);
  const store = new mod.store.CloudStore(cloud.db, user.uid, storage);
  return { cloud, user, store, storage, uid: user.uid, ids: new mod.commands.SampleIds() };
}

export async function stop(c) {
  c.store.dispose();
  await mod.app.closeCloud(c.cloud);
}

/** Admin read of a collection: the emulator's REST API takes the owner bearer and skips the rules. */
export async function adminList(path) {
  const response = await fetch(`${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${path}?pageSize=500`, { headers: { authorization: "Bearer owner" } });
  const body = await response.json();
  return (body.documents ?? []).map((doc) => doc.name.split("/").at(-1));
}

export const device = { deviceId: "test-device", label: "Test" };
