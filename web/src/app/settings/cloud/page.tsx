"use client";

// Moving the data of this machine (SQLite) into the signed-in cloud account. The old data is read, never changed, until
// every check passed; only then this machine switches to the cloud and the old database stops accepting writes.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui";
import { Alert, Button, Field, Progress, TextInput } from "@/components/ui-system";
import { ApiError, legacyApi } from "@/lib/api";
import { driftIsZero, findCuts, parsePayload, peerReasons, type MigrationReport, type Payload } from "@/lib/cloud/migrate-model";
import { setDataMode } from "@/lib/data-source";

import styles from "./page.module.css";

// Firebase loads on demand: this screen is the only place of the legacy mode that starts the SDK.
const sdk = () => Promise.all([import("@/lib/cloud/app"), import("@/lib/cloud/auth"), import("@/lib/cloud/api"), import("@/lib/cloud/store"), import("@/lib/cloud/migrate"), import("@/lib/cloud/erase")]);

type Started = { cloud: import("@/lib/cloud/app").Cloud; store: import("@/lib/cloud/store").CloudStore; device: import("@/lib/cloud/importer").Device };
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
  const [acceptTruncation, setAcceptTruncation] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, what: "" });
  const started = useRef<Started | null>(null);

  const toCloud = () => {
    setDataMode("cloud");
    window.location.replace("/");
  };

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
    if ((await auth.checkAccess(cloud, state.user.uid)) !== "ok") throw new Error(DENIED_MESSAGE);
    const store = new CloudStore(cloud.db, state.user.uid);
    store.signedIn = () => cloud.auth.currentUser?.uid === state.user.uid;
    started.current = { cloud, store, device: api.deviceIdentity() };
    return started.current;
  };

  useEffect(() => {
    let active = true;
    (async () => {
      const meta = await legacyApi.meta().catch(() => null);
      if (!active) return;
      if (meta?.capabilities.legacy_frozen) return setView({ kind: "frozen" });
      if (!meta?.capabilities.legacy_export) return setView({ kind: "none" });
      if (!(await connect()) || !active) return;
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
        acceptTruncation,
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

        {view.kind === "review" ? <Review view={view} state={{ confirmPeers, setConfirmPeers, acknowledgeDrift, setAcknowledgeDrift, skipAsk, setSkipAsk, acceptTruncation, setAcceptTruncation }} onStart={() => void migrate(view.payload)} onSkip={toCloud} /> : null}

        {view.kind === "running" ? (
          <Progress
            label="Đang chuyển dữ liệu"
            value={progress.total ? (progress.done / progress.total) * 100 : 0}
            detail={progress.total ? `${progress.done}/${progress.total} ${progress.what}` : "Đang chuẩn bị…"}
          />
        ) : null}

        {view.kind === "finished" ? <Finished view={view} onOpen={toCloud} onRetry={() => window.location.reload()} /> : null}

        {/* The cloud account is managed here whatever this machine holds, also while its old data waits to be moved. */}
        {view.kind === "none" || view.kind === "frozen" || view.kind === "review" ? (
          <>
            <BackupPanel connect={connect} />
            <ErasePanel connect={connect} />
          </>
        ) : null}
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
  acceptTruncation: boolean;
  setAcceptTruncation: (value: boolean) => void;
};

function Review({ view, state, onStart, onSkip }: { view: Extract<View, { kind: "review" }>; state: ReviewState; onStart: () => void; onSkip: () => void }) {
  const { payload, backup } = view;
  const { counts, peers } = payload.header;
  const reasons = peerReasons(peers);
  const drift = payload.summary?.drift;
  const needsDrift = drift ? !driftIsZero(drift) : false;
  const cuts = findCuts(payload);
  const unfit = cuts.filter((cut) => cut.blocked);
  const longText = cuts.filter((cut) => !cut.blocked);
  const ready = (!reasons.length || state.confirmPeers) && (!needsDrift || state.acknowledgeDrift) && !unfit.length && (!longText.length || state.acceptTruncation);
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

      {unfit.length ? (
        <Alert tone="danger" title={`${integer(unfit.length)} hàng mẫu có liên kết dài quá 500 ký tự`}>
          <p>Liên kết không được cắt, nên các hàng mẫu này chưa chuyển được. Hãy rút gọn liên kết trong ứng dụng cũ rồi mở lại trang này.</p>
          <CutList items={unfit} />
        </Alert>
      ) : null}

      {longText.length ? (
        <Alert tone="warning" title={`${integer(longText.length)} hàng mẫu có chữ dài hơn giới hạn của đám mây`}>
          <p>Ghi chú tối đa 500 ký tự, tên sản phẩm tối đa 200. Nếu đồng ý, phần dư ở cuối bị cắt; liên kết video luôn được giữ nguyên. Nếu chưa đồng ý, các hàng mẫu này không được chuyển và việc chuyển máy sang đám mây sẽ chưa hoàn tất. Nội dung đầy đủ nằm dưới đây, và bản sao lưu trên máy vẫn giữ nguyên.</p>
          <CutList items={longText} />
          <label className={styles.check}>
            <input type="checkbox" checked={state.acceptTruncation} onChange={(event) => state.setAcceptTruncation(event.target.checked)} />
            <span>Tôi đã xem nội dung đầy đủ và đồng ý cắt phần dư.</span>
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
      {samples.adjusted ? <Alert tone="info" title={`${integer(samples.adjusted)} hàng mẫu có liên kết được chuyển vào ghi chú`}>Liên kết không phải http/https được đưa nguyên văn vào cuối ghi chú; không ký tự nào bị bỏ.</Alert> : null}
      {samples.cuts.some((cut) => cut.accepted) ? <Alert tone="info" title={`${integer(samples.cuts.filter((cut) => cut.accepted).length)} hàng mẫu đã bị cắt bớt chữ theo xác nhận`}>Phần dư của ghi chú hoặc tên sản phẩm không có trên đám mây; bản đầy đủ vẫn nằm trong dữ liệu cũ và bản sao lưu trên máy.</Alert> : null}
      {samples.keptCloud.length ? <Alert tone="info" title={`${integer(samples.keptCloud.length)} hàng mẫu giữ bản trên đám mây`}>Các hàng mẫu này được sửa hoặc xoá trên đám mây sau lần sửa cuối ở máy cũ, nên bản đám mây được giữ.</Alert> : null}
      {report.counts.settings.conflicts.length ? <Alert tone="info" title={`${integer(report.counts.settings.conflicts.length)} cài đặt giữ giá trị trên đám mây`}>{report.counts.settings.conflicts.slice(0, 20).map((item) => <p key={item}>{item}</p>)}</Alert> : null}
      {report.engine.undone.length ? <Alert tone="info" title={`${integer(report.engine.undone.length)} lần nhập đã hoàn tác trên đám mây`}>Các lần nhập này không được đối chiếu lại.</Alert> : null}
      {report.undoDelta.total ? <Alert tone="info" title={`${integer(report.undoDelta.d1)} dòng đơn khác kết quả cũ do cách tính hoàn tác mới`}>Cách mới luôn lấy file còn lại mới nhất.</Alert> : null}
      {report.engine.skipped.length ? <Alert tone="info" title="Một số phần không đối chiếu được">{report.engine.skipped.map((item) => <p key={item}>{item}</p>)}</Alert> : null}
      <div className={styles.actions}>
        {switched ? <Button tone="primary" onClick={onOpen}>Mở ứng dụng</Button> : <Button onClick={onRetry}>Chạy lại</Button>}
      </div>
    </>
  );
}

function CutList({ items }: { items: ReturnType<typeof findCuts> }) {
  return (
    <ul className={styles.list}>
      {items.slice(0, 20).map((item) => (
        <li key={item.id}>
          <details>
            <summary>{item.productName || "(không tên)"} · {item.account} · {item.fields.map((field) => FIELD_NAMES[field]).join(", ")}</summary>
            <p className={styles.full}><b>Tên sản phẩm ({[...item.productName].length} ký tự):</b> {item.productName}</p>
            {item.note ? <p className={styles.full}><b>Ghi chú ({[...item.note].length} ký tự):</b> {item.note}</p> : null}
            {item.videoUrl ? <p className={styles.full}><b>Liên kết ({[...item.videoUrl].length} ký tự):</b> {item.videoUrl}</p> : null}
          </details>
        </li>
      ))}
      {items.length > 20 ? <li>… và {integer(items.length - 20)} hàng mẫu khác.</li> : null}
    </ul>
  );
}

const FIELD_NAMES = { productName: "tên sản phẩm", note: "ghi chú", videoUrl: "liên kết" } as const;

/** Saves the cloud data of this account as a file, and restores such a file (merged: a newer cloud value is never overwritten). */
function BackupPanel({ connect }: { connect: () => Promise<Started | null> }) {
  const [state, setState] = useState<{ busy: boolean; done?: { tone: "success" | "danger" | "info"; title: string; text?: string[] } }>({ busy: false });
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);

  async function run(work: () => Promise<{ tone: "success" | "danger" | "info"; title: string; text?: string[] } | null>) {
    setState({ busy: true });
    try {
      setState({ busy: false, done: (await work()) ?? undefined });
    } catch (reason) {
      setState({ busy: false, done: { tone: "danger", title: "Chưa xong", text: [message(reason)] } });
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
      if (payload.header.source !== "cloud") throw new Error("Đây không phải tệp sao lưu từ đám mây. Dữ liệu từ máy cũ được chuyển ở bước chuyển dữ liệu.");
      const session = await connect();
      if (!session) return null;
      const { restoreBackup } = (await sdk())[4];
      const { report, problems } = await restoreBackup(session.store, file.text, { device: session.device });
      if (problems.length) return { tone: "danger", title: "Khôi phục xong nhưng có chỗ chưa khớp", text: problems };
      const samples = report.counts.samples;
      return {
        tone: "success",
        title: "Đã khôi phục và đối chiếu khớp",
        text: [`${integer(report.counts.batches.exported)} lần nhập · hàng mẫu cần làm ${integer(samples.after.todo)}, đã đăng ${integer(samples.after.posted)}, đã xoá ${integer(samples.after.deleted)}.`],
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
function ErasePanel({ connect }: { connect: () => Promise<Started | null> }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [problem, setProblem] = useState("");
  const [reauth, setReauth] = useState<("password" | "google")[] | null>(null);
  const [password, setPassword] = useState("");

  async function erase(answer?: { password: string | null }) {
    setBusy(true);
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
