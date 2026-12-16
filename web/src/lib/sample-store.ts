"use client";

import { useEffect, useSyncExternalStore } from "react";
import { loadSamples } from "@/lib/api";
import type { SampleTask } from "@/lib/samples";

// One list for the navigation badge and the dashboard: they mount together, so they share one request.
let items: readonly SampleTask[] | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The samples page shares its list after every change, so the badge and the dashboard follow without a refetch. */
export function publishSamples(next: readonly SampleTask[]) {
  items = next;
  listeners.forEach((listener) => listener());
}

function refresh() {
  inflight ??= loadSamples()
    .then((data) => publishSamples(data.items), () => undefined)
    .finally(() => { inflight = null; });
}

/** Every sample this user may see, or null before the first answer; each mount asks again so a new page is fresh. */
export function useSampleList() {
  const list = useSyncExternalStore(subscribe, () => items, () => null);
  useEffect(refresh, []);
  return list;
}
