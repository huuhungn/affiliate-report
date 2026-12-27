import assert from "node:assert/strict";
import test from "node:test";

import { loadExport, ValueError } from "../engine/parser.ts";
import { sheetToXlsx } from "./export-xlsx.ts";
import { readExport, WORKER_TIMEOUT_MS } from "./read-export.ts";

const workbook = async () => new Uint8Array(await sheetToXlsx({ name: "s", columns: ["ID đơn hàng"], rows: [["O-1"]], dateColumns: [] }));

/** Stands in for the browser's Worker: `answer` says what comes back for the posted file. */
function useWorker(t, answer) {
  const log = [];
  globalThis.window = globalThis;
  globalThis.Worker = class {
    postMessage(bytes) {
      log.push("posted");
      queueMicrotask(() => answer(this, bytes));
    }
    terminate() {
      log.push("terminated");
    }
  };
  t.after(() => {
    delete globalThis.Worker;
    delete globalThis.window;
  });
  return log;
}

test("the worker's table is used and the worker is stopped", async (t) => {
  const table = { header: ["from the worker"], rawHeader: [], dataRows: [] };
  const log = useWorker(t, (worker) => worker.onmessage({ data: table }));
  assert.equal(await readExport(await workbook()), table);
  assert.deepStrictEqual(log, ["posted", "terminated"]);
});

test("without a worker that answers, the file is read here", async (t) => {
  const bytes = await workbook();
  const expected = await loadExport(bytes);
  assert.deepStrictEqual(await readExport(bytes), expected); // no Worker at all
  useWorker(t, (worker) => worker.onerror()); // its script never loaded
  assert.deepStrictEqual(await readExport(bytes), expected);
  useWorker(t, (worker) => worker.onmessageerror()); // its answer could not be received
  assert.deepStrictEqual(await readExport(bytes), expected);
  useWorker(t, (worker) => worker.onmessage({ data: null })); // something else went wrong there
  assert.deepStrictEqual(await readExport(bytes), expected);
  await assert.rejects(readExport(new Uint8Array([1, 2, 3])), ValueError);
  globalThis.Worker = class {
    constructor() {
      throw new Error("blocked");
    }
  };
  assert.deepStrictEqual(await readExport(bytes), expected);
});

test("a file the worker rejects is not read a second time", async (t) => {
  const log = useWorker(t, (worker) => worker.onmessage({ data: "too many rows" }));
  // A good file: reading it here would succeed, so the rejection can only be the worker's.
  await assert.rejects(readExport(await workbook()), (error) => error instanceof ValueError && error.message === "too many rows");
  assert.deepStrictEqual(log, ["posted", "terminated"]);
});

test("a worker that never answers is given up on, and the file is read here", async (t) => {
  const bytes = await workbook();
  const expected = await loadExport(bytes);
  const log = useWorker(t, () => {});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const reading = readExport(bytes);
  t.mock.timers.tick(WORKER_TIMEOUT_MS - 1);
  assert.deepStrictEqual(log, ["posted"]);
  t.mock.timers.tick(1);
  t.mock.timers.reset(); // the read on this thread may need real timers
  assert.deepStrictEqual(log, ["posted", "terminated"]);
  assert.deepStrictEqual(await reading, expected);
});
