"use client";

import { useEffect, useSyncExternalStore } from "react";
import { loadSamples } from "@/lib/api";
import type { SampleTask } from "@/lib/samples";

// One list for the navigation badge, the dashboard and the samples page: they mount together, so they share one request.
let items: readonly SampleTask[] | null = null;
let inflight: Promise<readonly SampleTask[]> | null = null;
let version = 0;
let answeredAt = 0;
// The badge asks as the app opens and the samples page a moment later, once its code has loaded: one look, not two.
// shortcut: a page whose code takes longer than this to load asks again, harmless but a second request.
const FRESH_MS = 3_000;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The samples page shares its list after every change, so the badge and the dashboard follow without a refetch. */
export function publishSamples(next: readonly SampleTask[]) {
  version += 1;
  items = next;
  listeners.forEach((listener) => listener());
}

/** Puts saved samples into the list at once; the cloud listener may already have brought them, so by id and never twice. */
export function upsertSamples(saved: readonly SampleTask[]) {
  const byId = new Map((items ?? []).map((item) => [item.id, item]));
  for (const task of saved) byId.set(task.id, task);
  publishSamples([...byId.values()]);
}

export function dropSample(id: SampleTask["id"]) {
  publishSamples((items ?? []).filter((item) => item.id !== id));
}

/** The session ended: the list, and any answer still on its way, belongs to the user who left. */
export function clearSamples() {
  version += 1;
  items = null;
  inflight = null;
  answeredAt = 0;
  listeners.forEach((listener) => listener());
}

/** Asks the server for the list, joining a request already on its way or reusing an answer just in. */
export function fetchSamples(): Promise<readonly SampleTask[]> {
  if (inflight) return inflight;
  if (items && Date.now() - answeredAt < FRESH_MS) return Promise.resolve(items);
  const started = version;
  const request: Promise<readonly SampleTask[]> = loadSamples()
    // A list published while this request was out (a sample just posted) is newer than its answer.
    .then((data) => {
      if (version === started) {
        answeredAt = Date.now();
        publishSamples(data.items);
        return data.items;
      }
      // Dropped by reloadSamples: whoever waits on it gets the newer request's answer, not the stale one.
      // Outdated by a sample just saved: the published list is the newer one.
      return inflight && inflight !== request ? inflight : items ?? data.items;
    })
    .finally(() => { if (inflight === request) inflight = null; });
  inflight = request;
  return request;
}

/** After a reset or restore, a sync import or an account change: an answer already on its way may predate it, so ask again. */
export function reloadSamples() {
  version += 1;
  inflight = null;
  answeredAt = 0;
  fetchSamples().catch(() => undefined);
}

/** Every sample this user may see, or null before the first answer; each mount asks again so a new page is fresh. */
export function useSampleList() {
  const list = useSyncExternalStore(subscribe, () => items, () => null);
  useEffect(() => { fetchSamples().catch(() => undefined); }, []);
  return list;
}
