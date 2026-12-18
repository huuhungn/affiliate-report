"use client";

import { useEffect, useState } from "react";
import { Alert, Button } from "@/components/ui-system";
import { loadServerMeta } from "@/lib/api";

export const MIGRATION_RELEASE_URL = "https://github.com/huuhungn/affiliate-report/releases/tag/v3.1.0";
const DISMISSED_KEY = "ar.legacyNotice.dismissed";

type LegacyState = { unmigrated: boolean; android: boolean };

// One check per page load: only v3.1.0 can move the data, and installing it replaces this app anyway. A failed check is
// forgotten so the next page asks again.
let pending: Promise<LegacyState> | undefined;
function legacyState() {
  pending ??= loadServerMeta().then(
    (meta) => ({ unmigrated: meta.capabilities.legacy_unmigrated === true, android: meta.runtime_platform === "android" }),
    () => {
      pending = undefined;
      return { unmigrated: false, android: false };
    },
  );
  return pending;
}

function dismissed() {
  try {
    return localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

/** This version no longer reads the SQLite data of v2.x: a machine that still holds some moves it with v3.1.0 first. */
export function LegacyDataNotice() {
  const [state, setState] = useState<LegacyState | null>(null);
  useEffect(() => {
    let active = true;
    void legacyState().then((value) => {
      if (active && value.unmigrated && !dismissed()) setState(value);
    });
    return () => {
      active = false;
    };
  }, []);
  if (!state) return null;
  const hide = () => {
    try {
      localStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // Private mode: the notice just comes back on the next load.
    }
    setState(null);
  };
  const dismiss = <Button size="sm" onClick={hide}>Không cần dữ liệu cũ, ẩn thông báo</Button>;
  // Android refuses to install an older APK over a newer one, and uninstalling first deletes this data: never point there.
  if (state.android) {
    return (
      <Alert tone="warning" title="Điện thoại này còn dữ liệu cũ chưa chuyển lên đám mây">
        <p>Bản này chỉ dùng dữ liệu trên đám mây. <strong>Đừng gỡ ứng dụng</strong>: gỡ ra sẽ xoá dữ liệu cũ này. Nếu dữ liệu đó đã có trên máy tính hoặc bạn không cần nữa, hãy ẩn thông báo.</p>
        {dismiss}
      </Alert>
    );
  }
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
      <p>Dữ liệu cũ trên máy vẫn được giữ nguyên, không bị sửa hay xoá. Trong lúc chờ, bạn vẫn đăng nhập và dùng dữ liệu đám mây bình thường. Nếu đã bỏ qua việc chuyển vì không cần dữ liệu này, hãy ẩn thông báo.</p>
      {dismiss}
    </Alert>
  );
}
