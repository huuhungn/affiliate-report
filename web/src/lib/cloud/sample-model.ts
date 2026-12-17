// Sample rules of affiliate_report/samples.py on plain data: cleaning, the update rules and the SampleTask shape.
// Dates are epoch ms here; the store turns them into Firestore timestamps. No SDK, so it runs under `node --test`.
import type { SampleTask } from "../samples.ts";
import type { SampleFields } from "./outbox.ts";

export const MAX_NAMES_PER_REQUEST = 100;
export const MAX_NAME_LENGTH = 200;
export const MAX_TEXT_LENGTH = 500;
/** A posting time this far ahead still counts as "now" (POSTED_AT_SLACK). */
const POSTED_AT_SLACK_MS = 5 * 60 * 1000;

/** A request the legacy API refused: the status and the Vietnamese text of its `detail`. */
export class CloudError extends Error {
  readonly status: number;
  constructor(message: string, status = 422) {
    super(message);
    this.name = "CloudError";
    this.status = status;
  }
}

type Millis = { toMillis(): number };

/** A sample document as read from Firestore (timestamps are `{toMillis}`). */
export interface SampleDoc {
  account: string;
  productName?: string | null;
  deadlineAt?: Millis | null;
  status: string;
  extended?: boolean;
  videoUrl?: string | null;
  note?: string | null;
  postedAt?: Millis | null;
  createdAt?: Millis | null;
  clientUpdatedAt: Millis;
}

const iso = (ms: number | null | undefined) => (ms == null ? null : `${new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 19)}Z`);

export function cleanName(value: string): string {
  const name = value.split(/\s+/).filter(Boolean).join(" ");
  if (!name) throw new CloudError("Tên sản phẩm là bắt buộc.");
  if ([...name].length > MAX_NAME_LENGTH) throw new CloudError(`Tên sản phẩm dài tối đa ${MAX_NAME_LENGTH} ký tự.`);
  return name;
}

export function cleanText(value: string | null | undefined, label: string): string | null {
  if (value == null) return null;
  const text = value.trim();
  if ([...text].length > MAX_TEXT_LENGTH) throw new CloudError(`${label} dài tối đa ${MAX_TEXT_LENGTH} ký tự.`);
  return text || null;
}

export function cleanUrl(value: string | null | undefined): string | null {
  const url = cleanText(value, "Link video");
  // Rendered as a link: only web URLs, never javascript: or data:.
  if (url !== null && !/^https?:\/\//i.test(url)) throw new CloudError("Link video phải bắt đầu bằng https://.");
  return url;
}

/** A deadline or posting time must carry its offset: without one the phone and the desktop would read it in different zones. */
export function parseWithOffset(value: string): number {
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(value.trim())) throw new CloudError("Hạn chót phải kèm múi giờ.");
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new CloudError("Ngày giờ không hợp lệ.");
  return ms;
}

export function toSampleTask(id: number, doc: SampleDoc): SampleTask {
  return {
    id,
    account: doc.account,
    product_name: doc.productName ?? "",
    deadline_at: iso(doc.deadlineAt?.toMillis()) ?? "",
    status: doc.status === "posted" ? "posted" : "todo",
    extended: Boolean(doc.extended),
    video_url: doc.videoUrl ?? null,
    note: doc.note ?? null,
    posted_at: iso(doc.postedAt?.toMillis()),
  };
}

export type SampleChanges = Partial<Pick<SampleTask, "account" | "product_name" | "deadline_at" | "status" | "extended">> & {
  posted_at?: string;
  video_url?: string;
  note?: string;
};

/** The fields (document names, dates in ms) one `update_sample` call changes, or none. `knownAccounts` rejects an unknown account. */
export function sampleUpdate(current: SampleDoc, changes: SampleChanges, nowMs: number, knownAccounts: ReadonlySet<string>): SampleFields {
  const fields: SampleFields = {};
  if (changes.account !== undefined) {
    if (!knownAccounts.has(changes.account)) throw new CloudError("Account access denied", 403);
    fields.account = changes.account;
  }
  if (changes.product_name !== undefined) fields.productName = cleanName(changes.product_name);
  if (changes.deadline_at !== undefined) fields.deadlineAt = parseWithOffset(changes.deadline_at);
  if (changes.extended !== undefined) fields.extended = Boolean(changes.extended);
  if (changes.video_url !== undefined) fields.videoUrl = cleanUrl(changes.video_url);
  if (changes.note !== undefined) fields.note = cleanText(changes.note, "Ghi chú");
  const status = changes.status ?? (current.status === "posted" ? "posted" : "todo");
  if (status !== "todo" && status !== "posted") throw new CloudError("Trạng thái không hợp lệ.");
  if (changes.status !== undefined) {
    fields.status = status;
    if (status !== "posted") fields.postedAt = null;
  }
  if (changes.posted_at !== undefined) {
    if (status !== "posted") throw new CloudError("Chỉ ghi giờ đăng cho video đã đăng.");
    const postedAt = Math.floor(parseWithOffset(changes.posted_at) / 1000) * 1000;
    if (postedAt > nowMs + POSTED_AT_SLACK_MS) throw new CloudError("Giờ đăng không được ở tương lai.");
    fields.postedAt = postedAt;
  } else if (status === "posted" && current.status !== "posted") {
    // When the video went up is what "on time" and the keep window are measured from.
    fields.postedAt = Math.floor(nowMs / 1000) * 1000;
  }
  return fields;
}

/** The sample as `fields` leave it, for the optimistic answer of a write that may still be queued. */
export function applyFields(current: SampleDoc, fields: SampleFields): SampleDoc {
  const next: SampleDoc = { ...current };
  const stamp = (value: unknown) => (value == null ? null : { toMillis: () => value as number });
  for (const [name, value] of Object.entries(fields)) {
    if (name === "deadlineAt" || name === "postedAt" || name === "createdAt") (next as unknown as Record<string, unknown>)[name] = stamp(value);
    else (next as unknown as Record<string, unknown>)[name] = value;
  }
  return next;
}
