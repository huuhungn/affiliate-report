"use client";

import { useEffect, useSyncExternalStore } from "react";
import { loadSamples } from "@/lib/api";
import type { SampleTask } from "@/lib/samples";

// One list for the navigation badge and the dashboard: they mount together, so they share one request.
let items: readonly SampleTask[] | null = null;
let inflight: Promise<void> | null = null;
let version = 0;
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

function refresh() {
  if (inflight) return;
  const started = version;
  // A list published while this request was out (a sample just posted) is newer than its answer.
  inflight = loadSamples()
    .then((data) => { if (version === started) publishSamples(data.items); }, () => undefined)
    .finally(() => { inflight = null; });
}

/** Every sample this user may see, or null before the first answer; each mount asks again so a new page is fresh. */
export function useSampleList() {
  const list = useSyncExternalStore(subscribe, () => items, () => null);
  useEffect(refresh, []);
  return list;
}
