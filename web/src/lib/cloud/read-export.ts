// Unzipping and reading a workbook is one long synchronous block of third-party code, so it runs in a worker.
import { loadExport, ValueError, type ExportTable } from "../engine/parser.ts";

// A worker can die without a word, out of memory for one, and the import would wait for ever. Reading 20,000 rows took
// 25 s with the CPU slowed six times, so this leaves a slow phone with the largest file (50,000 rows) twice its need.
// Past it this thread reads the file again, so the page stalls but the import still ends.
export const WORKER_TIMEOUT_MS = 120_000;

/** The table, the message that rejects the file, or null when no worker could tell. */
function readInWorker(bytes: Uint8Array): Promise<ExportTable | string | null> {
  return new Promise((resolve) => {
    let worker: Worker | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (answer: ExportTable | string | null) => {
      clearTimeout(timer);
      worker?.terminate();
      resolve(answer);
    };
    const giveUp = () => done(null);
    try {
      // The check stands around the construction: the server build would otherwise publish read-worker.ts as a plain
      // file of the export, and the next type check fails on it.
      if (typeof window === "undefined") giveUp();
      else {
        worker = new Worker(new URL("./read-worker.ts", import.meta.url));
        worker.onmessage = (event: MessageEvent<ExportTable | string | null>) => done(event.data);
        worker.onerror = worker.onmessageerror = giveUp;
        timer = setTimeout(giveUp, WORKER_TIMEOUT_MS);
        worker.postMessage(bytes);
      }
    } catch {
      giveUp();
    }
  });
}

/** loadExport off the main thread. Where no worker can tell, this thread reads the file itself. */
export async function readExport(bytes: Uint8Array): Promise<ExportTable> {
  const answer = await readInWorker(bytes);
  if (typeof answer === "string") throw new ValueError(answer);
  return answer ?? loadExport(bytes);
}
