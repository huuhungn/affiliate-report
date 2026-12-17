// Lazy Firebase init. Nothing here runs at import time, so the static export and the legacy mode never start the SDK.
import { deleteApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  browserPopupRedirectResolver,
  connectAuthEmulator,
  indexedDBLocalPersistence,
  inMemoryPersistence,
  initializeAuth,
  type Auth,
} from "firebase/auth";
import {
  clearIndexedDbPersistence,
  connectFirestoreEmulator,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  terminate,
  type Firestore,
} from "firebase/firestore";
import { emulatorHosts, firebaseConfig } from "../firebase-config.ts";

export const CACHE_BYTES = 256 * 1024 * 1024;

export interface Cloud {
  readonly name: string;
  readonly app: FirebaseApp;
  readonly auth: Auth;
  readonly db: Firestore;
  /** False where IndexedDB is missing (the Node test runner): the cache then lives in memory only. */
  readonly persistent: boolean;
}

const open = new Map<string, Cloud>();

/** The Firebase handles of one app instance; `name` lets tests run several independent clients in one process. */
export function openCloud(name = "[DEFAULT]"): Cloud {
  const existing = open.get(name);
  if (existing) return existing;
  const persistent = typeof indexedDB !== "undefined";
  const app = initializeApp(firebaseConfig, name);
  const auth = initializeAuth(
    app,
    persistent ? { persistence: indexedDBLocalPersistence, popupRedirectResolver: browserPopupRedirectResolver } : { persistence: inMemoryPersistence },
  );
  const db = initializeFirestore(app, {
    localCache: persistent
      ? persistentLocalCache({ tabManager: persistentMultipleTabManager(), cacheSizeBytes: CACHE_BYTES })
      : memoryLocalCache(),
  });
  if (emulatorHosts) {
    connectAuthEmulator(auth, emulatorHosts.auth, { disableWarnings: true });
    connectFirestoreEmulator(db, emulatorHosts.firestoreHost, emulatorHosts.firestorePort);
  }
  const cloud: Cloud = { name, app, auth, db, persistent };
  open.set(name, cloud);
  return cloud;
}

/** Whether `openCloud` already ran for this name (a sign-out reload needs no SDK start). */
export const isOpen = (name = "[DEFAULT]") => open.has(name) || getApps().some((app) => app.name === name);

/** Terminates Firestore, wipes the local cache of the signed-in user and drops the app. False when another tab still holds the cache. */
export async function closeCloud(cloud: Cloud): Promise<boolean> {
  open.delete(cloud.name);
  await terminate(cloud.db);
  let cleared = true;
  if (cloud.persistent) await clearIndexedDbPersistence(cloud.db).catch(() => (cleared = false));
  await deleteApp(cloud.app);
  return cleared;
}
