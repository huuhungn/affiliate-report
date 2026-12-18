"use client";

import { useEffect } from "react";

export function ServiceWorkerRegistration() {
  useEffect(() => {
    // The Android app serves the export from the APK itself: a cache here would outlive the next APK update.
    if ("serviceWorker" in navigator && !window.AffiliateReportAndroid) {
      navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => {
        // The dashboard still works online when registration is unavailable.
      });
    }
  }, []);

  return null;
}
