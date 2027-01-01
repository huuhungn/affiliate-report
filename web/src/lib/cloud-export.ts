import { androidFileSave } from "./android-native.ts";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** No server sends the Excel files, so their links carry this marker and the click is handled here. */
export const CLOUD_EXPORT_PREFIX = "#cloud-export/";

const list = (params: URLSearchParams, key: string) => {
  const values = params.getAll(key);
  return values.length ? values : undefined;
};

/** Builds the file of a `#cloud-export/<orders|daily|income>?<filters>` link from the user's data and saves it. */
export async function downloadCloudExport(href: string): Promise<void> {
  const androidSave = androidFileSave();
  if (typeof window !== "undefined" && window.AffiliateReportAndroid && !androidSave) {
    throw new Error("Ứng dụng Android này chưa xuất được Excel khi dùng dữ liệu đám mây. Hãy cập nhật ứng dụng.");
  }
  const [kind, query = ""] = href.slice(CLOUD_EXPORT_PREFIX.length).split("?");
  const params = new URLSearchParams(query);
  const filters = {
    accounts: list(params, "account"),
    statuses: list(params, "status"),
    start: params.get("start") ?? undefined,
    end: params.get("end") ?? undefined,
    search: params.get("search") ?? undefined,
    productIds: list(params, "product_id"),
    shopIds: list(params, "shop_id"),
  };
  const cloud = await import("./cloud/api.ts");
  const year = params.get("year") ?? "";
  const [bytes, filename] = kind === "income" ? [await cloud.incomeExport(filters.accounts, year), `affiliate-thu-nhap-${year}.xlsx`]
    : kind === "orders" ? [await cloud.ordersExport(filters), "affiliate-orders.xlsx"] : [await cloud.dailyExport(filters), "affiliate-daily-report.xlsx"];
  if (androidSave) return androidSave(bytes, filename, XLSX_MIME); // a blob link cannot leave the WebView: the app saves the bytes
  const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_MIME }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
