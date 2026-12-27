// The worker of read-export.ts: a workbook comes in. Back goes its table, the message of the ValueError that rejects
// it, or null when something else went wrong here.
import { loadExport, ValueError } from "../engine/parser.ts";

onmessage = (event: MessageEvent<Uint8Array>) => {
  // The unzipper starts workers of its own. Without them (Safari before 15.5) every file would look broken from here.
  if (typeof Worker === "undefined") return postMessage(null);
  void loadExport(event.data)
    .then((table) => postMessage(table))
    .catch((error) => postMessage(error instanceof ValueError ? error.message : null));
};
