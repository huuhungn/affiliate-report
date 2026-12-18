// Identifiers of the cloud store. A batch id is the legacy `import_batch_sync_id` (the retired db.py), so a file migrated from
// SQLite and the same file imported in the cloud dedupe against each other.
const SYNC_ID_NAMESPACE = "35788392-f297-47bb-8f2f-0a6a8e5af910";

const hexBytes = (uuid: string) => Uint8Array.from(uuid.replace(/-/g, "").match(/../g)!, (pair) => parseInt(pair, 16));

/** RFC 4122 version 5 UUID: what Python's uuid5 returns. */
export async function uuid5(namespace: string, name: string): Promise<string> {
  const prefix = hexBytes(namespace);
  const text = new TextEncoder().encode(name);
  const input = new Uint8Array(prefix.length + text.length);
  input.set(prefix);
  input.set(text, prefix.length);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-1", input)).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** `import_batch_sync_id(account, file_sha)` of affiliate_report/db.py. */
export const batchIdFor = (account: string, fileSha: string) =>
  uuid5(SYNC_ID_NAMESPACE, `batch:${account.trim().toUpperCase()}:${fileSha.toLowerCase()}`);

/** `account_sync_id(code)` of affiliate_report/db.py: the id the legacy app records when an account is deleted. */
export const accountIdFor = (code: string) => uuid5(SYNC_ID_NAMESPACE, `account:${code.trim().toUpperCase()}`);

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** Eight characters of [a-z0-9], the shape the chunk id rule accepts. */
export function newAttemptId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => ALPHABET[byte % ALPHABET.length]).join("");
}

export const newSampleId = () => crypto.randomUUID();
