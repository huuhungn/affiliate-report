import { serverTimestamp } from "firebase/firestore";
import type { Device } from "./importer.ts";
import { browserStorage, type CloudStore } from "./store.ts";
import { setMergedFields } from "./write.ts";

export const HEARTBEAT_INTERVAL_MS = 24 * 60 * 60 * 1000;

export function heartbeatDue(last: string | null, now: number): boolean {
  if (last === null) return true;
  const previous = Number(last);
  return !Number.isFinite(previous) || previous > now || now - previous >= HEARTBEAT_INTERVAL_MS;
}

/** At most one acknowledged heartbeat per user/device/day on reopen; no listener or server read. */
export async function recordDevice(store: CloudStore, device: Device, platform: string, now = Date.now()): Promise<void> {
  const storage = browserStorage();
  const key = `ar.cloud.heartbeat.${store.uid}.${device.deviceId}`;
  if (!store.signedIn() || !heartbeatDue(storage.getItem(key), now)) return;
  await setMergedFields(store.refs.device(device.deviceId), {
    schema: 1,
    label: device.label.slice(0, 40),
    platform: platform.slice(0, 20),
    appVersion: (process.env.NEXT_PUBLIC_APP_VERSION || "dev").slice(0, 40),
    lastSeenAt: serverTimestamp(),
  }, [["schema"], ["label"], ["platform"], ["appVersion"], ["lastSeenAt"]]);
  if (store.signedIn()) storage.setItem(key, String(now));
}
