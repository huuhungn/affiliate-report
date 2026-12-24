"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  type CurrentUser,
  loadCurrentUser,
  loadMeta,
  loadUiPreferences,
  saveUiPreferences,
  type MetaResponse,
  type UiPreferences,
} from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { onApiRefresh } from "@/lib/use-api";
import { applyThemePreference } from "@/components/theme-toggle";

export type UiPreferenceChanges = Partial<Pick<UiPreferences, "theme" | "sidebar_collapsed" | "dashboard_layout">>;

/** Keeps the old object while nothing changed, so a background refresh does not redraw every page. */
function keepSame<T>(next: T) {
  return (before: T | null) => (JSON.stringify(before) === JSON.stringify(next) ? before : next);
}

export function useOperationsBootstrap() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [metaData, setMetaData] = useState<MetaResponse | null>(null);
  const [preferences, setPreferences] = useState<UiPreferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [connectionError, setConnectionError] = useState("");
  const [authError, setAuthError] = useState("");
  const [reloadToken, setReloadToken] = useState(0);

  const loaded = useRef(false);

  useEffect(() => {
    // A slower, older load must not put its accounts and layout back over a newer one.
    let active = true;
    async function load() {
      try {
        const [currentUser, meta, uiPreferences] = await Promise.all([loadCurrentUser(), loadMeta(), loadUiPreferences()]);
        if (!active) return;
        loaded.current = true;
        setUser(keepSame<CurrentUser>(currentUser));
        setMetaData(keepSame<MetaResponse>(meta));
        setPreferences(keepSame<UiPreferences>(uiPreferences));
        applyThemePreference(uiPreferences.theme);
        setConnectionError("");
        setAuthError("");
      } catch (reason) {
        if (!active) return;
        if (reason instanceof ApiError && reason.status === 401) setAuthError(reason.message || "Phiên đăng nhập đã hết hạn.");
        // A failed background refresh keeps the page that is already up.
        else if (!loaded.current) setConnectionError(errorMessage(reason, "Không thể tải cấu hình ứng dụng."));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [reloadToken]);

  // Another device changed the accounts or settings, or the first answer came after the page had given up on it.
  useEffect(() => onApiRefresh(() => setReloadToken((token) => token + 1)), []);

  const retry = useCallback(() => {
    setLoading(true);
    setReloadToken((token) => token + 1);
  }, []);
  const refreshAccountMetadata = useCallback(async () => {
    const refreshed = await loadMeta();
    setMetaData(refreshed);
  }, []);
  const updatePreferences = useCallback(async (changes: UiPreferenceChanges) => {
    const updated = await saveUiPreferences(changes);
    setPreferences(updated);
    applyThemePreference(updated.theme);
  }, []);

  return {
    authError,
    connectionError,
    loading,
    metaData,
    preferences,
    refreshAccountMetadata,
    retry,
    updatePreferences,
    user,
  };
}
