import assert from "node:assert/strict";
import test from "node:test";
import { getDocFromServer } from "firebase/firestore";
import { client, device, mod, resetEmulators, stop } from "./harness.mjs";
const { recordDevice, HEARTBEAT_INTERVAL_MS } = await import("../src/lib/cloud/devices.ts");

test("device heartbeat persists through rules and skips a same-day reopen", async () => {
  await resetEmulators();
  const c = await client("heartbeat");
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: mod.store.memoryStorage() });
  try {
    const now = 2 * HEARTBEAT_INTERVAL_MS;
    await recordDevice(c.store, device, "web", now);
    const first = (await getDocFromServer(c.store.refs.device(device.deviceId))).data();
    assert.equal(first.label, device.label);
    assert.equal(first.platform, "web");
    assert.equal(first.appVersion, "dev");
    assert.ok(first.lastSeenAt.toMillis() > 0);
    await recordDevice(c.store, { ...device, label: "Skipped" }, "android", now + 1);
    assert.equal((await getDocFromServer(c.store.refs.device(device.deviceId))).data().label, device.label);
    await recordDevice(c.store, { ...device, label: "Updated" }, "android", now + HEARTBEAT_INTERVAL_MS);
    assert.equal((await getDocFromServer(c.store.refs.device(device.deviceId))).data().label, "Updated");
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
    await stop(c);
  }
});
