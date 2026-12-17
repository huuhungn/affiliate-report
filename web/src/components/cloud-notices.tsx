"use client";

import { useSyncExternalStore } from "react";
import { Alert, Button } from "@/components/ui-system";
import { getNotices, removeNotice, subscribeNotices } from "@/lib/cloud/notices";

const none: readonly never[] = [];

/** Things the cloud store needs the user to see: a rejected offline edit, a batch to re-import, an exhausted quota. */
export function CloudNotices() {
  const notices = useSyncExternalStore(subscribeNotices, getNotices, () => none);
  if (!notices.length) return null;
  return (
    <div role="region" aria-label="Thông báo đám mây">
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
