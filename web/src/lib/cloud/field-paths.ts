// Segments of every Firestore map path the cloud store writes. An account code may contain "." (SARAH.REIGN) and
// Firestore reads a dotted string as a path, so callers pass these to write.ts (`updateFields`, `fieldPath`), which
// builds the FieldPath, never a joined string. The segments are plain data here so this module needs no Firestore SDK.

/** At least one segment; the same shape as `Segments` in write.ts. */
export type Path = readonly [string, ...string[]];

/** `meta/settings`: `accounts.<code>` */
export const accountPath = (code: string): Path => ["accounts", code];

/** `meta/settings`: `targets.<account>.<yyyy-mm>` (an account `"ALL"` holds the cross-account target) */
export const targetPath = (account: string, month: string): Path => ["targets", account, month];

/** `meta/settings`: `prefs.<name>` */
export const prefPath = (name: string): Path => ["prefs", name];

/** `meta/settings`: `prefs.column_aliases.<key>` (a key is a hash of the exact header text) */
export const columnAliasPath = (key: string): Path => ["prefs", "column_aliases", key];

/** `meta/settings`: `prefs.day_notes.<yyyy-mm-dd>` */
export const dayNotePath = (day: string): Path => ["prefs", "day_notes", day];

/** `meta/settings`: `prefs.dream_fund.<key>` (only the key "current" is used) */
export const dreamFundPath = (key: string): Path => ["prefs", "dream_fund", key];

/** `meta/settings`: `prefs.live_reminders.<account>` (an account `"ALL"` is the reminder for all of them) */
export const liveReminderPath = (account: string): Path => ["prefs", "live_reminders", account];

/** `meta/settings`: `views.<id>` */
export const viewPath = (id: string): Path => ["views", id];

/** `meta/index`: `shards.<shardId>` (a shard id is `<account>_<yyyy>`) */
export const shardRevPath = (shardId: string): Path => ["shards", shardId];

/** `manifest/<shardId>`: `batches.<batchId>` */
export const batchPath = (batchId: string): Path => ["batches", batchId];
