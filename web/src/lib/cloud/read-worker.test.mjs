import assert from "node:assert/strict";
import test from "node:test";

import { loadExport } from "../engine/parser.ts";
import { sheetToXlsx } from "./export-xlsx.ts";

test("the worker answers with the table, with the message that rejects the file, or with null", async (t) => {
  let answered;
  globalThis.onmessage = null; // a worker's globals, which Node does not have
  globalThis.postMessage = (answer) => answered(answer);
  globalThis.Worker = class {};
  t.after(() => {
    delete globalThis.onmessage;
    delete globalThis.postMessage;
    delete globalThis.Worker;
  });
  await import("./read-worker.ts");
  const ask = (bytes) =>
    new Promise((resolve) => {
      answered = resolve;
      globalThis.onmessage({ data: bytes });
    });

  const bytes = new Uint8Array(await sheetToXlsx({ name: "s", columns: ["ID đơn hàng"], rows: [["O-1"]], dateColumns: [] }));
  assert.deepStrictEqual(await ask(bytes), await loadExport(bytes));
  const rejected = await loadExport(new Uint8Array([1, 2, 3])).catch((error) => error.message);
  assert.equal(await ask(new Uint8Array([1, 2, 3])), rejected);
  // A table that cannot be posted back (DataCloneError) is no verdict on the file.
  const seen = [];
  globalThis.postMessage = (answer) => {
    seen.push(answer);
    if (answer !== null) throw new Error("could not be cloned");
    answered(answer);
  };
  assert.equal(await ask(bytes), null);
  assert.equal(seen.length, 2);
  // Without workers inside a worker the unzipper cannot run here, whatever the file.
  delete globalThis.Worker;
  assert.equal(await ask(bytes), null);
  assert.equal(seen.length, 3);
});
