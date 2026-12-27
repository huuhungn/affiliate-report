// The worker of read-export.ts: a workbook comes in. Back goes its table, the message of the ValueError that rejects
// it, or null when something else went wrong here.
import { loadExport, ValueError } from "../engine/parser.ts";

onmessage = (event: MessageEvent<Uint8Array>) => {
  void loadExport(event.data)
    .then((table) => postMessage(table))
    .catch((error) => postMessage(error instanceof ValueError ? error.message : null));
};
