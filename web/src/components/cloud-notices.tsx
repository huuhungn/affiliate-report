"use client";

import { useSyncExternalStore } from "react";
import { Alert, Button } from "@/components/ui-system";
import { getNotices, removeNotice, subscribeNotices } from "@/lib/cloud/notices";
import { useOnline } from "@/lib/use-online";

const none: readonly never[] = [];

/** Things the cloud store needs the user to see: a rejected offline edit, a batch to re-import, an exhausted quota. */
export function CloudNotices() {
  const notices = useSyncExternalStore(subscribeNotices, getNotices, () => none);
  const online = useOnline();
  if (!notices.length && online) return null;
  return (
    <div role="region" aria-label="Thông báo đám mây">
      {online ? null : (
        <Alert tone="info" title="Đang ngoại tuyến">
          Số liệu đang xem là bản đã lưu trên máy này. KPI, hàng mẫu và cài đặt bạn sửa sẽ tự gửi khi có mạng; nhập và hoàn tác tệp cần có mạng.
        </Alert>
      )}
      {notices.map((notice) => (
        <Alert
          key={notice.id}
          tone={notice.tone}
          title={notice.tone === "danger" ? "Có thay đổi chưa được lưu" : "Lưu ý về dữ liệu đám mây"}
          actions={
            <>
              {notice.action ? (
                <Button size="sm" onClick={() => void notice.action!.run()}>
                  {notice.action.label}
                </Button>
              ) : null}
              <Button
              size="sm"
              tone="quiet"
              onClick={() => {
                notice.onDismiss?.();
                removeNotice(notice.id);
              }}
            >
              Đã hiểu
              </Button>
            </>
          }
        >
          {notice.text}
        </Alert>
      ))}
    </div>
  );
}
