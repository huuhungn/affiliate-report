"use client";

import { useState } from "react";
import { CalendarArrowDown } from "lucide-react";
import { Button } from "@/components/ui-system";
import { androidRuntime } from "@/lib/android-native";
import { sampleKeys } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { sampleCalendar } from "@/lib/sample-calendar";
import { stillPostable, type SampleTask } from "@/lib/samples";
import { downloadPng as downloadBlob } from "@/lib/summary-image";
import styles from "./samples.module.css";

/** Reminders outside the app: a calendar file of the open deadlines. */
export function SampleReminders({ items }: { items: readonly SampleTask[] }) {
  const [problem, setProblem] = useState("");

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

  // A WebView cannot save the file this way, so the Android app does not offer it.
  if (androidRuntime() || !items.some((task) => stillPostable(task, new Date()))) return null;

  return (
    <div className={styles.reminders} role="group" aria-label="Nhắc hạn ngoài ứng dụng">
      <Button leading={<CalendarArrowDown size={16} aria-hidden="true" />} onClick={() => void download()}>Tải lịch nhắc (.ics)</Button>
      <p className={styles.subtle}>Mở tệp bằng Lịch của máy hoặc Google Calendar để được nhắc trước hạn 1 ngày và 3 giờ. Nhập lại tệp mới để cập nhật; mẫu đã đăng hoặc đã xoá không tự rời khỏi lịch.</p>
      {problem ? <p className={styles.message} data-tone="danger" role="alert">{problem}</p> : null}
    </div>
  );
}
