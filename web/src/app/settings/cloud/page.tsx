"use client";

// The signed-in user's cloud data: download a backup file, restore one, or delete everything with the sign-in account.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LegacyDataNotice } from "@/components/legacy-data-notice";
import { ConfirmDialog } from "@/components/ui";
import { Alert, Button, Field, TextInput } from "@/components/ui-system";
import { CloudError } from "@/lib/cloud/sample-model";
import { parsePayload, restoreGaps } from "@/lib/cloud/migrate-model";
import { onAppOpenRequest } from "@/lib/home-widget";

import styles from "./page.module.css";

// Firebase loads on demand, when a panel needs the signed-in session.
const sdk = () => Promise.all([import("@/lib/cloud/app"), import("@/lib/cloud/auth"), import("@/lib/cloud/api"), import("@/lib/cloud/store"), import("@/lib/cloud/migrate"), import("@/lib/cloud/erase")]);

type Started = { cloud: import("@/lib/cloud/app").Cloud; store: import("@/lib/cloud/store").CloudStore; device: import("@/lib/cloud/importer").Device };

const message = (reason: unknown) => (reason instanceof Error ? reason.message : "Có lỗi không xác định.");
const integer = (value: number) => value.toLocaleString("vi-VN");

export default function CloudDataPage() {
  const router = useRouter();
  const started = useRef<Started | null>(null);

  /** The signed-in cloud session, opened once; null when the user must sign in first (the screen is already on its way to the login page). */
  const connect = async (): Promise<Started | null> => {
    if (started.current) return started.current;
    const [{ openCloud }, auth, api, { CloudStore, DENIED_MESSAGE }] = await sdk();
    const cloud = openCloud();
    const state = await auth.currentUser(cloud);
    if (state.status !== "ready") {
      router.replace("/login/");
      return null;
    }
    const access = await auth.checkAccess(cloud, state.user.uid);
    if (access === "denied") throw new Error(DENIED_MESSAGE);
    if (access === "offline") throw new CloudError("Không kết nối được tới máy chủ. Hãy kiểm tra mạng rồi thử lại.", 503);
    const store = new CloudStore(cloud.db, state.user.uid);
    store.signedIn = () => cloud.auth.currentUser?.uid === state.user.uid;
    started.current = { cloud, store, device: api.deviceIdentity() };
    return started.current;
  };

  useEffect(() => () => started.current?.store.dispose(), []);
  const working = useRef(false);
  const onWorking = (busy: boolean) => { working.current = busy; };
  // No app shell here: without this a tap on the Android widget or notification would wait and move the next page instead.
  // During a restore or an erase it is dropped: leaving would hide the result, or the sign-in the erase asks for.
  useEffect(() => onAppOpenRequest((path) => { if (!working.current) router.push(path); }), [router]);

  return (
    <main className="auth-shell">
      <section className={`auth-card panel ${styles.card}`} aria-labelledby="cloud-title">
        <h1 id="cloud-title">Dữ liệu đám mây</h1>
        <LegacyDataNotice />
        <div className={styles.actions}><Button onClick={() => router.push("/")}>Quay lại ứng dụng</Button></div>
        <BackupPanel connect={connect} onWorking={onWorking} />
        <ErasePanel connect={connect} onWorking={onWorking} />
      </section>
    </main>
  );
}

/** Saves the cloud data of this account as a file, and restores such a file (merged: a newer cloud value is never overwritten). */
function BackupPanel({ connect, onWorking }: { connect: () => Promise<Started | null>; onWorking: (busy: boolean) => void }) {
  const [state, setState] = useState<{ busy: boolean; done?: { tone: "success" | "danger" | "info"; title: string; text?: string[] } }>({ busy: false });
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);

  async function run(work: () => Promise<{ tone: "success" | "danger" | "info"; title: string; text?: string[] } | null>) {
    setState({ busy: true });
    onWorking(true);
    try {
      setState({ busy: false, done: (await work()) ?? undefined });
    } catch (reason) {
      setState({ busy: false, done: { tone: "danger", title: "Chưa xong", text: [message(reason)] } });
    } finally {
      onWorking(false);
    }
  }

  const download = () =>
    run(async () => {
      const session = await connect();
      if (!session) return null;
      const { cloudBackup } = (await sdk())[4];
      const text = await cloudBackup(session.store, { appVersion: "web", device: session.device });
      const url = URL.createObjectURL(new Blob([text], { type: "application/x-ndjson" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `affiliate-report-backup-${new Date().toISOString().slice(0, 10)}.ndjson`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return { tone: "success", title: "Đã tải bản sao lưu", text: ["Tệp chứa toàn bộ lần nhập, hàng mẫu và cài đặt đang có trên đám mây."] };
    });

  const restore = () =>
    run(async () => {
      if (!file) return null;
      const payload = parsePayload(file.text);
      if (payload.header.source !== "cloud") throw new Error("Đây không phải tệp sao lưu từ đám mây.");
      const session = await connect();
      if (!session) return null;
      const { restoreBackup } = (await sdk())[4];
      const { report, problems, deletedSamples } = await restoreBackup(session.store, file.text, { device: session.device });
      const gaps = restoreGaps(report.engine.undone, deletedSamples);
      if (problems.length) return { tone: "danger", title: "Khôi phục xong nhưng có chỗ chưa khớp", text: [...problems, ...gaps] };
      const samples = report.counts.samples;
      return {
        tone: gaps.length ? "info" : "success",
        title: gaps.length ? "Đã khôi phục, còn mục không tự quay lại" : "Đã khôi phục và đối chiếu khớp",
        text: [`${integer(report.counts.batches.exported)} lần nhập · hàng mẫu cần làm ${integer(samples.after.todo)}, đã đăng ${integer(samples.after.posted)}, đã xoá ${integer(samples.after.deleted)}.`, ...gaps],
      };
    });

  return (
    <section className={styles.section} aria-labelledby="backup-title">
      <h2 id="backup-title">Sao lưu và khôi phục</h2>
      <p>Tải toàn bộ dữ liệu trên đám mây của tài khoản này thành một tệp, hoặc nạp lại một tệp như vậy. Khôi phục chỉ gộp thêm: giá trị mới hơn đang có trên đám mây được giữ nguyên.</p>
      <div className={styles.actions}>
        <Button tone="primary" loading={state.busy} onClick={() => void download()}>Tải bản sao lưu</Button>
        <label className={styles.file}>
          <span>Chọn tệp sao lưu</span>
          <input
            className="sr-only"
            type="file"
            accept=".ndjson,.json,.txt"
            disabled={state.busy}
            onChange={(event) => {
              const picked = event.target.files?.[0];
              if (picked) void picked.text().then((text) => setFile({ name: picked.name, text }));
              event.target.value = "";
            }}
          />
        </label>
      </div>
      {file ? (
        <Alert tone="warning" title={`Khôi phục từ ${file.name}?`} actions={<Button loading={state.busy} onClick={() => void restore()}>Khôi phục</Button>}>
          Dữ liệu trong tệp được thêm vào tài khoản đang đăng nhập; phần trùng được bỏ qua.
        </Alert>
      ) : null}
      {state.done ? <Alert tone={state.done.tone} title={state.done.title}>{state.done.text?.map((item) => <p key={item}>{item}</p>)}</Alert> : null}
    </section>
  );
}

/** Typed by the user before anything is deleted. */
const ERASE_PHRASE = "XOA DU LIEU DAM MAY";

const ERASE_STEPS: Record<import("@/lib/cloud/erase").EraseStep, string> = {
  chunks: "Đang xoá dữ liệu đơn hàng…",
  samples: "Đang xoá hàng mẫu…",
  manifest: "Đang xoá lịch sử nhập…",
  devices: "Đang xoá danh sách thiết bị…",
  settings: "Đang xoá tài khoản bán hàng, mục tiêu và cài đặt…",
  account: "Đang xoá tài khoản đăng nhập…",
};

/** Deletes every cloud document of this user and the sign-in account; the run can be repeated if it stops half way. */
function ErasePanel({ connect, onWorking }: { connect: () => Promise<Started | null>; onWorking: (busy: boolean) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [problem, setProblem] = useState("");
  const [reauth, setReauth] = useState<("password" | "google")[] | null>(null);
  const [password, setPassword] = useState("");

  async function erase(answer?: { password: string | null }) {
    setBusy(true);
    onWorking(true);
    setProblem("");
    try {
      const session = await connect();
      if (!session) return;
      const [, auth, , , , erase] = await sdk();
      const user = session.cloud.auth.currentUser;
      if (answer && user) await erase.reauthenticate(user, answer.password);
      const result = await erase.eraseAccount(session.cloud, session.store, (current) => setStep(ERASE_STEPS[current]));
      if (result.status === "needs-recent-login") {
        setAsking(false);
        setReauth(result.methods.length ? result.methods : ["password"]);
        setStep("");
        return;
      }
      await auth.signOutCloud(session.cloud, session.store, { force: true }).catch(() => undefined);
      window.location.replace("/login/");
    } catch (reason) {
      const [, auth] = await sdk();
      const code = (reason as { code?: string })?.code;
      setProblem(code?.startsWith("auth/") ? auth.authMessage(reason) : message(reason));
      setStep("");
      setAsking(false); // the alert sits outside the modal dialog
    } finally {
      setBusy(false);
      onWorking(false);
    }
  }

  return (
    <section className={styles.section} aria-labelledby="erase-title">
      <h2 id="erase-title">Xoá dữ liệu đám mây</h2>
      <p>Xoá vĩnh viễn mọi lần nhập, hàng mẫu, mục tiêu, cài đặt của tài khoản này trên đám mây, rồi xoá luôn tài khoản đăng nhập. Không hoàn tác được; hãy tải bản sao lưu ở trên trước.</p>
      <div className={styles.actions}>
        <Button tone="danger" disabled={busy} onClick={() => setAsking(true)}>Xoá dữ liệu và tài khoản</Button>
      </div>
      {step ? <p role="status">{step}</p> : null}
      {problem ? (
        <Alert tone="danger" title="Chưa xoá xong">
          <p>{problem}</p>
          <p>Phần đã xoá không quay lại được. Bấm xoá lần nữa để xoá nốt phần còn lại.</p>
        </Alert>
      ) : null}
      {reauth ? (
        <Alert tone="warning" title="Cần đăng nhập lại để xoá tài khoản">
          <p>Dữ liệu đã được xoá. Để xoá tài khoản đăng nhập, Firebase cần bạn xác nhận lại danh tính.</p>
          {reauth.includes("password") ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void erase({ password });
              }}
            >
              <Field label="Mật khẩu">{(field) => <TextInput {...field} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}</Field>
              <Button type="submit" tone="danger" loading={busy}>Xác nhận và xoá tài khoản</Button>
            </form>
          ) : null}
          {reauth.includes("google") ? <Button tone="danger" loading={busy} onClick={() => void erase({ password: null })}>Xác nhận bằng Google và xoá tài khoản</Button> : null}
        </Alert>
      ) : null}
      <ConfirmDialog
        open={asking}
        title="Xoá vĩnh viễn dữ liệu đám mây và tài khoản?"
        confirmLabel="Xoá vĩnh viễn"
        confirmation={ERASE_PHRASE}
        busy={busy}
        onCancel={() => setAsking(false)}
        onConfirm={() => void erase()}
      >
        <p>Mọi thiết bị đang đăng nhập tài khoản này sẽ mất dữ liệu đám mây. Dữ liệu cũ còn trên máy (nếu có) không bị đụng tới.</p>
        <p>Hãy đăng xuất ở các thiết bị khác trước: thiết bị còn đăng nhập có thể gửi lại thay đổi chưa kịp gửi.</p>
      </ConfirmDialog>
    </section>
  );
}
