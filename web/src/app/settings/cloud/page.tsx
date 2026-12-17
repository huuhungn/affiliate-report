"use client";

// Moving the data of this machine (SQLite) into the signed-in cloud account. The old data is read, never changed, until
// every check passed; only then this machine switches to the cloud and the old database stops accepting writes.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Progress } from "@/components/ui-system";
import { ApiError, legacyApi } from "@/lib/api";
import { driftIsZero, parsePayload, peerReasons, type MigrationReport, type Payload } from "@/lib/cloud/migrate-model";
import { setDataMode } from "@/lib/data-source";
import styles from "./page.module.css";

// Firebase loads on demand: this screen is the only place of the legacy mode that starts the SDK.
const sdk = () => Promise.all([import("@/lib/cloud/app"), import("@/lib/cloud/auth"), import("@/lib/cloud/api"), import("@/lib/cloud/store"), import("@/lib/cloud/migrate")]);

type Started = { store: import("@/lib/cloud/store").CloudStore; device: import("@/lib/cloud/importer").Device };
type View =
  | { kind: "loading"; text: string }
  | { kind: "none" }
  | { kind: "frozen" }
  | { kind: "review"; payload: Payload; backup: { path: string; bytes: number } }
  | { kind: "running" }
  | { kind: "finished"; report: MigrationReport; problems: string[]; payload: Payload; switched: boolean }
  | { kind: "error"; message: string };

const message = (reason: unknown) => (reason instanceof Error ? reason.message : "Có lỗi không xác định.");
const integer = (value: number) => value.toLocaleString("vi-VN");

export default function CloudMigrationPage() {
  const router = useRouter();
  const [view, setView] = useState<View>({ kind: "loading", text: "Đang kiểm tra dữ liệu trên máy…" });
  const [confirmPeers, setConfirmPeers] = useState(false);
  const [acknowledgeDrift, setAcknowledgeDrift] = useState(false);
  const [skipAsk, setSkipAsk] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, what: "" });
  const started = useRef<Started | null>(null);

  const toCloud = () => {
    setDataMode("cloud");
    window.location.replace("/");
  };

  useEffect(() => {
    let active = true;
    (async () => {
      const meta = await legacyApi.meta().catch(() => null);
      if (!active) return;
      if (meta?.capabilities.legacy_frozen) return setView({ kind: "frozen" });
      if (!meta?.capabilities.legacy_export) return setView({ kind: "none" });
      const [{ openCloud }, auth, api, { CloudStore, DENIED_MESSAGE }] = await sdk();
      const cloud = openCloud();
      const state = await auth.currentUser(cloud);
      if (!active) return;
      if (state.status !== "ready") return router.replace("/login/");
      if ((await auth.checkAccess(cloud, state.user.uid)) !== "ok") return setView({ kind: "error", message: DENIED_MESSAGE });
      const store = new CloudStore(cloud.db, state.user.uid);
      store.signedIn = () => cloud.auth.currentUser?.uid === state.user.uid;
      started.current = { store, device: api.deviceIdentity() };
      setView({ kind: "loading", text: "Đang sao lưu dữ liệu cũ và đọc lại…" });
      const backup = await legacyApi.backup();
      const payload = parsePayload(await legacyApi.exportText());
      if (active) setView({ kind: "review", payload, backup });
    })().catch((reason) => active && setView({ kind: "error", message: message(reason) }));
    return () => {
      active = false;
      started.current?.store.dispose();
    };
    // the router and the setters do not change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function migrate(payload: Payload) {
    const run = started.current;
    if (!run) return;
    setView({ kind: "running" });
    try {
      const { runMigration } = (await sdk())[4];
      const { report, problems } = await runMigration(run.store, payload, {
        device: run.device,
        acknowledgeDrift,
        peersConfirmed: confirmPeers,
        oracle: (account, lines) => legacyApi.oracle(account, lines.map((line) => JSON.stringify(line)).join("\n")),
        onProgress: (done, total, what) => setProgress({ done, total, what }),
      });
      let switched = false;
      if (!problems.length) {
        // The old database is frozen only when its content is exactly what was exported; otherwise nothing is switched and
        // the run can simply be repeated (it skips what the cloud already has).
        await legacyApi.freeze(payload.header.fingerprint ?? "");
        switched = true;
        setDataMode("cloud");
      }
      setView({ kind: "finished", report, problems, payload, switched });
    } catch (reason) {
      const text = reason instanceof ApiError && reason.status === 409 ? `${reason.message} Dữ liệu cũ chưa bị khoá: hãy chạy lại.` : message(reason);
      setView({ kind: "error", message: text });
    }
  }

  return (
    <main className="auth-shell">
      <section className={`auth-card panel ${styles.card}`} aria-labelledby="migrate-title">
        <h1 id="migrate-title">Chuyển dữ liệu lên đám mây</h1>

        {view.kind === "loading" ? <p role="status">{view.text}</p> : null}

        {view.kind === "none" ? (
          <>
            <Alert tone="info" title="Máy này không có dữ liệu cũ cần chuyển." />
            <div className={styles.actions}><Button tone="primary" onClick={toCloud}>Dùng đám mây</Button></div>
          </>
        ) : null}

        {view.kind === "frozen" ? (
          <>
            <Alert tone="success" title="Dữ liệu trên máy này đã được chuyển lên đám mây." />
            <div className={styles.actions}><Button tone="primary" onClick={toCloud}>Mở ứng dụng</Button></div>
          </>
        ) : null}

        {view.kind === "error" ? (
          <>
            <Alert tone="danger" title="Chưa chuyển xong">{view.message}</Alert>
            <p>Dữ liệu cũ trên máy vẫn còn nguyên. Có thể chạy lại: phần đã chuyển sẽ được bỏ qua.</p>
            <div className={styles.actions}><Button onClick={() => window.location.reload()}>Thử lại</Button></div>
          </>
        ) : null}

        {view.kind === "review" ? <Review view={view} state={{ confirmPeers, setConfirmPeers, acknowledgeDrift, setAcknowledgeDrift, skipAsk, setSkipAsk }} onStart={() => void migrate(view.payload)} onSkip={toCloud} /> : null}

        {view.kind === "running" ? (
          <Progress
            label="Đang chuyển dữ liệu"
            value={progress.total ? (progress.done / progress.total) * 100 : 0}
            detail={progress.total ? `${progress.done}/${progress.total} ${progress.what}` : "Đang chuẩn bị…"}
          />
        ) : null}

        {view.kind === "finished" ? <Finished view={view} onOpen={toCloud} onRetry={() => window.location.reload()} /> : null}
      </section>
    </main>
  );
}

type ReviewState = {
  confirmPeers: boolean;
  setConfirmPeers: (value: boolean) => void;
  acknowledgeDrift: boolean;
  setAcknowledgeDrift: (value: boolean) => void;
  skipAsk: boolean;
  setSkipAsk: (value: boolean) => void;
};

function Review({ view, state, onStart, onSkip }: { view: Extract<View, { kind: "review" }>; state: ReviewState; onStart: () => void; onSkip: () => void }) {
  const { payload, backup } = view;
  const { counts, peers } = payload.header;
  const reasons = peerReasons(peers);
  const drift = payload.summary?.drift;
  const needsDrift = drift ? !driftIsZero(drift) : false;
  const ready = (!reasons.length || state.confirmPeers) && (!needsDrift || state.acknowledgeDrift);
  return (
    <>
      <p>Dữ liệu trên máy này sẽ được sao chép lên tài khoản đang đăng nhập. Dữ liệu cũ không bị xoá hay sửa; chỉ sau khi mọi phép đối chiếu đều khớp, máy này mới chuyển sang đám mây.</p>
      <dl className={styles.facts}>
        <div><dt>Lần nhập</dt><dd>{integer(counts.batches)}</dd></div>
        <div><dt>Dòng đơn</dt><dd>{integer(counts.rawRows)}</dd></div>
        <div><dt>Hàng mẫu cần làm</dt><dd>{integer(counts.samples.todo)}</dd></div>
        <div><dt>Hàng mẫu đã đăng</dt><dd>{integer(counts.samples.posted)}</dd></div>
        <div><dt>Account</dt><dd>{integer(counts.accounts)}</dd></div>
        <div><dt>Mục tiêu</dt><dd>{integer(counts.targets)}</dd></div>
      </dl>
      <Alert tone="success" title="Đã sao lưu bản sao nguyên vẹn trên máy">
        <span className={styles.mono}>{backup.path}</span>
      </Alert>

      {reasons.length ? (
        <Alert tone="warning" title="Các thiết bị khác có thể còn dùng bản cũ">
          <ul className={styles.list}>{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
          <p>Dữ liệu một thiết bị cũ ghi sau khi chuyển sẽ không vào được đám mây. Hãy cập nhật mọi thiết bị lên bản này trước.</p>
          <label className={styles.check}>
            <input type="checkbox" checked={state.confirmPeers} onChange={(event) => state.setConfirmPeers(event.target.checked)} />
            <span>Tôi đã cập nhật tất cả thiết bị khác lên bản này.</span>
          </label>
        </Alert>
      ) : null}

      {drift && needsDrift ? (
        <Alert tone="warning" title="Bộ đọc dữ liệu mới tính khác bộ cũ">
          <p>{integer(drift.versionsDiffer)} dòng và {integer(drift.keyChanged)} khoá đơn cho kết quả khác khi đọc lại. Số liệu có thể lệch so với trước.</p>
          <label className={styles.check}>
            <input type="checkbox" checked={state.acknowledgeDrift} onChange={(event) => state.setAcknowledgeDrift(event.target.checked)} />
            <span>Tôi đã xem và chấp nhận khác biệt này.</span>
          </label>
        </Alert>
      ) : null}

      <div className={styles.actions}>
        <Button tone="primary" disabled={!ready} onClick={onStart}>Chuyển dữ liệu lên đám mây</Button>
        <Button tone="quiet" onClick={() => state.setSkipAsk(true)}>Bỏ qua, bắt đầu với đám mây trống</Button>
      </div>
      {state.skipAsk ? (
        <Alert tone="warning" title="Bỏ qua không chuyển dữ liệu?" actions={<Button onClick={onSkip}>Bỏ qua</Button>}>
          Dữ liệu cũ vẫn nằm trên máy, không bị xoá; có thể chuyển sau bằng cách mở lại trang này.
        </Alert>
      ) : null}
    </>
  );
}

function Finished({ view, onOpen, onRetry }: { view: Extract<View, { kind: "finished" }>; onOpen: () => void; onRetry: () => void }) {
  const { report, problems, payload, switched } = view;
  const samples = report.counts.samples;
  const before = payload.header.counts.samples;
  return (
    <>
      {switched ? <Alert tone="success" title="Đã chuyển xong và đối chiếu khớp" /> : <Alert tone="danger" title="Có chỗ chưa khớp nên chưa chuyển máy này sang đám mây">{problems.map((problem) => <p key={problem}>{problem}</p>)}</Alert>}
      <dl className={styles.facts}>
        <div><dt>Lần nhập đã tải lên</dt><dd>{integer(report.counts.batches.uploaded + report.counts.batches.repaired)}</dd></div>
        <div><dt>Đã có sẵn trên đám mây</dt><dd>{integer(report.counts.batches.alreadyThere)}</dd></div>
        <div><dt>Hàng mẫu cần làm (trước, sau)</dt><dd>{integer(before.todo)} → {integer(samples.after.todo)}</dd></div>
        <div><dt>Hàng mẫu đã đăng (trước, sau)</dt><dd>{integer(before.posted)} → {integer(samples.after.posted)}</dd></div>
        <div><dt>Hàng mẫu đã xoá</dt><dd>{integer(samples.after.deleted)}</dd></div>
        <div><dt>Lần nhập đã đối chiếu</dt><dd>{integer(report.engine.batchesChecked)}</dd></div>
      </dl>
      {samples.adjusted ? <Alert tone="info" title={`${integer(samples.adjusted)} hàng mẫu được chỉnh nhẹ để vừa giới hạn`}>Liên kết không phải http/https được đưa vào ghi chú; không dữ liệu nào bị bỏ.</Alert> : null}
      {report.undoDelta.total ? <Alert tone="info" title={`${integer(report.undoDelta.d1)} dòng đơn khác kết quả cũ do cách tính hoàn tác mới`}>Cách mới luôn lấy file còn lại mới nhất.</Alert> : null}
      {report.engine.skipped.length ? <Alert tone="info" title="Một số phần không đối chiếu được">{report.engine.skipped.map((item) => <p key={item}>{item}</p>)}</Alert> : null}
      <div className={styles.actions}>
        {switched ? <Button tone="primary" onClick={onOpen}>Mở ứng dụng</Button> : <Button onClick={onRetry}>Chạy lại</Button>}
      </div>
    </>
  );
}
