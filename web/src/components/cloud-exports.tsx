"use client";

import { useEffect } from "react";
import { downloadCloudExport, CLOUD_EXPORT_PREFIX } from "@/lib/cloud-export";
import { addNotice } from "@/lib/cloud/notices";
import { errorMessage } from "@/lib/format";

/** Turns a click on an Excel export link of the cloud mode into a file built in the browser (see cloud-export.ts). */
export function CloudExports() {
  useEffect(() => {
    function onClick(event: MouseEvent) {
      const href = (event.target as Element | null)?.closest?.("a")?.getAttribute("href");
      if (!href?.startsWith(CLOUD_EXPORT_PREFIX)) return;
      event.preventDefault();
      event.stopPropagation();
      void downloadCloudExport(href).catch((reason) => addNotice({ id: "export", tone: "warning", text: errorMessage(reason, "Không xuất được tệp Excel.") }));
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  return null;
}
