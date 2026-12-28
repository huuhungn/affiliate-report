# Firestore architecture: Cloud Firestore + Firebase Auth as the single source of truth

## Status

- **Approved** by the owner on 2026-12-17. Delivery is phased; **Phase 0 is in progress** (scaffolding, spikes, rules, emulator CI; no release).
- Base: `main` at `ccf9c05` (v2.9.1).
- This file is the durable copy of the design. The working plan (`.omc/plans/firestore-rewrite.md`) is local-only and not in git.
- Supersedes the "no business math in TypeScript" rule in `docs/PHASE-2-ARCHITECTURE.md`.
- Owner setup steps (needed at Phase 2): [FIREBASE-OWNER-SETUP.md](FIREBASE-OWNER-SETUP.md).

## Goals and owner decisions

| Decision | Choice |
|---|---|
| Source of truth | Full rewrite: Cloud Firestore is the only authority. Every local store is a disposable cache. |
| Sign-in | Email + password and Google, through Firebase Auth. |
| Encryption | No client-side encryption. |
| Plan | Spark only: no Blaze, no Storage, no Functions. Zero spend. |
| KPI math | A TypeScript engine in the web client. The Python engine was a live CI oracle until v3.1 and was deleted in v3.2; its frozen outputs (`web/src/lib/engine/golden.json.gz`) still check the engine. |
| Undo | "Newest remaining file wins" (explicit, tested behavior change; see [Undo semantics](#undo-semantics)). |
| Raw Excel rows (`raw_json`) | Not uploaded. Parsed fields only (about 3x less storage and egress). |
| Who may use the cloud | Email allowlist (hashes in the rules) plus a verified email. |
| Rules deploy | The owner deploys rules locally. |
| Legacy cutoff | v3.2 (brought forward from 2027-06-30): the local data API, the legacy export and the oracle are deleted. A device that still holds unmigrated local data is asked to install v3.1.0 first. |
| Going back from cloud | One-way. The legacy SQLite file is kept and never modified, moved or deleted; the JSON backup restores into the cloud only. |
| Users | Up to about 10 people, 1-3 devices each. No cross-account sharing for now. |

Principles:

1. Firestore is the only authority.
2. Cost scales with documents, not rows: immutable chunk docs, small revisioned index docs, no listener on chunks, cache-first reads by known ids.
3. One implementation of business math: the TS engine (the Python one was a test oracle until v3.2).
4. Every release keeps users working. Rules are additive. The app never deletes legacy SQLite.
5. Zero spend, clean licenses (MIT/Apache code). Android binary deps of the Google sign-in (`androidx.credentials`, `googleid`, Play services) include proprietary Google libraries under Google's SDK terms: redistributable in an APK, never copied into the repo.

## Document model

All paths live under `users/{uid}`.

| Path | Content |
|---|---|
| `users/{uid}` | `{schema, createdAt, displayName}` |
| `meta/index` | `{schema, shards: {<shardId>: rev}, settingsRev}`. One listener; the only always-on doc listener besides samples. |
| `manifest/{account}_{yyyy}` | Shard by account and **import year**: `{schema, batches: {<batchId>: Entry}}` |
| `chunks/{batchId}~{attemptId}~{nnn}` | `{schema, batchId, attemptId, index, rowCount, payload: string}`. `payload` is JSON of columnar arrays (Firestore forbids arrays of arrays); the field is exempt from indexing. |
| `meta/settings` | Accounts map, targets `targets.<account>.<yyyy-mm> = {value, at}`, `prefs` (also `prefs.column_aliases.<hash of the header>` = `{header, field, at}`, up to 100 matches of renamed TikTok columns the user confirmed, each written and removed on its own field path; a manifest entry read with such matches carries `columnsSha`, their fingerprint, so a repair rebuilds it the same way; and `prefs.day_notes.<yyyy-mm-dd>` = `{text, at}`, up to 300 notes of days on the trend chart, written and removed the same way; the last write to reach the server wins, as for targets), `views.<id>`. All edits are field-path updates. |
| `samples/{syncId}` | `{account, productName<=200, deadlineAt, status: todo/posted/deleted, extended, videoUrl<=500, note<=500, postedAt, createdAt, clientUpdatedAt, updatedAt}` |
| `devices/{deviceId}` | `{label, platform, appVersion, lastSeenAt, fcmToken: null}`. Heartbeat at most once a day. |
| `meta/migration_{deviceId}` | Migration report (counts, totals, drift, verifiedAt). |

### Entry

`Entry` = `{fileSha, filename (<=120 UTF-8 bytes), importedAt, order, rowCount, plannedChunkCount, chunkCount, attemptId, staleAttempts: [{attemptId, plannedChunkCount}], spanFirst, spanLast, stats{inserted,updated,unchanged,rejected}, state, undoneAt, uploadedBy{deviceId, label<=40}, columnsSha?, reimportedAt?}`.

- `state` is one of `pending`, `committed`, `undone`, `compacted`.
- `order` = `importedAt`; compacted entries keep theirs.
- The fold sorts **row occurrences** by `(order of the source batch, batchId)`. Snapshot rows use the `order` of each attributed source batch, never the snapshot's own.
- No `chunkHashes`: chunk ids are attempt-unique and immutable; integrity comes from `rowCount` and JSON parse.

### Map keys and `FieldPath`

Account codes can contain `.` (for example `SARAH.REIGN`), and Firestore treats `.` in a string field path as a separator. Every map-key write and update (`targets.<account>.<month>`, `index.shards.<shardId>`, `batches.<batchId>`, `views.<id>`) is built with `new FieldPath(...)` segments, never a dotted string. All field writes go through `web/src/lib/cloud/write.ts` (`updateFields`, `setMergedFields`, and batch and transaction wrappers that take segment arrays from `field-paths.ts`); ESLint `no-restricted-imports` forbids importing `updateDoc`, `setDoc`, `writeBatch`, `runTransaction` and `FieldPath` from the SDK anywhere else (dynamic imports and `require` are banned too). A query on a map key builds its field with `fieldPath(...)` from the same module. Doc ids (`{account}_{yyyy}`, chunk ids) may contain `.` safely.

### Not stored

`raw_json`, version numbers and `is_current` (both derived), legacy auth tables, and tombstone/sync-history tables. Cloud tombstones are `status: deleted` sample docs and `undone` entries.

## Sizes and caps

Firestore storage formula: doc name bytes + 32 per doc; strings UTF-8 bytes + 1; field names bytes + 1; int/timestamp 8; map/array = sum of contents.

| Item | Size and cap |
|---|---|
| Entry | Worst case about 650 B (120-byte filename, 40-byte label, 2 stale attempts); typical about 520 B. |
| Manifest shard | Rules cap `batches.size() <= 900`; worst-case entry 710 B, so a full shard is about 640 KB (< 1 MiB with more than 30% headroom). A unit test computes the sizes with the formula and asserts `900 * maxEntry + overhead < 1,048,576 * 0.7`; the rules cap is derived from that test. |
| Chunk | Rows are appended until the encoded payload exceeds **400 KB** (byte-based). About 600-650 B per row columnar, so about 600 rows per chunk (quota math uses 500). Rules cap `payload.size() < 900000`. |
| `meta/settings` | About 30 KB for 5 accounts, 36 months of targets and 50 views. Rules cap `views.size() <= 200`. |

## Import, retry, undo and cleanup

No query ever runs over chunks. Pending is a `runTransaction` over the shard doc (the index rev is untouched: dedupe and the loser rules do not need it); commit and undo are `runTransaction`s over the shard doc plus the index rev. Chunks are written outside the transaction, so no transaction spans thousands of docs. Transactions need the network; import, undo and compaction already require it (a `getDocFromServer(index)` preflight). Settings and samples edit offline.

1. **Pending** (transaction on the shard doc). The shard is the year of the client clock, but a batch already stored in the previous or next year's shard stays there (all three are read), so a clock that crossed New Year never writes a second copy. If the entry is `committed` or `compacted`, stop (dedupe), unless it is committed with missing chunks, which is repaired (below). An `undone` entry is replaced by a new attempt. Otherwise write `Entry{state: pending, attemptId: <8 random chars>, plannedChunkCount}`. A previous pending (or undone, or repaired) attempt moves into `staleAttempts` in the same transaction; clients keep at most 2 entries there, which the size test assumes, and the chunks of an attempt that falls off the list are deleted by the importer at once.
2. **Chunks** `{batchId}~{attemptId}~000..` are written outside the transaction. Rules make them create-only; ids are unique per attempt, so retries never update.
3. **Commit** (transaction on the shard doc and index rev). Abort if the entry's `attemptId` is no longer ours or the state is not `pending`. Otherwise set `committed`, `chunkCount`, `stats`, `spanFirst/Last`.
4. **Loser cleanup.** An attempt that aborts in step 3 deletes its own chunks by derived ids. After commit the winner deletes ids derived from each `staleAttempts` item other than its own attempt (`000 .. plannedChunkCount - 1`; deleting a never-written id is a no-op) and clears the list in a final transaction.

   **Every transaction step is idempotent.** The SDK re-runs a transaction after `unavailable` even when the first commit landed, so each step compares `attemptId`s: a re-run of pending sees its own entry and writes nothing (an attempt never lists itself as stale), a re-run of commit counts as won, and a re-run of undo sees the batch already undone by the same identity. The emulator tests call each step function twice.
5. **Undo:** the preview records the batch's `fileSha` and `attemptId`; the undo transaction refuses (409) any other entry under the same id, otherwise sets `state: undone, undoneAt` plus the index rev, then deletes the entry's chunks (and its stale attempts') by derived ids. The preview folds the remaining batches again, so its removed and restored line counts follow D1 below.
6. **Readers** count only `committed` and `compacted` entries. A committed entry with a missing chunk shows "this import needs to be re-imported" for that batch and is excluded from totals (never silent). Importing the same file again **repairs** it: a new attempt, same `importedAt` and `order`, so the batch keeps its place in the history. Two copies of one batch id in different shards are counted once (the newest) with a notice.
7. **Dedupe.** `batchId` = the existing `import_batch_sync_id(account, file_sha)`. Re-importing a committed file is a no-op. Re-importing an **undone** file imports it again as a new attempt of the same batch id and **keeps its `importedAt` and `order`** (legacy gave it a new place): a new place would make an older export the newest, and its pending lines would replace settled ones. A retry that finds a `pending` entry carrying `order` keeps it too; there is no separate restore action. The number shown on the legacy-style pages (links, the undo phrase) is the import second, stable when an older batch is undone.

### Order of files and the receipt warning

The fold lets the latest `order` win, so an older export imported last would put settled lines back to pending. Files picked together are therefore imported oldest export first (`exportRecency`: latest settlement date, then latest order date; a tie keeps the picking order). The remembered column matches apply, and if any readable file still cannot be dated (a date column missing, or no date in either) the picked order is kept. An older export imported alone is not blocked: the upload receipt says how many settled orders went back to pending, how much received money left the reports, and that undoing that import brings it back.

### Undo semantics

Batch1 key=A, batch2 key=B, batch3 key=B (unchanged, so no version row today). Undo batch2.

| Option | Result | Verdict |
|---|---|---|
| **D1. Newest remaining file wins** (fold over remaining batches) | B | Chosen. Matches replaying the remaining files from scratch; order-independent across devices. |
| D2. Reproduce today ("highest remaining version") | A | Needs delta storage computed against each device's view at import time, which is not order-independent with two importing devices. |

D1 is an explicit behavior change with its own fixture. Measured real databases hold no overlap and no undo gaps, so D1 changes nothing for them.

## Compaction

Frozen into chunk schema 1 before v2.10.

- Chunk rows may carry an optional `seen` column: for each distinct `(key, content)` run, the source batches that carried it, as indexes into a per-chunk `batches` table (self-contained; included in the byte cap), and a parallel `pos` column with the row's index inside each of those files. The fold expands these into occurrences ordered by each source batch's `order` and, inside a batch, by `pos` (so the order of a batch's new versions, which gives report line ids and tie order, equals the uncompacted fold), so a batch migrated later with an `order` inside the compacted range interleaves exactly as in the uncompacted fold. Readers refuse `schema > known` with "update the app".
- **Content identity.** Each chunk row stores `h` = `normalized_hash` (a hash over all 47 headers plus derived fields, `web/src/lib/engine/parser.ts`, ported from the retired Python parser). Versioning and dedupe compare `(business_key, h)`, so a change in a non-uploaded header still creates a version exactly as today. The TS engine reproduces the canonical JSON byte for byte.
- **Trigger** (per account, client-side, online, after an import): stored row-occurrences > 2x distinct versions **and** at least 3 committed batches older than 90 days. The planner requires complete source rows and leaves histories with repeated identical rows inside a file uncompacted, preserving exact row-by-row migration verification and backup replay. A file imported again keeps its old `order`, so its claim also writes `reimportedAt` and the planner ages the batch from the later of the two: it can be undone for the same 90 days as any other upload, while the batches around it still compact (exact, because the fold orders snapshot rows by each source batch's own `order`). Releases up to v3.8.0 neither write nor read the field: a file one of them imported again, or an upload from such a device, compacts as before. The upload of a re-imported file that kept a place older than 90 days also skips this step.
- **Snapshot** = one entry with deterministic id `snapshot-{account}-{last newly covered batchId}`, stored in the final covered batch S's shard. Using the newly covered batch avoids ID collisions when migration inserts older history before S. Its commit transaction spans every `{account}_{yyyy}` shard holding a batch <= S plus the index, aborts if any of those batches changed since pending, and marks them `compacted`. Two devices compacting at once contend on the same entry; the loser deletes its own chunks. Compacted chunks are then deleted by derived ids.
- **Successive compactions:** S2 expands S1's `seen` lists back to original source batches, merges later batches, and names only original batches. A snapshot id never appears in a `seen` list. S2's commit marks S1 `compacted`.
- **Limits:** one compaction covers at most 10 shard-years (10 MiB request limit); larger histories compact in successive runs.
- **Effect:** storage and first-load reads fall to about 1.1x distinct rows (3x without compaction in the worst case). **Undo is disabled for compacted batches**; newer batches undo normally.

### Fold ordering decisions (Phase 1b)

For the phases that write batches. The fold (`web/src/lib/engine/fold.ts`) replays batches by `(order, batchId)`.

- **Ties and migration.** Equal `order` values break by batch id. Legacy `created_at` has second precision and legacy batch ids are uuid5, so migration must set `order` from `created_at` in milliseconds plus the legacy autoincrement rank within the same second; otherwise two same-second imports with overlapping keys could swap.
- **Clock.** Cloud imports set `importedAt` (and so `order`) from the server (request time), never the client clock.
- **Re-import after undo** is a new attempt in the place the batch had (`importedAt` and `order` kept), so an older export imported again does not become the newest. `reimportedAt` records when, for compaction only; the fold never reads it.
- **Compacted batches.** If an Entry says a compacted batch had rows but the snapshot yields none for it, the caller must show "needs re-import", never a silent zero (Phase 2).
- **Key collisions.** A file carrying one business key twice with different content is rejected, as `db.py import_rows` does; the importer calls `assertNoCollisions` before writing, and the fold throws on such a batch.

## Quota math

Per user: 5 accounts, 36 target months, 20 open plus 10 recently posted samples. Spark limits per **project**: 50k reads, 20k writes, 20k deletes per day; 1 GiB storage; 10 GiB/month egress; 1 MiB per doc.

| Scenario | Reads | Writes / deletes | Egress |
|---|---|---|---|
| New device today (5.5k rows, 13 chunks, 3 shards) | about 48 | 1 | about 3.8 MB |
| New device at 60k distinct rows (about 125 chunks, 15 shards) | about 170 | 1 | about 42 MB |
| One daily open (index, settings, 30 samples; chunks are cache-first) | about 32 | heartbeat <= 1/day | about 40 KB plus samples |
| 10 opens a day | about 320 | <= 2 | about 0.5 MB |
| Import of 2k rows | importer: 1 preflight + about 6 transaction reads (three neighbour shards at pending); other device: 1 index + 1 shard + 4 chunks | about 9 | about 1.3 MB per device |
| Edit a sample or target | other device: 1 | 1 | negligible |
| Undo | other device: 2 | 1 batched write + about 5 deletes | negligible |
| Compaction of 60k occurrences into 20k distinct | other device: about 40 | about 40 chunk writes + about 120 deletes, once | about 13 MB |
| Manifest re-read (rev changed) | 1 shard, <= 65 KB per import per device | | < 5 MB/month |

Project-wide: about 350 reads and 20 writes per user-day. With 50% headroom that is about 70 active users on reads. Egress is dominated by first loads (about 42 MB each).

## Where code runs

- **Web:** `web/src/lib/engine/` (TS parser, normalize, business key, fold, chunk codec, compaction, reports, exports) and `web/src/lib/cloud/` (init, auth, index/shards, chunks, settings, samples, outbox, meter, migrate, backup, delete-my-data). `api.ts` keeps its signatures and routes every data call to the cloud; only `/auth/me` and `/api/v1/meta` go to the local server.
- **Desktop Python:** launcher, tray, static server, `/health`, `/api/v1/meta` (version, platform, capabilities including `legacy_unmigrated`), updater endpoints and shutdown. No business data since v3.2. A busy saved port fails loudly (no silent origin change), because the origin includes the port and Auth and IndexedDB are per origin.
- **Android:** no Python since Phase 6. Capacitor serves the export at `https://localhost`; the app answers what `/api/v1/meta` gave (version, `legacy_unmigrated`) through its bridge, and the page verifies the signed update feed (`docs/android-runtime.md`).
- **Pairing and `.affsync`:** phone imports go straight to Firestore. Legacy sync and pairing were removed in v3.1, and `infra/cloudflare` in v3.2.
- **xlsx:** `read-excel-file` parses with the same 47-header validation and 20 MiB / 50,000-row limits; `write-excel-file` produces the exports. Not npm SheetJS.
- **Backup:** JSON export from the local cache (0 reads); restore uses the same idempotent uploader. A restore leaves imports undone in the cloud and samples deleted there as they are; the result counts both and says how to get them back (import the file again; add the sample again). Spark has no managed backups.
- **Delete my data** (`web/src/lib/cloud/erase.ts`, on the cloud settings page): after a typed confirmation, deletes chunks by the ids the manifest derives plus a sweep of the chunk collection, then samples (a live sample is first turned into a tombstone, the only state the rules let be deleted), shards, devices, settings and migration reports, the user document and the index last, then the Auth user. Each step re-reads the server, so a run that stopped half way is finished by running it again. Listing costs one read per doc. `auth/requires-recent-login` after the data is gone asks for the password or Google again and then deletes the account.

## Offline behavior and outbox

- Cache: `persistentLocalCache({tabManager: persistentMultipleTabManager(), cacheSizeBytes: 256 MB})`.
- **Works offline:** all reports (cached index, shards, chunks, settings); sample and settings edits (queued).
- **Needs the network:** first sign-in, new-device load, import, undo, compaction, migration, restore, delete-my-data.
- **Edit stamp.** An edit or deletion of a sample sends `clientUpdatedAt = max(device clock, stored + 1 ms)`, so a device with a slower clock is not locked out by the `>=` rule. Strictly later, because the outbox reads an equal stamp with other fields as a refusal. The rules' one-day limit ahead of the server still holds.
- **Online-only settings edits.** Copying last month's KPI targets and overwriting a saved view replace whole values, so a queued replay could undo newer edits. They run as a transaction on the settings the server holds, fail with a plain message when offline, and are never queued. Single KPI edits and other preferences queue as before.
- **Lost connection.** A queued write is answered only when the server has it. An import whose chunk writes get no answer for 60 s fails with a message and is retried as a new attempt; chunk clean-up is left queued instead of being waited for. Once the commit has landed, a lost connection during the clean-up no longer fails the import. A report folded from a cached shard older than the index is folded again when the network can be asked, and an open page does so as soon as the connection returns.
- **Outbox.** Every queued write is mirrored in a small localStorage outbox until acknowledged. A server rejection (stale `clientUpdatedAt`, sample deleted elsewhere, rules change) becomes a visible notice, never a silent drop. After a restart, once online (at the start of the session and again on every `online` event until it ends, one run at a time), the outbox reads each pending doc from the server and compares it with the entry; a match clears it, a mismatch or `deleted` doc raises the notice. An edit made while the check was waiting is never judged by the older copy: a sample entry is read again first, and settings entries are judged only once the queued writes were answered, counting later edits.
- **Settings journal.** Settings edits are mirrored in a second localStorage journal (`ar.cloud.settingsJournal.<uid>`, newest 50) until the server settles them. After a restart the app reads the settings document from the server and raises a notice for every journal entry the document does not hold (a refused write, or one another device overwrote since, which can be a false alarm), then clears the entry.
- **Sign-out** waits for pending writes. When the wait times out with writes unflushed (sample or settings), nothing is signed out: the UI offers "sign out and discard changes", which forces it. Sign-out always removes this user's `ar.cloud.outbox.<uid>`, `ar.cloud.shardRev.<uid>` and journal keys by uid, then `terminate` and `clearIndexedDbPersistence`. When another tab keeps the cache from being cleared, the result says so (`cacheCleared: false`), the UI asks to close other tabs and reload, and the next start retries the wipe before opening Firestore.
- **Samples listener.** Open (`todo`) samples are listened to in full; posted samples only from the last 14 days (`status == posted and postedAt >= now - 14 days`, index `samples(status, postedAt asc)`: a range without `orderBy` sorts ascending, a descending index does not serve it, and the emulator never says so), so the read cost does not grow with history. Older posted samples are listened to in the local cache only (`source: 'cache'`) and read from the server at most once a day per device (same index), and again as soon as the date of the oldest account changes (an erase made on another device removes the accounts, and no listener can report old posted samples as gone), so a new device still shows the whole board and the on-time statistics cover every posted sample; a third listener on `updatedAt > session start - 2 days` (one field, no composite index) brings another device's recent change to an old posted sample at once, for example a return dated weeks back.
- **`resource-exhausted`:** keep rendering from cache (reads are served cache-only), show a banner with the reset time (the next midnight Pacific, shown in Vietnam time: 15:00, or 14:00 during US daylight saving time), and trip the circuit breaker so the session stops server fetches until that time. The first call after it starts a new session, because the listeners stopped on the error.

## Auth

- **Desktop:** email + password (sign up, sign in, reset, email verification) and Google via `signInWithPopup`; persistence `indexedDBLocalPersistence`. Projects created after 2025-04-28 do not list `localhost` as authorized by default, and a bare `127.0.0.1` entry is unverified, so the Phase 0 **authorized-domain spike** decides the origin. Fallback: the launcher opens `http://localhost:<port>` (binding both `127.0.0.1` and `::1`) and the owner authorizes `localhost`. This is a one-time origin change before any cloud data exists.
- **API key:** left unrestricted by default (Firebase keys are identifiers; protection is rules plus allowlist).
- **Android:** email + password through the JS SDK, unchanged. Google does not work as a popup in a WebView, so the page asks the app for a Google ID token and signs in with `signInWithCredential(GoogleAuthProvider.credential(idToken))` (`signInWithGoogle` in `web/src/lib/cloud/auth.ts` selects the native channel inside the app). `MainActivity.java` registers `AffiliateReportAndroidMessages` through `WebViewCompat.addWebMessageListener`, restricted to the exact loopback origin and main frame; unsupported WebViews fail closed. Android Credential Manager (`androidx.credentials` and `googleid`) uses the web OAuth client from `google-services.json`. Each request has an ID and a fresh nonce, only one Google request runs at a time, and the token's nonce is checked before returning it through its reply proxy. Firebase verifies the token when exchanging it for a session; the local nonce comparison alone does not verify the token signature. It replaces the planned `@capacitor-firebase/authentication@8.7.0` plugin: Capacitor injects its JS bridge only into its own `https://localhost` origin, not into the `http://127.0.0.1:8765` page this app is served from, so plugin calls never reach native code here; the direct bridge also avoids the native `firebase-auth` library and any new npm dependency. Needs `google-services.json` (committed: public identifiers) and the release key SHA-1 in the Firebase Android app; a debug build is signed with another key, so Google sign-in only works on the release-signed APK (email + password works everywhere).
- **Android Excel exports:** cloud-mode `.xlsx` files are built in the page. A request-scoped `save-file` message on the same main-frame-only channel writes the bytes to the cache and opens the system "save as" picker (`ACTION_CREATE_DOCUMENT`, like the other downloads); the app validates at the bridge that the page is the loopback origin, the MIME type is xlsx, the filename is a plain `*.xlsx` name, the encoded size is at most 25 MB and the bytes start with the zip signature.
- **Android WebView floor:** `minWebViewVersion` is 80. Firebase JS SDK 12 is built to ES2020 (release notes 12.0.0), whose optional chaining and nullish coalescing first parse in Chrome 80.
- Same email on both providers: handle `auth/account-exists-with-different-credential`; Settings links providers.
- One signed-in user per app instance; switching clears the cache.
- `auth.py` keeps only the loopback check (OIDC was removed in v3.1, the CSRF check and the local owner in v3.2).

## Security Rules

Summary only; the rules file and its tests are the reference.

- **Gate for every path:** `request.auth != null && request.auth.uid == uid && request.auth.token.email_verified == true && allowed()`. `allowed()` checks `hashing.sha256(request.auth.token.email.lower()).toHexString()` against a list of hashes in `firestore.rules`, so the public repo shows hashes only and the check costs no read. Fallback: a custom claim set by an owner-run Admin SDK script. Real emails are never committed.
- **`chunks`:** create-only (update only if identical), key whitelist, `payload` is a string under 900000 characters (`size()` counts characters; the 1 MiB document limit bounds multi-byte text), `rowCount <= 5000`, id regex `^[A-Za-z0-9_.-]+~[a-z0-9]{8}~[0-9]{3}$`, and the body is bound to its id: `batchId`, `attemptId` and `index` (`>= 0`) must equal the three `~` parts; owner may delete.
- **`manifest/{shard}`:** `batches.size() <= 900`, key whitelist. The client checks this cap (and the 200 accounts of `meta/settings`) before writing and names it. Rules cannot check lists nested inside the `batches` map, so the cap of 2 `staleAttempts` per Entry is enforced by clients only.
- **`samples`:** id is a lower-case UUID (the legacy `sync_id`), `account` matches `ACCOUNT_CODE_RE` (`^[A-Z0-9_.-]{1,64}$`), enums, length caps (200/500/500), `updatedAt == request.time`, `clientUpdatedAt <= request.time + 1d` (keeps the v2.9.0 clock guard, `SAMPLE_CLOCK_SLACK`), last-writer-wins with `>=` on `clientUpdatedAt` so a retried queued write is not rejected, and `status == 'deleted'` is a frozen tombstone: an update may only change `updatedAt` and `clientUpdatedAt`. Only a tombstone may be deleted (delete my data), so no edit path can drop a live sample.
- **`meta/*`, `devices`:** owner only, whitelists, size caps. The owner may list `meta` (delete my data finds the migration reports that way).
- No `get()` or `exists()` (each bills a read).
- Owner deletes stay allowed on every path; on `samples` only for a tombstone: update rights already let the owner overwrite a document, so denying delete would add no protection. The mitigation for a bad client or a stolen session is the JSON backup (Phase 3) plus the allowlist.
- Residual risk: denied requests from strangers still bill a read each. App Check is unusable for a sideloaded APK, so it stays a follow-up.

### Change policy

- **Additive only.** A deployed rules version must accept every write shape of the released N-1 client.
- `web/rules-tests/fixtures/<version>/*.json` records the write shapes of each released client; tests replay all of them.
- Rules are deployed before the tag and never rolled back with the feed.
- Clients refuse a `schema` higher than they know with "update the app".

## Migration of existing SQLite data

> Historical (v2.10 to v3.1). v3.2 deleted the export, oracle and freeze endpoints, `legacy_migration.py` and the migration screen: v3.1.0 is the last version that moves local data. What remains: restore from a cloud backup reuses `runMigration` and `parsePayload`, and the server's read-only check (`affiliate_report/legacy_data.py`, SQLite `mode=ro`) reports `legacy_unmigrated` in `/api/v1/meta` when a database at the `DATABASE_URL` path holds accounts, import batches, samples or targets and has no `legacy-frozen.json` marker. A database it cannot read counts as unmigrated and is logged. The web then shows the install-v3.1-first notice on the sign-in page and in the app shell; it does not block sign-in.

One-way. Pre-migration SQLite copy first.

- **Export (Python, loopback):** per batch, all accepted rows re-normalized by `legacy_migration.renormalize_raw` (the path the removed device sync used), plus accounts, targets, samples (legacy `updated_at` becomes `clientUpdatedAt`; status `filmed` maps to `todo`), prefs and views.
- **Upload (TS):** per batch, the import protocol above with `importedAt` from the legacy batch time. Idempotent and resumable by deterministic batch ids. Merge with an existing cloud account: batches present in any state (including `undone`) are skipped; samples are created if missing and updated only if newer and not `deleted`; settings are filled only where the cloud has none.
- **Peer guard:** the opt-in screen warns and blocks while `sync_history` or recent pairing shows peers, until the user confirms every peer is on the cloud release.
- **Old clients:** the legacy export and `migrations.py` stay until the cutoff. A packaged test migrates fixture DBs from historical schemas (v2.0.29, v2.3.0, v2.5.0, v2.7.0, v2.9.1), built by `scripts/dev/build_legacy_fixtures.py`.

Settled behavior (Phase 2, slice B). Code: `affiliate_report/legacy_migration.py`, `/api/v1/legacy/*` in `api.py`, `web/src/lib/cloud/migrate.ts` and `migrate-model.ts`, screen `web/src/app/settings/cloud/page.tsx` (the login page routes there first while the machine still holds unmigrated SQLite data).

- **Endpoints** (loopback, owner, local mode, `data_admin`; every writer also takes the CSRF token): `POST /api/v1/legacy/backup`, `GET /api/v1/legacy/export` (NDJSON), `POST /api/v1/legacy/oracle?account=` (NDJSON of decoded cloud batches in, measured figures out), `POST /api/v1/legacy/freeze`. `/api/v1/meta` reports `legacy_export` (any account, batch, sample or target on the machine) and `legacy_frozen`.
- **Pre-migration copy:** the SQLite backup API writes `<data dir>/pre-migration/<name>-pre-migration-<stamp>.db` and checks it. It is a separate folder from the `backups` module's before-change backups (those keep the newest three), so it is never pruned. The original is opened read-only and never modified.
- **Payload:** `header` (counts, fingerprint of the exported content), `account`, `target`, `pref`, `view`, `sample`, `tombstone` (deleted samples, undone import batches and deleted accounts, with the time of the deletion), `batch` lines, then `summary` (drift, undo delta and the fingerprint the database had when the export ended). The fingerprint is computed on the export's own connection at the start and again at the end and covers the accounts, targets, batches, samples, prefs, views and tombstones; the reader refuses a payload whose two fingerprints differ (a write landed while it was read, so the payload may lack it) and one whose header counts do not match the lines that arrived (a cut file). Batch ids are always recomputed as `uuid5(account, file sha)`, never taken from the stored `sync_id`; the uploader refuses a mismatch.
- **Order and time:** `importedAt` is the legacy batch time in whole seconds; `order` is that second in ms plus the rank among batches of the same second. Batches are ordered the way the legacy "current" rows were produced: `source_created_at` (`created_at` without it) at full precision, then, in a database that ever received a sync package (so `_rebuild_versions` ran), `sync_id` and row id as that rebuild breaks ties, otherwise only the row id (imports ran one after another). Upload is by the shared `publishBatch` (pending, chunks, commit, cleanup) with these two values stamped on the pending entry. A committed batch keeps its place on a repair.
- **Resume and merge:** present = any state in a server read of every shard. `committed`/`compacted`/`undone` are skipped (a committed one whose chunks are gone is repaired); `pending` is uploaded again under a new attempt. Samples: one transaction per 25 documents, created when missing, replaced only when `clientUpdatedAt` is newer, never when the cloud copy is `deleted`; a legacy `clientUpdatedAt` from a clock running more than a day ahead falls back to the sample's creation time (a fixed value: a rerun never overwrites later cloud edits). A sample tombstone at least as new as the sample's last edit creates or updates the cloud document as `deleted` (account `ALL` when the sample itself is gone); a newer cloud copy stays and is listed. A link that is not http(s), or is over the cap, moves into the note without loss (`adjusted`). Text over a cap is never cut silently: the sample is listed with its full text and is not uploaded until the user agrees to the cut; the cut takes only the note (or the product name) and never the link, and a link that fits nowhere blocks for good. **Settings go by the later edit** per item inside one transaction: a target month compares the legacy `sync_updated_at` with the cloud `at`, preferences compare `updated_at`, a view with the same route and name compares `updatedAt`; an equal or newer cloud value stays and is listed (`conflicts`). Accounts are never changed; a different name, or an account the old app deleted, is listed.
- **Gates before any write:** peers (`syncPackages > 0`, a phone-paired batch in the last 90 days, or pairing switched on) need an explicit confirmation; a non-zero parser drift needs an acknowledgment; text over a cap needs the agreement above. The first two are enforced again inside `runMigration`, not only on the screen.
- **Freeze:** only after every report passes. The endpoint switches pairing off first, then `freeze` takes SQLite's write lock (`BEGIN IMMEDIATE`), recomputes the fingerprint on that connection, compares it with the exported one (a difference answers 409 and nothing is switched; run again) and writes `legacy-frozen.json` into the data dir while still holding the lock. From then on `db.get_engine` refuses (`LegacyFrozenError`, answered 423) every write to the business tables, whatever the code path (requests, a paired phone, sync imports); a transaction that began writing before the marker appeared is rolled back at commit. Schema upgrades by `init_db` still run. The migration, update and shutdown endpoints stay open. The device switches to cloud mode only after the freeze succeeded. The pre-migration copy stays.
- **D1 detection:** the legacy current version of a key is first read through today's parser, so a difference that is only parser drift (already counted in report 1) is not also an undo difference. A key then counts as the D1 pattern when an import was undone (an `import_batch` tombstone exists), the cloud has the row, and either the legacy current version sits in an older batch than the newest occurrence or the undo removed the key's only version although a later file holds the row. Anything else is "unexplained" and fails the run.
- **Report document:** `meta/migration_{deviceId}` holds `schema`, `counts` (batches, rows, samples before and after with the open/posted/deleted split plus the per-sample comparison, settings added, updated and listed conflicts, per-batch differences, oracle results, skipped parts, `ok` and the list of problems), `totals` (account, then order month: current rows, GMV, commission, final received), `drift` and `verifiedAt`. Every list is cut to 20 entries and 300 characters when stored. The verification reads shards, chunks, settings and samples from the server, not the cache. Blocking: a batch, sample or setting that did not arrive, a sample field that differs while the cloud copy is not newer (every field is compared: status, note, link, posted time, deadline, product), settings that read back differently, a batch the old app undid that the cloud still holds committed, text cuts nobody agreed to, parts that could not be compared (compacted history, no oracle; legacy source only). Information only: batches the user undid in the cloud, cloud copies that were newer or deleted, settings the cloud kept.
- **JSON backup of the cloud:** `cloudBackup` writes the same payload (`source: "cloud"`) from this device's data; batches and settings from the loaded history, samples always from the server (it fails loudly when it cannot reach it). It refuses when the manifest lists a committed batch whose data did not load, and when the history is compacted, instead of producing a partial file. Restore is `runMigration` on that payload (no peer or drift gate, nothing to freeze); it merges, so a newer cloud value is kept. The screen `settings/cloud` offers both (download, and restore from a chosen file).

Three separate reports, stored in `meta/migration_{deviceId}`:

| Report | What it checks | Rule |
|---|---|---|
| 1. Parser drift (Python only) | Stored current versions vs re-normalized rows; counts keys whose stored hash differs from today's parser. | Non-zero needs owner acknowledgment; never blocks silently. |
| 2. Engine error | (a) Per exported batch, rows equal the decoded cloud chunks of that batchId. (b) The TS engine decodes all committed/compacted cloud batches and streams them per account to the Python oracle (`POST /api/v1/legacy/oracle`, replay with `fold_semantics="remaining-files"`); both must agree on current rows, GMV, commission, final received, batch and sample counts and the overview JSON. | Both must be zero. |
| 3. Undo-semantics delta | Keys where legacy current differs from the remaining-files result, listed per key. | Tolerated only for the D1 pattern (an undone batch between two batches carrying the key). Measured real DBs: 0. |

## Phases

Each phase is shippable. Release procedure: `affiliate_report/version.py`, `python -m scripts.sync_version`, PR, CI green, then on the exact merge SHA `windows-installer-smoke.yml` and `android-candidate.yml` green, rules deployed if changed, `pnpm --dir web audit --prod` clean, tag (never moved), `release.yml`. Release bundles hard-disable emulators; emulator variants are CI-only and a packaging contract test asserts it.

| Phase | Scope | Release | Effort |
|---|---|---|---|
| 0 | Scaffolding, rules hashing spike, size test, rules and fixtures, indexes, emulator CI, these docs (authorized-domain spike moves to the owner setup in Phase 2; WebView minimum to Phase 3) | none | 4-5 days |
| 1 | TS engine and live Python oracle (`engine-oracle` CI job); no user-visible change | none | 3-4 weeks |
| 2 | Cloud mode on desktop and Android in one release, opt-in; migration with the three reports; owner smoke on the signed `arm64Release` APK and the release installer before tagging | **v2.10.0** | 3-4 weeks |
| 3 | Cloud default, JSON backup/restore, delete-my-data, compaction on, heartbeat, quota banner and circuit breaker, docs | **v3.0.0** | 1-1.5 weeks |
| 4 | Retire sync, pairing, OIDC/session auth and reset; oracle modules and pandas stay; oracle CI job moves to frozen golden JSON for engine PRs | **v3.1.0** | 1 week |
| 5 | Legacy cutoff, brought forward from 2027-06-30: delete the local data API, legacy export/oracle/freeze endpoints, the Python business modules, pandas, openpyxl, SQLAlchemy, `infra/cloudflare` and the local-mode UI; the server reports `legacy_unmigrated` and the web asks such devices to install v3.1.0 first | **v3.2.0** | 3-4 days |
| 6 (optional) | Android without Chaquopy: `https://localhost` origin, JS update check with `@noble/ed25519`; users sign in once more | next release after v3.2.0 | 1.5-2 weeks |

Total: about 10-13 weeks to v3.1, 12-15 with Phase 6. Long poles: Phase 1 parity and the Phase 2 two-platform cutover.

## Risks and pre-mortem

| Risk | Mitigation |
|---|---|
| Shared quota (users, strangers) | Allowlist and verified email; meter and circuit breaker; cache-first reads; user-count check (about 10 expected) |
| TS vs Python drift | Live oracle until v3.1, frozen golden outputs after (the Python engine is gone since v3.2) |
| Overlap growth | Compaction from v3.0; schema frozen in v2.10 |
| Origin instability | Phase 0 spike; fixed port with loud failure; Phase 6 isolated |
| Rules vs released clients | Additive policy, N-1 write fixtures, schema refusal |
| Lost offline edits | Outbox with visible rejections |
| No managed backups | JSON backup; legacy SQLite never touched |

Pre-mortem scenarios:

1. **Quota meltdown.** A regression listens to `chunks` or loops `getDocFromServer`. Prevention: chunk access only through `chunks.ts` (lint rule), read-budget e2e, circuit breaker, cache render on `resource-exhausted`.
2. **Numbers differ.** TS parses `order_date` with a timezone. Prevention: oracle on every PR, naive datetime strings in the payload, the three migration reports, legacy read-only through v3.0.x.
3. **Locked out.** Release APK Google sign-in fails (missing release SHA-1) or the desktop origin is not authorized. Prevention: email + password fallback, Phase 0 domain spike, owner pre-tag smoke.
4. **Manifest growth.** A heavy user nears a shard cap. Prevention: account-year shards, size-derived cap with 30% headroom, compaction, a warning at 70% of cap in Settings.

## ADR

### Decision

Firestore (Spark) is the only source of truth, with Firebase Auth (email + password and Google; Android's account sheet through the app bridge). Order data is stored as immutable chunk docs per import attempt, with account-year manifest shards, a revisioned index doc and compaction snapshots. Undo means "newest remaining file wins". Business logic lives in a TypeScript engine verified by a live Python oracle until v3.1. Python is reduced to the desktop and Android shell.

### Drivers

1. Shared Spark quotas (per project) and 1 MiB documents.
2. Realtime, offline-capable sync on a system browser and an Android WebView, where Google OAuth is blocked in WebViews.
3. KPI parity: migrated numbers must equal today's, and any intended semantic change is named and tested.

### Alternatives considered

| Alternative | Verdict |
|---|---|
| A2. Python computes over a disposable SQLite mirror fed by the JS layer | Viable documented fallback. Needs a mirror bridge, keeps pandas and Chaquopy permanently, and blocks Phase 6. |
| A3. Python reads Firestore over REST | Invalid: no listeners (polling bills reads), token handling, no client cache. |
| B1. One doc per row or version | Invalid: 60k rows = 60k reads for a new device. |
| B3. Mutable current-state doc per account-month | Loses history and undo; overlapping imports rewrite months. |
| D2. Reproduce today's undo | Not order-independent across devices. |
| E2. One transaction over manifest and all chunks | Invalid: near the 10 MiB / 500-write limits, retries as a whole. |
| C2. New desktop shell (Tauri/Electron) | Redoes the signed updater and release pipeline for no gain. |
| C3. Drop Chaquopy at cutover | Too much risk at once; deferred to Phase 6. |
| SQLite authority plus a Firestore sync channel | Rejected by the owner. |

### Why chosen

Reads are bounded by chunk count with about 140x headroom per user. The end state has one runtime. The signed updater and release pipeline stay untouched. Parity risk is handled by the live oracle.

### Consequences

- "No business math in TypeScript" in `docs/PHASE-2-ARCHITECTURE.md` is superseded.
- Version numbers become dense ordinals; undo semantics change for one rare pattern; compacted batches cannot be undone.
- Sign-in and internet are needed for first load, import and undo.
- The cloud switch is one-way. `.affsync`, pairing, OIDC and roles retire.
- Spark has no managed backups; the JSON backup is the recovery path.

### Follow-ups

- Local notifications from `samples.deadlineAt` (`@capacitor/local-notifications`).
- FCM needs a trusted sender, which Spark without Functions lacks.
- App Check if distribution moves to Play.
- Capacitor 9 upgrade unlocks the auth plugin 9.x and firebase 13.
- Phase 6.

## Running the rules tests locally

`pnpm --dir web test:rules` starts the Firestore emulator through `firebase-tools`, pinned to exactly 16.0.0 as a web devDependency (so the lockfile covers it), which needs **Java 25** or newer (`firebase-tools no longer supports Java version before 25`). CI installs Temurin 25 in the `firestore-rules` job. Locally, point `JAVA_HOME` (and `PATH`) at a JDK 25 for this command only; the Android build keeps its own JDK 21.

Facts verified in Phase 0: `hashing.sha256(string).toHexString()` returns upper-case hex, so the rules hash the lower-cased email and the render script writes upper-case hashes. The worst-case manifest entry measures 710 B with the Firestore size formula (the plan estimated 650 B), so the shard cap is 900 entries (about 640 KB) instead of the planned 1000, which would have left about 3% of the 70% budget; `web/src/lib/firestore-size.test.mjs` fails if an Entry field grows past it. One shard holds one account's imports for one year, so 900 is far above real use.

