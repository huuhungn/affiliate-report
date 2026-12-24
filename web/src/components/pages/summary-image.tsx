import { useEffect, useState } from "react";
import { ImageDown, Share2 } from "lucide-react";
import { Button } from "@/components/ui-system";
import { androidImageShare } from "@/lib/android-native";
import { canvasToPng, downloadPng } from "@/lib/summary-image";
import styles from "./dashboard.module.css";

type ShareRoute = "android" | "web" | null;

/** A PNG of the summary to post in chat groups: downloaded, or handed to the share sheet where there is one. */
export function SummaryImage<Model extends { filename: string }>({ scope, model, render, saveLabel = "Lưu ảnh tóm tắt", shareLabel = "Chia sẻ ảnh", androidLabel = "Chia sẻ ảnh tóm tắt", hideNamesState }: {
  scope: string;
  model: (hideAccountNames: boolean) => Model;
  render: (model: Model) => Promise<HTMLCanvasElement>;
  saveLabel?: string;
  shareLabel?: string;
  androidLabel?: string;
  /** Kept by a parent that takes this away while it loads: a choice to hide the names must not come back undone. */
  hideNamesState?: [boolean, (hide: boolean) => void];
}) {
  const ownState = useState(false);
  const [hideNames, setHideNames] = hideNamesState ?? ownState;
  const [busy, setBusy] = useState(false);
  const [share, setShare] = useState<ShareRoute>(null);
  // A message belongs to the scope it was made for, so another filter never shows it.
  const [result, setResult] = useState<{ scope: string; failed: boolean; text: string } | null>(null);
  const shown = result?.scope === scope ? result : null;

  useEffect(() => {
    // Browser and app features are only known on the client.
    const detect = () => setShare(androidImageShare() ? "android" : canShareImage() ? "web" : null);
    detect();
  }, []);

  async function run(action: "download" | "share") {
    if (busy) return;
    setBusy(true);
    // Cleared first so a repeated result is announced again.
    setResult(null);
    try {
      const card = model(hideNames);
      const canvas = await render(card);
      const text = action === "download" ? await download(canvas, card.filename) : await shareCard(canvas, card.filename);
      if (text) setResult({ scope, failed: false, text });
    } catch (reason) {
      setResult({ scope, failed: true, text: failureText(reason, shareLabel, saveLabel) });
    } finally {
      setBusy(false);
    }
  }

  async function download(canvas: HTMLCanvasElement, filename: string) {
    downloadPng(await canvasToPng(canvas), filename);
    return `Đã tải ảnh ${filename}.`;
  }

  async function shareCard(canvas: HTMLCanvasElement, filename: string) {
    const android = androidImageShare();
    if (android) {
      await shareThroughAndroid(android, canvas.toDataURL("image/png").split(",")[1] ?? "", filename);
      return "Đã mở bảng chia sẻ của Android.";
    }
    try {
      await navigator.share({ files: [new File([await canvasToPng(canvas)], filename, { type: "image/png" })] });
      return "Đã chia sẻ ảnh tóm tắt.";
    } catch (reason) {
      // Closing the share sheet is a choice, not an error.
      if (reason instanceof DOMException && reason.name === "AbortError") return "";
      throw reason;
    }
  }

  return (
    <div className={styles.summaryImage}>
      {share !== "android" ? (
        <Button type="button" loading={busy} leading={<ImageDown size={17} aria-hidden="true" />} onClick={() => void run("download")}>{saveLabel}</Button>
      ) : null}
      {share ? (
        <Button type="button" loading={busy} leading={<Share2 size={17} aria-hidden="true" />} onClick={() => void run("share")}>{share === "android" ? androidLabel : shareLabel}</Button>
      ) : null}
      <label className={styles.hideNames}>
        <input type="checkbox" checked={hideNames} onChange={(event) => setHideNames(event.target.checked)} />
        Ẩn tên tài khoản trong ảnh
      </label>
      <span className={styles.copyStatus} role="status" data-tone={shown?.failed ? "danger" : "success"}>{shown?.text ?? ""}</span>
    </div>
  );
}

const SUMMARY_IMAGE_SOURCE = "summary-image";

class AndroidShareError extends Error {}

function failureText(reason: unknown, shareLabel: string, saveLabel: string) {
  if (reason instanceof AndroidShareError) return reason.message;
  // The share sheet needs a recent tap, and drawing the card (fonts, PNG) can outlast it.
  if (reason instanceof DOMException && reason.name === "NotAllowedError") return `Trình duyệt chưa cho mở bảng chia sẻ. Hãy bấm ${shareLabel} lần nữa hoặc dùng ${saveLabel}.`;
  return "Không tạo được ảnh tóm tắt. Hãy thử lại.";
}

/**
 * Hands the PNG to the app, which writes it before it opens its share sheet. It answers through the
 * same events as its downloads: ready once the sheet is open, error with the reason it could not.
 */
function shareThroughAndroid(share: (pngBase64: string, filename: string) => void, pngBase64: string, filename: string) {
  return new Promise<void>((resolve, reject) => {
    let timer = 0;
    const cleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener("affiliate-report-download-ready", settle);
      window.removeEventListener("affiliate-report-download-error", settle);
    };
    const settle = (event: Event) => {
      const detail = (event as CustomEvent<{ source?: string; message?: string }>).detail;
      if (detail?.source !== SUMMARY_IMAGE_SOURCE) return;
      cleanup();
      if (event.type === "affiliate-report-download-ready") resolve();
      else reject(new AndroidShareError(detail.message || "Android không mở được bảng chia sẻ."));
    };
    window.addEventListener("affiliate-report-download-ready", settle);
    window.addEventListener("affiliate-report-download-error", settle);
    timer = window.setTimeout(() => {
      cleanup();
      reject(new AndroidShareError("Android chưa mở được bảng chia sẻ. Hãy thử lại."));
    }, 30_000);
    try {
      share(pngBase64, filename);
    } catch (reason) {
      cleanup();
      reject(reason);
    }
  });
}

function canShareImage() {
  try {
    return Boolean(navigator.canShare?.({ files: [new File([new Uint8Array(8)], "tom-tat.png", { type: "image/png" })] }));
  } catch {
    return false;
  }
}
