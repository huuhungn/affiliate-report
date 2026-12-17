// Segments of every Firestore map path the cloud store writes. An account code may contain "." (SARAH.REIGN) and
// Firestore reads a dotted string as a path, so callers pass these to `new FieldPath(...segments)`, never a joined
// string. The segments are plain data here so this module needs no Firestore SDK; the lint rule in eslint.config.mjs
// rejects dotted string paths in this folder.

/** `meta/settings`: `accounts.<code>` */
export const accountPath = (code: string): string[] => ["accounts", code];

/** `meta/settings`: `targets.<account>.<yyyy-mm>` (an account `"ALL"` holds the cross-account target) */
export const targetPath = (account: string, month: string): string[] => ["targets", account, month];

/** `meta/settings`: `prefs.<name>` */
export const prefPath = (name: string): string[] => ["prefs", name];

/** `meta/settings`: `views.<id>` */
export const viewPath = (id: string): string[] => ["views", id];

/** `meta/index`: `shards.<shardId>` (a shard id is `<account>_<yyyy>`) */
export const shardRevPath = (shardId: string): string[] => ["shards", shardId];

/** `manifest/<shardId>`: `batches.<batchId>` */
export const batchPath = (batchId: string): string[] => ["batches", batchId];
