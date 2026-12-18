"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckCircle2, ChevronDown, FileCheck2, FileSpreadsheet, RotateCcw, ShieldAlert, Upload, X } from "lucide-react";
import { ApiError, ColumnAlias, ColumnPlan, CurrentUser, ImportHistoryRow, ImportWarning, RejectedRow, UndoImportPreview, UploadResponse, forgetColumnAlias, loadAnalytics, loadImportHistory, previewUndoImport, undoImport, uploadExport, visibleRejectedRows } from "@/lib/api";
import { RecentImports } from "@/components/recent-imports";
import { LoadedImportChanges } from "@/components/import-change-summary";
import { ImportOverlapWarning } from "@/components/import-overlap-warning";
import { ConfirmDialog, canWrite, isOwner } from "@/components/ui";
import { ColumnMappingDialog } from "@/components/column-mapping-dialog";
import { Button } from "@/components/ui-system";
import { invalidateApiCache, useApi } from "@/lib/use-api";
import { errorMessage, formatDateTime, formatDay, formatRelativeTime, integer, lastDays } from "@/lib/format";
import type { AccountDirectory } from "@/lib/account-directory";
import styles from "./imports.module.css";

type FileOutcome = "imported" | "duplicate" | "skipped" | "failed";

type FileResult = {
  file: string;
  outcome: FileOutcome;
  detail: string;
  rejectedTotal: number;
  rejectedRows: RejectedRow[];
  warnings: ImportWarning[];
  // Extra column matches this file was read with, and whether each is remembered, was saved now, or could not be saved.
  columnMatches?: NonNullable<UploadResponse["column_matches"]>;
  // Set only for a new batch: a duplicate maps to an older import whose changes are not this upload's.
  batchId?: number;
};

// `batches` holds only new batches: a duplicate file maps to the older batch, and undoing that
// would remove the earlier import instead.
type ImportNotice = { account: string; rows: number; files: number; batches: number[] };

// Only "closed" is stored; expanding clears it so the per-account default applies again next visit.
const GUIDE_PREF_KEY = "tiktok-affiliate-import-guide";

function readGuidePref(): "closed" | null {
  try {
    return window.localStorage.getItem(GUIDE_PREF_KEY) === "closed" ? "closed" : null;
  } catch {
    return null;
  }
}

const MATCH_LABELS = {
  remembered: "Đã dùng cách ghép cột đã lưu",
  saved: "Đã lưu cách ghép cột cho các tệp sau",
  unsaved: "Đã dùng cách ghép cột cho tệp này, chưa lưu cho lần sau",
};

const OUTCOME_LABELS: Record<FileOutcome, string> = {
  imported: "Đã nhập",
  duplicate: "Đã nhập trước đó",
  skipped: "Bỏ qua",
  failed: "Lỗi",
};

// TikTok names exports affiliate_orders<suffix>.xlsx (e.g. affiliate_orders_7674048855708600085.xlsx);
// since 2026-12 they may carry a "<uuid>_" prefix. Mirrors FILENAME_PATTERN in lib/engine/parser.ts:
// change both, or one side keeps accepting or refusing the wrong files.
const EXPORT_FILENAME_RE = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}_)?affiliate_orders.*\.xlsx$/i;
const EXPORT_FILENAME_HINT = 'Chỉ nhận tệp .xlsx có tên bắt đầu bằng "affiliate_orders" (đúng tên TikTok xuất ra, vd. affiliate_orders_1234567890.xlsx).';

function fileSizeText(size: number) {
  if (size < 1024 * 1024) return `${integer.format(Math.max(1, Math.round(size / 1024)))} KB`;
  return `${integer.format(Math.round((size / 1024 / 1024) * 10) / 10)} MB`;
}

function LastImportLine({ account, revision }: { account: string; revision: number }) {
  const { data: row, error } = useApi(
    `import-freshness:${account}:${revision}`,
    async () => {
      // Freshness is all-time on the server; a one-day range only keeps the rest of the analytics payload small.
      const today = lastDays(1);
      const analytics = await loadAnalytics({ accounts: [account], start: today.start, end: today.end });
      return analytics.data_quality.account_freshness.find((item) => item.account === account) ?? null;
    },
    "Không tải được lần nhập cuối.",
  );
  // The region stays mounted so screen readers hear the line that arrives after an account change.
  return (
    <p className={styles.lastImport} data-testid="import-account-freshness" data-state={error ? "error" : row ? (row.last_import_at ? "imported" : "never") : undefined} aria-live="polite">
      {error ? error : !row ? null : row.last_import_at ? (
        <>Lần nhập cuối <time dateTime={row.last_import_at} title={formatDateTime(row.last_import_at)}>{formatRelativeTime(row.last_import_at)}</time> · đơn mới nhất {formatDay(row.latest_order_date)}</>
      ) : "Tài khoản này chưa nhập lần nào"}
    </p>
  );
}

export function ImportsPage({ user, accounts, directory, maxUploadMb }: { user: CurrentUser; accounts: string[]; directory: AccountDirectory; maxUploadMb: number }) {
  const [account, setAccount] = useState(accounts[0] ?? "");
  const [files, setFiles] = useState<FileList | null>(null);
  const [history, setHistory] = useState<ImportHistoryRow[]>([]);
  const [message, setMessage] = useState("");
  const [results, setResults] = useState<FileResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [currentFile, setCurrentFile] = useState("");
  const [processedFiles, setProcessedFiles] = useState(0);
  const [undo, setUndo] = useState<UndoImportPreview | null>(null);
  const [notice, setNotice] = useState<ImportNotice | null>(null);
  const [mapping, setMapping] = useState<{ fileName: string; plan: ColumnPlan; settle: (aliases: ColumnAlias[] | null) => void } | null>(null);
  const [guidePref, setGuidePref] = useState<"open" | "closed" | null>(null);
  // Snapshot taken once on load, so a fresh import does not collapse the guide and shift the page.
  const [importedAccounts, setImportedAccounts] = useState<Set<string> | null>(null);
  const resultTitleRef = useRef<HTMLHeadingElement>(null);
  const fileQueue = useMemo(() => Array.from(files ?? []), [files]);
  const selectedAccount = accounts.includes(account) ? account : accounts[0] ?? "";
  // Bumped after every import, undo or phone upload so the last-import line refetches even when
  // the change did not touch the newest history row (e.g. undoing an older import of this account).
  const [importRevision, setImportRevision] = useState(0);
  const refreshHistory = useCallback(async () => {
    const data = await loadImportHistory(20);
    setHistory(data.items);
    return data.items;
  }, []);
  const refreshAfterImportChange = useCallback(async () => {
    setImportRevision((value) => value + 1);
    await refreshHistory();
  }, [refreshHistory]);
  useEffect(() => {
    async function load() {
      let items: ImportHistoryRow[] = [];
      try { items = await refreshHistory(); }
      catch (reason) { setMessage(errorMessage(reason, "Không thể tải lịch sử nhập.")); }
      // shortcut: only the 20 latest batches are checked, so an account imported long ago may see the guide open once.
      setImportedAccounts(new Set(items.map((item) => item.account)));
      setGuidePref(readGuidePref());
    }
    void load();
  }, [refreshHistory]);
  const guideOpen = guidePref ? guidePref === "open" : importedAccounts !== null && !importedAccounts.has(selectedAccount);
  // The palette's import action opens /imports?pick=file: focus the file picker so Enter or Space
  // opens it (the account step stays a separate choice), then drop the flag so the action works again here.
  const pickFile = useSearchParams().get("pick") === "file";
  const router = useRouter();
  const pathname = usePathname();
  const fileInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!pickFile || !fileInputRef.current) return;
    fileInputRef.current.focus();
    router.replace(pathname, { scroll: false });
  }, [pickFile, pathname, router]);
  useEffect(() => {
    // Closing the notice removes the focused button (or the one the undo dialog returns focus to),
    // which drops focus to <body>; keep keyboard users in the results instead. Runs after the
    // dialog's own close effect, since child effects run first.
    if (!notice && document.activeElement === document.body) resultTitleRef.current?.focus();
  }, [notice]);
  // Set by an undo: the history refresh removes its row, and with it the button the dialog returned focus to.
  const undoneRow = useRef(false);
  useEffect(() => {
    if (undoneRow.current && document.activeElement === document.body) document.getElementById("recent-imports-title")?.focus();
    undoneRow.current = false;
  }, [history]);
  const hasSuccessfulResult = results.some((result) => result.outcome === "imported" || result.outcome === "duplicate");
  const invalidFiles = fileQueue.filter((file) => !EXPORT_FILENAME_RE.test(file.name)).length;
  const completedWithWarnings = results.some((result) => result.warnings.length || result.rejectedTotal || result.outcome === "failed" || result.outcome === "skipped");
  const importSteps = [
    { label: "Tài khoản", state: selectedAccount ? "done" : "active" },
    { label: "Nguồn tệp", state: fileQueue.length ? "done" : selectedAccount ? "active" : "pending" },
    { label: "Kiểm tra", state: busy || results.length ? "done" : fileQueue.length ? "active" : "pending" },
    { label: "Nhập", state: results.length ? "done" : busy ? "active" : "pending" },
    { label: "Kết quả", state: results.length ? "active" : "pending" },
  ];
  // Undo needs the operator/owner role; the API enforces it again in writable_batch.
  const noticeUndo = notice && canWrite(user) && notice.files === 1 && notice.batches.length === 1 ? notice.batches[0] : null;
  const noticeDetail = !notice ? null
    : !notice.files ? "Số liệu không bị cộng hai lần."
    : notice.files > 1 ? "Muốn gỡ một tệp, dùng nút hoàn tác ở mục Các lần nhập gần đây."
    : noticeUndo !== null ? "Nếu chọn nhầm tài khoản, bấm Hoàn tác: ứng dụng cho xem trước phần sẽ gỡ và hỏi xác nhận."
    : null;

  function toggleGuide(open: boolean) {
    // `toggle` also fires when React sets `open`; only a user action differs from the rendered state.
    if (open === guideOpen) return;
    setGuidePref(open ? "open" : "closed");
    try {
      if (open) window.localStorage.removeItem(GUIDE_PREF_KEY);
      else window.localStorage.setItem(GUIDE_PREF_KEY, "closed");
    } catch {
      // Storage unavailable: the guide falls back to its default next time.
    }
  }

  // Resolves with the matches the user confirmed, or null when they cancel. Leaving the page cancels too, so the queue never waits for a dialog nobody can see.
  const pendingMatches = useRef<((aliases: ColumnAlias[] | null) => void) | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pendingMatches.current?.(null);
    };
  }, []);
  const askColumnMatches = (fileName: string, plan: ColumnPlan) =>
    new Promise<ColumnAlias[] | null>((resolve) => {
      if (!mounted.current) return resolve(null);
      const settle = (aliases: ColumnAlias[] | null) => { pendingMatches.current = null; setMapping(null); resolve(aliases); };
      pendingMatches.current = settle;
      setMapping({ fileName, plan, settle });
    });

  async function forgetMatch(header: string) {
    try {
      await forgetColumnAlias(header);
      setResults((items) => items.map((item) => (item.columnMatches ? { ...item, columnMatches: item.columnMatches.filter((match) => match.header !== header) } : item)));
      setMessage(`Đã quên cách ghép cột «${header}». Tệp sau có cột này sẽ được hỏi lại.`);
    } catch (reason) {
      setMessage(errorMessage(reason, "Không quên được cách ghép cột."));
    }
  }

  async function submit() {
    setResults([]);
    setNotice(null);
    setProcessedFiles(0);
    setCurrentFile("");
    if (!canWrite(user)) return setMessage("Tài khoản chỉ xem không có quyền nhập dữ liệu.");
    if (!selectedAccount || !files?.length) return setMessage("Hãy chọn tài khoản và ít nhất một file .xlsx.");
    setBusy(true);
    setMessage("Đang chuẩn bị hàng đợi import…");
    const queued = Array.from(files);
    const collected: FileResult[] = [];
    const newBatches: number[] = [];
    let newFiles = 0;
    let newRows = 0;
    for (const [index, file] of queued.entries()) {
      setCurrentFile(file.name);
      setMessage(`Đang xử lý file ${integer.format(index + 1)}/${integer.format(queued.length)}: ${file.name}`);
      if (!EXPORT_FILENAME_RE.test(file.name)) {
        collected.push({ file: file.name, outcome: "skipped", detail: EXPORT_FILENAME_HINT, rejectedTotal: 0, rejectedRows: [], warnings: [] });
        setProcessedFiles(index + 1);
        setResults([...collected]);
        continue;
      }
      try {
        // The import asks for the matches itself, after its duplicate check; a cancel there is a skip, not a failure.
        let cancelled = false;
        const result = await uploadExport(selectedAccount, file, async (plan) => {
          const chosen = await askColumnMatches(file.name, plan);
          cancelled = chosen === null;
          return chosen;
        }).catch((reason) => {
          if (!cancelled) throw reason;
          return null;
        });
        if (!result) {
          collected.push({ file: file.name, outcome: "skipped", detail: "Đã huỷ ghép cột nên tệp này chưa được nhập.", rejectedTotal: 0, rejectedRows: [], warnings: [] });
          setProcessedFiles(index + 1);
          setResults([...collected]);
          continue;
        }
        const imported = result.inserted + result.updated + result.unchanged;
        if (!result.duplicate) {
          newFiles += 1;
          newRows += imported;
          if (typeof result.batch_id === "number") newBatches.push(result.batch_id);
        }
        collected.push({
          file: file.name,
          outcome: result.duplicate ? "duplicate" : "imported",
          detail: result.duplicate
            ? "File này đã được nhập trước đó, dữ liệu không bị nhân đôi"
            : `${integer.format(result.inserted)} dòng mới · ${integer.format(result.updated)} cập nhật · ${integer.format(result.unchanged)} trùng · tổng ${integer.format(imported)} dòng`,
          rejectedTotal: result.rejected,
          rejectedRows: visibleRejectedRows(result.rejected_rows ?? []),
          warnings: result.warnings ?? [],
          columnMatches: result.column_matches ?? [],
          batchId: !result.duplicate && typeof result.batch_id === "number" ? result.batch_id : undefined,
        });
      } catch (reason) {
        collected.push({ file: file.name, outcome: "failed", detail: errorMessage(reason, "Nhập dữ liệu thất bại."), rejectedTotal: 0, rejectedRows: [], warnings: [] });
      }
      setProcessedFiles(index + 1);
      setResults([...collected]);
    }
    invalidateApiCache();
    try {
      await refreshAfterImportChange();
      setMessage(`Hoàn tất ${integer.format(collected.length)}/${integer.format(queued.length)} file trong hàng đợi.`);
    } catch (reason) {
      setMessage(errorMessage(reason, "Không thể tải lịch sử nhập."));
    }
    if (collected.some((result) => result.outcome === "imported" || result.outcome === "duplicate")) {
      setNotice({ account: selectedAccount, rows: newRows, files: newFiles, batches: newBatches });
    }
    setBusy(false);
    setCurrentFile("");
  }

  async function startUndo(batchId: number) {
    setMessage("");
    try {
      setUndo(await previewUndoImport(batchId));
    } catch (reason) {
      setUndo(null);
      setMessage(errorMessage(reason, "Không xem trước được ảnh hưởng khi hoàn tác."));
    }
  }

  async function confirmUndo() {
    if (!undo) return;
    const batchId = undo.batch_id;
    // After an undo, or when the id no longer holds the previewed import, nothing on the page may point at it.
    function forgetBatch() {
      invalidateApiCache();
      setUndo(null);
      if (notice?.batches.includes(batchId)) setNotice(null);
      // Its result row stops showing a change summary.
      setResults((items) => items.map((item) => (item.batchId === batchId ? { ...item, batchId: undefined } : item)));
      undoneRow.current = true;
    }
    setBusy(true);
    try {
      const result = await undoImport(batchId, undo.confirmation, undo.identity);
      forgetBatch();
      setMessage(`Đã hoàn tác ${result.filename}: gỡ ${integer.format(result.removed_lines)} dòng vừa nhập, đưa ${integer.format(result.restored_lines)} dòng bị ghi đè về đúng số liệu trước đó. Các đơn hàng khác không bị ảnh hưởng.`);
      await refreshAfterImportChange();
    } catch (reason) {
      setMessage(errorMessage(reason, "Hoàn tác thất bại."));
      // 409: the id now holds another import; 404: the previewed one is gone.
      if (reason instanceof ApiError && (reason.status === 409 || reason.status === 404)) {
        forgetBatch();
        await refreshAfterImportChange().catch(() => { undoneRow.current = false; });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`${styles.pageGrid} imports-workflow-page`}>
      <section className={styles.workflow}>
        <div className={styles.sectionHeading}>
          <div>
            <p className="section-label">Nhập dữ liệu</p>
            <h2>Đưa file TikTok vào đúng tài khoản</h2>
            <p>Từng bước rõ ràng, chống nhập trùng và cảnh báo khi mã đơn và SKU có vẻ thuộc nhầm tài khoản.</p>
          </div>
        </div>

        <ol className={styles.stepper} aria-label="Các bước nhập dữ liệu">
          {importSteps.map((step, index) => (
            <li key={step.label} data-state={step.state} aria-current={step.state === "active" ? "step" : undefined}>
              <span>{step.state === "done" ? <Check size={14} aria-hidden="true" /> : index + 1}</span>
              <strong>{step.label}</strong>
            </li>
          ))}
        </ol>

        {!accounts.length ? <div className={`${styles.emptyState} guided-empty-state`} role="status"><div><p className="section-label">Chưa có tài khoản khả dụng</p><h3>{isOwner(user) ? "Tạo tài khoản trước khi nhập dữ liệu" : "Liên hệ chủ sở hữu để được cấp tài khoản"}</h3><p>{isOwner(user) ? "Mỗi tệp TikTok phải được gắn với một tài khoản để chống trùng và lập báo cáo đúng phạm vi." : "Bạn chưa có phạm vi tài khoản được phép nhập. Hệ thống đã khóa chọn tệp và thao tác gửi."}</p></div>{isOwner(user) ? <Link className="button-link" href="/accounts">Tạo tài khoản đầu tiên</Link> : null}</div> : <div className={styles.importStages}>
          <section className={styles.stage} aria-labelledby="import-account-title">
            <div className={styles.stageIndex}>1</div>
            <div className={styles.stageBody}>
              <div className={styles.stageHeading}><div><h3 id="import-account-title">Chọn tài khoản nhận dữ liệu</h3><p>Đây là phạm vi dùng để chống trùng và tổng hợp báo cáo.</p></div></div>
              <div className={`${styles.accountField} field`}>
                <label htmlFor="import-account">Tài khoản TikTok</label>
                <select id="import-account" value={selectedAccount} onChange={(event) => setAccount(event.target.value)} disabled={busy}>{accounts.map((item) => <option key={item} value={item}>{directory.label(item)}</option>)}</select>
              </div>
              {selectedAccount ? <LastImportLine account={selectedAccount} revision={importRevision} /> : null}
            </div>
          </section>

          <section className={styles.stage} aria-labelledby="import-source-title">
            <div className={styles.stageIndex}>2</div>
            <div className={styles.stageBody}>
              <div className={styles.stageHeading}><div><h3 id="import-source-title">Chọn nguồn tệp</h3><p>Dùng tệp có sẵn trên máy này, hoặc gửi thẳng từ điện thoại.</p></div></div>
              <details className={`${styles.exportGuide} export-guide`} open={guideOpen} onToggle={(event) => toggleGuide(event.currentTarget.open)}>
                <summary>Cách lấy tệp Excel từ TikTok<ChevronDown className={styles.guideChevron} size={18} aria-hidden="true" /></summary>
                <div className={styles.guideBody}>
                  <ol>
                    <li>Trên TikTok Shop, mở danh sách đơn hàng affiliate rồi chọn khoảng ngày cần lấy.</li>
                    <li>Bấm xuất dữ liệu và tải tệp Excel (.xlsx) về máy tính hoặc điện thoại.</li>
                    <li>Quay lại trang này, kiểm tra tài khoản ở bước 1 rồi chọn tệp vừa tải.</li>
                  </ol>
                  <p><strong>Xuất trùng ngày với lần trước cũng không sao.</strong> Ứng dụng tự nhận ra đơn đã có và không cộng hai lần.</p>
                  <p>Tên tệp có dạng <code translate="no">affiliate_orders_….xlsx</code>, có thể kèm một đoạn mã ở đầu. Không cần đổi tên.</p>
                </div>
              </details>
              <div className={styles.sourceGrid}>
                <div className={styles.localSource}>
                  <span className={styles.sourceKicker}><FileSpreadsheet size={15} aria-hidden="true" /> Trên thiết bị này</span>
                  <div className={`${styles.dropzone} field dropzone`}>
                    <span className="field-label">Tệp Excel đã xuất từ TikTok</span>
                    <div className={`${styles.filePicker} file-picker`}>
                      <input ref={fileInputRef} className="sr-only" id="import-files" aria-label="File Excel đã xuất từ TikTok" type="file" multiple accept=".xlsx" onChange={(event) => setFiles(event.target.files)} disabled={busy} />
                      <label className={styles.filePickerButton} htmlFor="import-files"><Upload size={17} aria-hidden="true" /> Chọn tệp Excel</label>
                      <span>{fileQueue.length ? `${integer.format(fileQueue.length)} tệp đã chọn` : "Chưa chọn tệp"}</span>
                    </div>
                    <span>Tối đa {integer.format(maxUploadMb)} MB/tệp. Có thể chọn nhiều file để nhập tuần tự.</span>
                  </div>
                  <p className={styles.filenameHint}>{EXPORT_FILENAME_HINT}</p>
                </div>
              </div>
            </div>
          </section>

          {fileQueue.length ? (
            <section className={styles.stage} aria-labelledby="import-review-title">
              <div className={styles.stageIndex}>3</div>
              <div className={styles.stageBody}>
                <div className={styles.stageHeading}>
                  <div><h3 id="import-review-title">Kiểm tra hàng đợi</h3><p>Xác nhận tên và kích thước trước khi nhập vào {directory.label(selectedAccount)}.</p></div>
                  <span className={styles.queueCount}>{busy ? `${integer.format(processedFiles)}/${integer.format(fileQueue.length)} đã xử lý` : `${integer.format(fileQueue.length)} tệp`}</span>
                </div>
                {invalidFiles ? <p className={styles.queueWarning} role="alert"><ShieldAlert size={17} aria-hidden="true" /> {integer.format(invalidFiles)} tệp không đúng tên export và sẽ được bỏ qua.</p> : null}
                <div className={`${styles.importQueue} import-queue`} aria-live="polite">
                  <ol>
                    {fileQueue.map((file, index) => (
                      <li key={`${file.name}-${file.lastModified}`} data-state={index < processedFiles ? "done" : file.name === currentFile ? "active" : "pending"}>
                        <span className={styles.fileStateIcon}>{index < processedFiles ? <Check size={14} aria-hidden="true" /> : <FileCheck2 size={15} aria-hidden="true" />}</span>
                        <span>{file.name}</span>
                        <small>{fileSizeText(file.size)} · {EXPORT_FILENAME_RE.test(file.name) ? "Sẵn sàng" : "Sẽ bỏ qua"}</small>
                      </li>
                    ))}
                  </ol>
                </div>
                <p className={styles.safetyNote}><ShieldAlert size={17} aria-hidden="true" /> Sau khi đọc tệp, hệ thống so mã đơn và SKU với các tài khoản khác và cảnh báo nếu trùng bất thường. Tệp vẫn được lưu để không mất dữ liệu.</p>
                <div className={styles.importActionBar}>
                  <div><strong>Sẵn sàng nhập vào {directory.label(selectedAccount)}</strong><span>Kiểm tra lại tài khoản trước khi tiếp tục.</span></div>
                  <button className="primary" type="button" onClick={() => void submit()} disabled={busy || !selectedAccount || !fileQueue.length}>{busy ? `Đang nhập ${integer.format(processedFiles + 1)}/${integer.format(fileQueue.length)}…` : "Nhập dữ liệu"}</button>
                </div>
              </div>
            </section>
          ) : null}

          {message ? <p className={`${styles.uploadResult} upload-result`} role="status">{message}</p> : null}
          {results.length ? (
            <section className={styles.stage} aria-labelledby="import-result-title">
              <div className={styles.stageIndex}>4</div>
              <div className={styles.stageBody}>
                <div className={styles.stageHeading}><div><h3 id="import-result-title" ref={resultTitleRef} tabIndex={-1}>Kết quả nhập</h3><p>{completedWithWarnings ? "Đã hoàn tất, có mục cần kiểm tra." : "Tất cả tệp đã được xử lý thành công."}</p></div></div>
                {/* This live region renders with the first file result; submit() fills it only after an awaited history refresh, so the notice is announced. */}
                <div role="status">
                  {notice ? (
                    <div className={`${styles.importNotice} import-notice`}>
                      <CheckCircle2 size={19} aria-hidden="true" />
                      <div className={styles.noticeText}>
                        <strong>{notice.files ? `Đã nhập ${notice.files > 1 ? `${integer.format(notice.files)} tệp, ` : ""}${integer.format(notice.rows)} dòng vào ${directory.label(notice.account)}` : "Tệp đã được nhập trước đó"}</strong>
                        {noticeDetail ? <span>{noticeDetail}</span> : null}
                      </div>
                      <div className={styles.noticeActions}>
                        <Link className="button-link" href={`/?account=${encodeURIComponent(notice.account)}`}>Xem tổng quan</Link>
                        {noticeUndo !== null ? <button type="button" onClick={() => void startUndo(noticeUndo)}><RotateCcw size={16} aria-hidden="true" /> Hoàn tác</button> : null}
                      </div>
                      <button type="button" className={styles.noticeClose} aria-label="Đóng thông báo" onClick={() => setNotice(null)}><X size={18} aria-hidden="true" /></button>
                    </div>
                  ) : null}
                </div>
                <ol className={`${styles.importResults} import-results`} aria-label="Kết quả nhập theo từng file">
                  {results.map((result) => (
                    <li key={result.file} className={`${styles.importResult} import-result`} data-outcome={result.outcome}>
                      <div className={styles.resultHeading}><strong>{result.file}</strong><span className="status-badge" data-outcome={result.outcome}>{OUTCOME_LABELS[result.outcome]}</span></div>
                      <span>{result.detail}</span>
                      {/* Fetched once the whole queue is done, so later files cannot change an earlier summary mid-run. */}
                      {result.batchId !== undefined && !busy ? <LoadedImportChanges batchId={result.batchId} revision={importRevision} /> : null}
                      <ImportOverlapWarning warnings={result.warnings} />
                      {result.columnMatches?.length ? (
                        <ul className={styles.columnMatches} aria-label="Cách ghép cột đã lưu">
                          {result.columnMatches.map((match) => (
                            <li key={match.header}>
                              <span>{MATCH_LABELS[match.status]}: «{match.header}» → «{match.field}».</span>
                              {match.status !== "unsaved" ? <Button size="sm" tone="quiet" onClick={() => void forgetMatch(match.header)} disabled={busy}>Quên cách ghép này</Button> : null}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {result.rejectedTotal ? (
                        <details className={styles.rejectedDetails}>
                          <summary>{integer.format(result.rejectedTotal)} dòng bị từ chối{result.rejectedTotal > result.rejectedRows.length ? ` (hiện ${integer.format(result.rejectedRows.length)} dòng đầu)` : ""}</summary>
                          <ul>{result.rejectedRows.map((row) => <li key={`${result.file}-${row.row_number}`}>Dòng {integer.format(row.row_number)}: {row.reason}</li>)}</ul>
                        </details>
                      ) : null}
                    </li>
                  ))}
                </ol>
                {hasSuccessfulResult ? <nav className={`${styles.postActions} post-import-actions`} aria-label="Bước tiếp theo sau khi nhập"><Link className="button-link secondary-link" href="/targets">Đặt mục tiêu tháng</Link></nav> : null}
              </div>
            </section>
          ) : null}
        </div>}
      </section>
      {mapping ? <ColumnMappingDialog fileName={mapping.fileName} plan={mapping.plan} onConfirm={mapping.settle} onCancel={() => mapping.settle(null)} /> : null}
      <RecentImports rows={history} directory={directory} onUndo={(row) => void startUndo(row.id)} />

      <ConfirmDialog
        open={undo !== null}
        title={`Hoàn tác lần nhập ${undo?.filename ?? ""}?`}
        confirmLabel="Hoàn tác lần nhập"
        confirmation={undo?.confirmation}
        busy={busy}
        onCancel={() => setUndo(null)}
        onConfirm={() => void confirmUndo()}
      >
        <p>Hệ thống sẽ gỡ {integer.format(undo?.removed_lines ?? 0)} dòng vừa nhập, và đưa {integer.format(undo?.restored_lines ?? 0)} dòng bị ghi đè về đúng số liệu trước lần nhập này. Các đơn hàng khác không bị ảnh hưởng.</p>
        {undo?.warning ? <p className="hint">{undo.warning}</p> : null}
      </ConfirmDialog>
    </div>
  );
}
