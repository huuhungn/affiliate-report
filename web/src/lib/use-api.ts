"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "./format.ts";

/**
 * Cache theo khoá bộ lọc dùng chung cho mọi trang. Quay lại một phạm vi đã xem thì số liệu cũ
 * hiện ra ngay rồi được làm mới ngầm, thay vì mỗi lần đổi trang lại tải trắng từ đầu.
 */
export const cache = new Map<string, unknown>();
// App desktop mở cả ngày, mỗi tổ hợp bộ lọc giữ một payload analytics khá nặng; giữ 30 mục gần
// nhất là đủ cho việc đi tới đi lui giữa các trang mà không để cache phình vô hạn.
const CACHE_LIMIT = 30;

/** Keeps the latest 30 scopes. Exported for its test only, like `cache`. */
export function remember(key: string, value: unknown) {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
}

let emptied = 0;

export function invalidateApiCache() {
  emptied += 1;
  cache.clear();
}

/** `remember` for one load: an answer that arrives after the cache was emptied must not refill it. */
export function rememberSince() {
  const asked = emptied;
  return (key: string, value: unknown) => {
    if (asked === emptied) remember(key, value);
  };
}

// Mounted hooks reload when the data changed underneath them (the cloud store saw another device's import or edit).
const refreshers = new Set<() => void>();

export function refreshApi() {
  cache.clear();
  refreshers.forEach((refresh) => refresh());
}

/** For state kept outside useApi (the shell's accounts and preferences) that has to follow the same changes. */
export function onApiRefresh(listener: () => void): () => void {
  refreshers.add(listener);
  return () => void refreshers.delete(listener);
}

/**
 * `keepScope`: while a new key loads with no cached data, keep returning the last loaded data (marked stale) when it
 * was loaded for the same scope, so the page does not unmount. A paged list passes its filters without page and sort:
 * paging keeps the old rows on screen, while another filter never shows rows of the previous one.
 */
export function useApi<T>(key: string, load: () => Promise<T>, fallback: string, { keepScope }: { keepScope?: string } = {}) {
  const [result, setResult] = useState<{ key: string; scope?: string; data: T | null; error: string } | null>(null);
  const scopeRef = useRef(keepScope);
  useEffect(() => {
    scopeRef.current = keepScope;
  });
  const [round, setRound] = useState(0);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  useEffect(() => {
    const refresh = () => setRound((value) => value + 1);
    refreshers.add(refresh);
    return () => void refreshers.delete(refresh);
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const keep = rememberSince();
        const data = await loadRef.current();
        keep(key, data);
        if (active) setResult({ key, scope: scopeRef.current, data, error: "" });
      } catch (reason) {
        if (active) setResult({ key, scope: scopeRef.current, data: null, error: errorMessage(reason, fallback) });
      }
    })();
    return () => {
      active = false;
    };
  }, [key, fallback, round]);

  const retry = useCallback(() => {
    setResult(null);
    setRound((value) => value + 1);
  }, []);

  const fresh = result?.key === key ? result : null;
  const previous = keepScope !== undefined && !fresh && result?.scope === keepScope ? result.data : null;
  const data = (fresh?.data ?? (cache.get(key) as T | undefined) ?? previous) ?? null;
  // stale: the data comes from the cache (or the previous key) and its refresh is still loading.
  return { data, error: fresh?.error ?? "", loading: !fresh && data === null, stale: !fresh && data !== null, retry };
}
