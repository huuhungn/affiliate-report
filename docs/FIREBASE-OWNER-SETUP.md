# Firebase owner setup

Manual steps for the project owner. They are needed at **Phase 2** (the v2.10.0 cloud release), not now. Design and rationale: [FIRESTORE-ARCHITECTURE.md](FIRESTORE-ARCHITECTURE.md).

Do every step in the Firebase console (<https://console.firebase.google.com>) unless it says otherwise.

## 1. Create the project

1. Create a Firebase project on the free **Spark** plan. Do **not** attach a billing account.
2. Turn **Google Analytics off**.
3. Note the project id; it replaces `<id>` below.

## 2. Enable sign-in providers

In Authentication, enable **Email/Password** and **Google**.

Before you share the app or the allowlist with anyone:

1. Create your own account first: sign up with Email/Password for your address (and verify it), or sign in once with Google.
2. In Authentication settings, under User actions, enable **Email enumeration protection**. It stops the sign-up form from revealing which addresses already exist (the app shows the same neutral message either way). It does **not** stop someone from registering an address nobody has used yet.

The remaining risk is pre-registration: someone who knows an allowlisted address that has no account yet can register it first with a password of their choosing and keep a way into that account after the real owner signs in with Google (pre-account takeover). The allowlist cannot prevent this, because the attacker never needs the mailbox for the password path. Mitigation:

- Ask every new allowlisted user to **sign in with Google first**. Google sign-in links to the existing account and replaces a password nobody verified, and email verification is required for the cloud rules in any case.
- Add an address to the allowlist only right before its owner first signs in, and check Authentication > Users for an unexpected password account on it afterwards (delete that user when in doubt).
- The password minimum is 10 characters (enforced by the app and by the project password policy you may also set in Authentication settings).

Follow-up, not done yet: a Content-Security-Policy for the static site (it needs the Firebase and Google sign-in origins whitelisted and a report-only trial first).

## 3. Create Firestore

1. Create the database in **production mode**.
2. Choose region **asia-southeast1**. The region cannot be changed later.

## 4. Authorized domains spike

Projects created after 2025-04-28 do not list `localhost` as an authorized domain by default, and a bare `127.0.0.1` entry is unverified. Test which origin works before the desktop app is built around it.

1. In Authentication settings, review the authorized domains list.
2. Run the Phase 0 sign-in test page from `http://127.0.0.1:<port>` and complete a Google popup sign-in.
3. Repeat from `http://localhost:<port>` (add `localhost` to the authorized domains first).
4. Record the result, with the date, in [FIRESTORE-ARCHITECTURE.md](FIRESTORE-ARCHITECTURE.md) under "Auth". If only `localhost` works, the launcher opens `http://localhost:<port>`; this is a one-time origin change made before any cloud data exists.

## 5. Register the Web app

1. Add a Web app in project settings.
2. Copy its config object (`apiKey`, `authDomain`, `projectId`, ...) and give it to the Phase 2 PR for `web/src/lib/firebase-config.ts`.
3. This config is **public by design** (the repo is public). It is not a secret; protection comes from the Security Rules and the email allowlist.

## 6. Register the Android app

1. Add an Android app with package name `vn.io.huuhungn.affiliatereport`.
2. Add the SHA-1 fingerprint of the **release signing key**. Without it, Google sign-in in the release APK fails with `DEVELOPER_ERROR`.
3. Download `google-services.json` and put it at `android/native/app/google-services.json`. It is committed: it holds public identifiers only (project and app IDs, OAuth client IDs, the public API key, the release certificate hash), and `.gitleaksignore` carries the API key's fingerprint. The web OAuth client (type 3) in it is the server client ID of the Android Google sign-in.
4. When the release key changes, add the new SHA-1 here, download the file again and commit it.

## 7. Log in to the Firebase CLI once

```powershell
pnpm --dir web install
pnpm --dir web exec firebase login
```

`firebase-tools` is pinned to 16.0.0 in `web/package.json` and the lockfile. Node 22 or newer is required. Run the commands from the repo root.

## 8. Email allowlist and rules deploy

Only emails on the allowlist (with a verified address) can use the cloud. The rules contain SHA-256 hashes, never the emails.

1. At the repo root, create `firestore.allowlist.local.txt`: one email per line. This file is gitignored. **Never commit real emails.**
2. Run `python -m scripts.render_firestore_rules`. It reads the allowlist and writes `firestore.rules.deploy` (a copy of `firestore.rules` with the hashes filled in) and `firebase.deploy.json` (a copy of `firebase.json` pointing at it). All three files are gitignored.
3. Deploy rules and indexes, using `firestore.rules.deploy` as the rules file:

   ```powershell
   pnpm --dir web exec firebase --config ../firebase.deploy.json deploy --only firestore:rules,firestore:indexes --project <id>
   ```

   `pnpm --dir web exec` runs in `web/`, so the config path is `../firebase.deploy.json`; paths inside it resolve from the repo root.

4. Repeat steps 2-3 whenever the allowlist changes or a PR changes the rules or `firestore.indexes.json`. A new index takes some minutes to build (`firestore:indexes --pretty` shows `CREATING`, then `READY`).

Rules changes are **additive only**: a deployed rules version must accept every write shape of the released previous client. Deploy rules before tagging a release; never roll them back with the update feed.

## 9. Pre-tag smoke (v2.10.0)

Before tagging, sign in with Google on the signed `arm64Release` APK and the release installer built from the exact merge SHA, against the real project.

## If the daily quota is exhausted

Spark limits are per project and shared by every user (50k reads, 20k writes, 20k deletes per day). When they run out, the app keeps showing cached data and displays a banner; new loads, imports and undo wait.

- Quotas reset at **midnight Pacific time: 15:00 Vietnam time in winter, 14:00 while the US is on daylight saving time**. The banner shows the computed time.
- Check the Usage tab in the console to see which limit was hit.
- Do not enable billing to get past it; the project is designed for zero spend.
