"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { LogIn } from "lucide-react";
import { loadServerMeta, loginUrl, type ServerMeta } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { Alert, LoadingState } from "@/components/ui-system";
import { LegacyDataNotice } from "@/components/legacy-data-notice";

const AndroidUpdateSettings = dynamic(() => import("@/components/pages/update-settings").then((module) => module.AndroidUpdateSettings), { ssr: false });
const UpdateSettingsPage = dynamic(() => import("@/components/pages/update-settings").then((module) => module.UpdateSettingsPage), { ssr: false });

/**
 * The update page without a cloud session: it needs only the server on this machine, so a failed sign-in or a broken
 * Firebase setup in one release never blocks installing the release that fixes it (and the release gate can drive it).
 */
export function StandaloneUpdate() {
  const [meta, setMeta] = useState<ServerMeta | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    loadServerMeta().then(setMeta, (reason) => setError(errorMessage(reason, "Không kết nối được tới ứng dụng trên máy này.")));
  }, []);
  return (
    <main className="auth-shell">
      <section className="auth-card panel standalone-update">
        <div className="brand-badge">AFF</div>
        <h1>Cập nhật ứng dụng</h1>
        <LegacyDataNotice />
        {error ? <Alert tone="danger" title={error} /> : null}
        {!meta && !error ? <LoadingState label="Đang tải thông tin phiên bản…" /> : null}
        {meta ? meta.runtime_platform === "android"
          ? <AndroidUpdateSettings capability={meta.capabilities.android_update} status={meta.android_update} />
          : <UpdateSettingsPage checkCapability={meta.capabilities.update_check} installCapability={meta.capabilities.update_install} /> : null}
        <a className="button-link secondary-link" href={loginUrl()}><LogIn size={17} aria-hidden="true" />Đăng nhập để dùng dữ liệu đám mây</a>
      </section>
    </main>
  );
}
