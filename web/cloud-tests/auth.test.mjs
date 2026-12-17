import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { OWNER, STRANGER, client, mod, resetEmulators, stop } from "./harness.mjs";

const clients = [];
before(resetEmulators);
after(async () => {
  for (const c of clients) await stop(c);
});

test("sign-up sends a verification email and stays unverified until the link is used", async () => {
  const cloud = mod.app.openCloud("auth-unverified");
  const user = await mod.auth.signUp(cloud, "fresh@example.test", "correct-horse-1");
  assert.equal(user.emailVerified, false);
  assert.equal((await mod.auth.currentUser(cloud)).status, "unverified");
  const { oobCodes } = await (await fetch("http://127.0.0.1:9099/emulator/v1/projects/demo-affiliate-report/oobCodes")).json();
  assert.ok(oobCodes.some((c) => c.email === "fresh@example.test" && c.requestType === "VERIFY_EMAIL"));
  await mod.app.closeCloud(cloud);
});

test("a wrong password is refused with the Vietnamese message", async () => {
  const cloud = mod.app.openCloud("auth-wrong");
  await assert.rejects(mod.auth.signIn(cloud, "fresh@example.test", "not-the-password"), (error) => {
    assert.match(mod.auth.authMessage(error), /không đúng/);
    return true;
  });
  await mod.app.closeCloud(cloud);
});

test("the allowlisted verified owner can read its data", async () => {
  const c = await client("auth-owner", OWNER);
  clients.push(c);
  assert.equal(await mod.auth.checkAccess(c.cloud, c.uid), "ok");
});

test("a verified email that is not on the allowlist is denied on the first read", async () => {
  const c = await client("auth-stranger", STRANGER);
  clients.push(c);
  assert.equal(await mod.auth.checkAccess(c.cloud, c.uid), "denied");
  await assert.rejects(c.store.loaded(), (error) => {
    assert.equal(error.status, 403);
    return true;
  });
});

test("sign-out wipes the session", async () => {
  const c = await client("auth-signout", OWNER);
  const result = await mod.auth.signOutCloud(c.cloud, c.store, { timeoutMs: 3000 });
  assert.equal(result.signedOut, true);
  assert.equal(result.pending, 0);
});
