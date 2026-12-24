import { useCallback, useSyncExternalStore } from "react";
import { NARROW_VIEWPORT_QUERY } from "@/lib/filter-query";

/** Whether a media query matches, right from the first client render; false in the static export and while it hydrates. */
export function useMediaQuery(query: string) {
  const subscribe = useCallback((onChange: () => void) => {
    const list = window.matchMedia(query);
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

export const useNarrowViewport = () => useMediaQuery(NARROW_VIEWPORT_QUERY);
