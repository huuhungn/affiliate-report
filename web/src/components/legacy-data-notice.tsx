"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/ui-system";
import { loadServerMeta } from "@/lib/api";

export const MIGRATION_RELEASE_URL = "https://github.com/huuhungn/affiliate-report/releases/tag/v3.1.0";

// One check per page load: only v3.1.0 can move the data, and installing it replaces this app anyway.
let pending: Promise<boolean> | undefined;
const unmigrated = () => (pending ??= loadServerMeta().then((meta) => meta.capabilities.legacy_unmigrated === true, () => false));

/** This version no longer reads the SQLite data of v2.x: a machine that still holds some moves it with v3.1.0 first. */
export function LegacyDataNotice() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let active = true;
    void unmigrated().then((value) => {
      if (active) setShow(value);
    });
    return () => {
      active = false;
    };
  }, []);
  if (!show) return null;
  return (
    <Alert tone="warning" title="Máy này còn dữ liệu cũ chưa chuyển lên đám mây">
      <p>Bản này chỉ dùng dữ liệu trên đám mây và không đọc được dữ liệu cũ lưu trên máy. Để chuyển dữ liệu cũ lên:</p>
      <ol>
        <li>
          Cài bản <a href={MIGRATION_RELEASE_URL} target="_blank" rel="noreferrer">Affiliate Report v3.1.0</a>.
        </li>
        <li>Mở ứng dụng, đăng nhập và làm theo hướng dẫn chuyển dữ liệu lên đám mây.</li>
        <li>Cập nhật lại lên bản mới nhất.</li>
      </ol>
      <p>Dữ liệu cũ trên máy vẫn được giữ nguyên, không bị sửa hay xoá. Trong lúc chờ, bạn vẫn đăng nhập và dùng dữ liệu đám mây bình thường.</p>
    </Alert>
  );
}
