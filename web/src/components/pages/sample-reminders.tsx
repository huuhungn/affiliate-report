"use client";

import { useEffect, useState, type ReactNode } from "react";
import { BellRing, CalendarArrowDown, CalendarCheck } from "lucide-react";
import { Button } from "@/components/ui-system";
import { androidNotifications, androidRuntime, type LocalNotificationsPlugin } from "@/lib/android-native";
import { sampleKeys } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { refreshRecap } from "@/lib/recap-sync";
import { recapOn, remindersOn, setRecapOn, setRemindersOn, syncReminders } from "@/lib/reminders";
import { sampleCalendar } from "@/lib/sample-calendar";
import { stillPostable, type SampleTask } from "@/lib/samples";
import { downloadPng as downloadBlob } from "@/lib/summary-image";
import styles from "./samples.module.css";

export const DENIED = "Điện thoại đang chặn thông báo của ứng dụng. Mở Cài đặt > Ứng dụng > Affiliate Report > Thông báo, bật cho phép, rồi quay lại bật công tắc nhắc.";

/** What a reminder switch has to say. The permission can be taken back in Android's settings while the switch is still on. */
export function usePermissionProblem(plugin: LocalNotificationsPlugin | null, on: boolean) {
  const [problem, setProblem] = useState("");
  useEffect(() => {
    if (!plugin || !on) return;
    const check = () => {
      plugin.checkPermissions().then(({ display }) => setProblem(display === "granted" ? "" : DENIED)).catch(() => undefined);
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, [plugin, on]);
  return [problem, setProblem] as const;
}

/** The Sunday recap's switch; its own refusal is not repeated when the sample switch already says it. */
function RecapSwitch({ plugin, items, blocked }: { plugin: LocalNotificationsPlugin; items: readonly SampleTask[]; blocked: boolean }) {
  const [on, setOn] = useState(recapOn);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = usePermissionProblem(plugin, on);

  // The first plan after the app opens can bring a lost switch back.
  useEffect(() => {
    let current = true;
    if (!on) {
      void refreshRecap(items, new Date()).catch(() => undefined).then(() => { if (current) setOn(recapOn()); });
    }
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the box appears
  }, []);

  async function toggle(next: boolean) {
    setBusy(true);
    setProblem("");
    try {
      const result = await setRecapOn(next);
      setOn(result === "on");
      if (result === "denied") setProblem(DENIED);
      await refreshRecap(items, new Date());
    } catch (reason) {
      setProblem(errorMessage(reason, "Chưa đặt được thông báo tổng kết tuần."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <label className={styles.reminderSwitch}>
        <input type="checkbox" role="switch" checked={on} disabled={busy} onChange={(event) => void toggle(event.target.checked)} />
        <CalendarCheck size={16} aria-hidden="true" />
        <span>Tổng kết tuần tối Chủ Nhật</span>
      </label>
      <p className={styles.subtle}>Một thông báo lúc 20:00 Chủ Nhật (giờ Việt Nam): một điểm tốt và một việc nên làm. Mở ứng dụng sau khi nhập tệp để có nội dung mới nhất.</p>
      {problem && !(blocked && problem === DENIED) ? <p className={styles.message} data-tone="danger" role="alert">{problem}</p> : null}
    </>
  );
}

/**
 * Reminders outside the app: phone notifications in the Android app, a calendar file everywhere else. The controls come
 * after `children`; notifications blocked under a switch that is on are said before them.
 */
export function SampleReminders({ items, children = null }: { items: readonly SampleTask[]; children?: ReactNode }) {
  // Only rendered once the list is in, which never happens during the static export: `window` is there.
  const plugin = androidNotifications();
  const [on, setOn] = useState(remindersOn);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = usePermissionProblem(plugin, on);

  // The first plan after the app opens can bring a lost switch back.
  useEffect(() => {
    let current = true;
    if (plugin && !on) {
      void syncReminders(items, new Date()).catch(() => undefined).then(() => { if (current) setOn(remindersOn()); });
    }
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the box appears
  }, []);

  async function toggle(next: boolean) {
    setBusy(true);
    setProblem("");
    try {
      const result = await setRemindersOn(next);
      setOn(result === "on");
      if (result === "denied") setProblem(DENIED);
      await syncReminders(items, new Date());
    } catch (reason) {
      setProblem(errorMessage(reason, "Chưa đặt được thông báo nhắc."));
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    setProblem("");
    try {
      const uidOf = await sampleKeys();
      const now = new Date();
      const file = sampleCalendar(items, now, (task) => uidOf(task.id) ?? String(task.id));
      downloadBlob(new Blob([file], { type: "text/calendar;charset=utf-8" }), "han-hang-mau.ics");
    } catch (reason) {
      setProblem(errorMessage(reason, "Chưa tạo được tệp lịch."));
    }
  }

  // An Android app without the plugin has neither: a WebView cannot save the file this way.
  if (!plugin && androidRuntime()) return children;
  if (!plugin && !items.some((task) => stillPostable(task, new Date()))) return children;

  const warning = problem ? <p className={styles.message} data-tone="danger" role="alert">{problem}</p> : null;
  const blocked = on && problem === DENIED;
  return (
    <>
      {blocked ? warning : null}
      {children}
      <div className={styles.reminders} role="group" aria-label="Nhắc hạn ngoài ứng dụng">
        {plugin ? (
          <label className={styles.reminderSwitch}>
            <input type="checkbox" role="switch" checked={on} disabled={busy} onChange={(event) => void toggle(event.target.checked)} />
            <BellRing size={16} aria-hidden="true" />
            <span>Nhắc trên điện thoại</span>
          </label>
        ) : (
          <Button leading={<CalendarArrowDown size={16} aria-hidden="true" />} onClick={() => void download()}>Tải lịch nhắc (.ics)</Button>
        )}
        <p className={styles.subtle}>
          {plugin
            ? "Tối đa 1 thông báo mỗi ngày lúc 09:00 (giờ Việt Nam) khi có mẫu sắp đến hạn hoặc còn trả bù được. Chỉ tính cho 14 ngày tới, hãy mở ứng dụng để làm mới."
            : "Mở tệp bằng Lịch của máy hoặc Google Calendar để được nhắc trước hạn 1 ngày và 3 giờ. Nhập lại tệp mới để cập nhật; mẫu đã trả hoặc đã xoá không tự rời khỏi lịch."}
        </p>
        {blocked ? null : warning}
        {plugin ? <RecapSwitch plugin={plugin} items={items} blocked={blocked} /> : null}
      </div>
    </>
  );
}
