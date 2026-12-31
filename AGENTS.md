# AGENTS.md

Cloud-only app: a Next.js static export signs in with Firebase Auth and keeps all business data in
Firestore. A small FastAPI loopback server, packaged with PyInstaller and shipped by an Inno Setup
installer, serves the export, `/health`, `/api/v1/meta` and the Ed25519-signed self-updater; it never
reads or writes business data. The Android build (Capacitor, no Python: it serves the export at `https://localhost` and checks updates in the
page, see `docs/android-runtime.md`) shares the version.

Install v3.1 first: v3.1.0 is the last version that moves v2.x local SQLite data to the cloud. The
server opens a legacy database read-only (`affiliate_report/legacy_data.py`) and reports
`legacy_unmigrated` in the meta capabilities; the web shows a notice asking to install v3.1.0. Never
modify, move or delete a legacy database found on disk.

## Quy tắc không được phá

- **Không bump phiên bản, không tạo tag, không push, không publish feed** nếu người dùng
  chưa yêu cầu rõ ràng. Tag đẩy lên là phát hành thật tới mọi máy người dùng, không thu hồi được.
- **Không tuyên bố "xong" dựa trên mock hay Playwright.** Bằng chứng phải đến từ runtime đã
  đóng gói: cài installer, chạy app, gọi API loopback thật. UI mock qua được không có nghĩa
  bản đóng gói chạy được.
- Kiểm `git log` / `git status` **trước và sau** mỗi lần sửa. Repo này có thể có phiên agent
  khác chạy song song với quyền tự commit/push; báo ngay nếu thấy commit mình không tạo.
- `main` không có branch protection. Release workflow đẩy thẳng `stable.json` lên `main`,
  nên nếu bật protection phải chừa bypass cho `github-actions[bot]`.

## Phiên bản: một nguồn sự thật

`affiliate_report/version.py` là nguồn duy nhất. Mọi nơi khác đều dẫn xuất.

```bash
# sửa APP_VERSION trong affiliate_report/version.py, rồi:
python -m scripts.sync_version           # ghi lại 16 file dẫn xuất
python -m scripts.sync_version --check   # chỉ báo lệch, exit 1
```

- Android `versionCode` suy ra bằng `major*1_000_000 + minor*1_000 + patch` (2.1.2 → 2001002).
- Gate Android dựng thêm bản synthetic **N+1** để thử nâng cấp cùng khóa ký; script tự tính.
- `tests/test_packaging_contract.py` gọi `--check`, nên lệch làm đỏ test cục bộ trong 0,2 giây.

**Cạm bẫy đã trả giá:** các workflow kiểm phiên bản bằng regex **escape dấu chấm**
(`APP_VERSION = "2\.1\.2"`, `versionName='2\.1\.2'`). Thay chuỗi literal `"2.1.2"` không chạm
tới chúng. Ở v2.1.2 điều này làm gate Android hỏng ở phút thứ 20 của CI. `sync_version` xử lý
cả hai dạng — đừng sửa tay.

`sync_version` đọc thẳng file chứ không `import`, vì `__pycache__` cũ từng trả về phiên bản
sai và làm cả repo đồng bộ nhầm mà không báo gì.

## Phát hành

Thứ **duy nhất** khởi động phát hành là push tag `v*.*.*`. Trước đó, trên **đúng SHA của tag**
phải có cả hai workflow thành công với `event=push` trên `main`:

- `windows-installer-smoke.yml`
- `android-candidate.yml`

`release.yml` then does the rest: build the installer, download the APK signed for that exact SHA,
sign `stable.json` with the `UPDATE_SIGNING_KEY_B64` secret (checked against the public key pinned
in `TRUSTED_UPDATE_KEYS` of `updater.py`), create a draft, publish it as a prerelease, push the feed
to `main`, run the updater UI smoke, and only then drop the prerelease flag and mark the release
Latest. Every step fails closed and rolls the feed back to the previous signed one.

The smoke runs `windows-updater-ui-smoke.yml` from two starting versions, five independent Windows
clients each that really press Update Now, and both must pass 5/5:

- **The previous Latest release**, resolved at run time. Most machines update from it, and its update
  page is the newest one users still have (v2.4.0 shipped without this start; a harness that could
  not read the v2.3.0 page went unnoticed until a manual run).
- **2.0.29, pinned.** It is the oldest published release that can still update itself (v2.0.25 and
  older cannot, see the table below; v2.0.26 - v2.0.28 were tagged but never published), it has the
  oldest update page, and it reaches the feed only through the legacy owner redirect. Do not raise
  it while such machines may exist; the `previous_version` default of the smoke workflow stays equal
  to it.

If the previous Latest is 2.0.29, the smoke is dispatched once. A smoke that fails, cannot be found
or does not finish within 35 minutes fails the release.

If the previous Latest cannot update itself, no new release can repair it: its own updater runs
before anything is installed, so every later release is rolled back. Confirm it with a manual smoke,
then change the start in a reviewed PR and tell users of that version to install by hand. Do not just
move the Latest flag: that release is also the source of the rollback feed.

**Bẫy path filter:** `windows-installer-smoke.yml` chỉ chạy khi commit chạm đúng các path
trong filter của nó. Sửa mình `android-candidate.yml` sẽ **không** kích hoạt lại nó, và
release sẽ bị chặn vì thiếu gate trên SHA mới. Khi vá gate Android, hãy chạm thêm một path
nằm trong filter (ví dụ `tests/test_packaging_contract.py`).

## Update channel: canonical repo and legacy owner

The repo was transferred from `anhtahaylove/affiliate-report` to `huuhungn/affiliate-report`.
Builds after v2.3.0 read the signed feed from `huuhungn` first and keep
`anhtahaylove/affiliate-report` and `anhtahaylove/tiktok-affiliate-report` as fallbacks
(`FALLBACK_UPDATE_FEED_URLS`). The Ed25519 check is identical for every source.

- **Never create, fork or rename any repo to `anhtahaylove/affiliate-report` (or
  `anhtahaylove/tiktok-affiliate-report`).** Builds up to v2.3.0 hard-code that feed URL and only
  reach the feed through GitHub's transfer redirect. A repo with that name ends the redirect and
  cuts every old client off auto-update for good; there is no remote fix. The easiest way to do
  it by accident is GitHub's Fork button or a fork prompt from `gh pr create`/`gh repo fork`,
  which default to exactly that name: keep `anhtahaylove`'s write access to the repo and never
  accept such a prompt.
- `release.yml` writes canonical `huuhungn` asset URLs into `stable.json` and, before promotion,
  checks that the legacy owner URLs (raw feed and release assets) serve byte-identical files.
  `tests/test_packaging_contract.py` and `tests/test_updater.py` pin these URLs. A release
  fails before any public change if `gh api repos/anhtahaylove/affiliate-report` stops resolving
  to this repo. If the redirect is ever lost for good, old clients are already cut off: only then
  remove `$legacyRepo` and its checks from `release.yml` (and the matching contract asserts) so
  releases for current clients can continue, and record the decision here.
- The pinned bootstrap `packaging/TikTokAffiliateUpdater-v1.0.0.ps1` contains no repo URL, so a
  repo move never needs to touch it.

Which installed versions can still update themselves (checked against the tags on 2026-12-02):

| Installed version | Auto-update | Why |
|---|---|---|
| v1.0.0 - v1.1.0 | No | No updater. |
| v1.1.1 | No, stuck | Reads the GitHub API `releases/latest` of `anhtahaylove/tiktok-affiliate-report` and looks for `TikTokAffiliateReportSetup-v*.exe` (`tiktok_affiliate_report/updater.py:66` at v1.1.1); current releases ship `AffiliateReportSetup-*`. |
| v1.2.0 - v2.0.10 | No, stuck | Feed `anhtahaylove/tiktok-affiliate-report-updates` was deleted (404). |
| v2.0.11 - v2.0.24 | No, stuck | `INSTALLER_RE` only accepts `TikTokAffiliateReportSetup-*`, so the renamed installer is refused. |
| v2.0.25 | No, stuck | The manifest check accepts the new name, but the install helper still requires `TikTokAffiliateReportSetup-*` (`tiktok_affiliate_report/updater.py:673` at v2.0.25). |
| v2.0.26 and later | Yes | Reads `anhtahaylove/affiliate-report` (v2.0.26 - v2.3.0) or `huuhungn` (later), with fallbacks. |

Stuck machines must install the current installer by hand; their data stays in
`%LOCALAPPDATA%\AffiliateReport\data`. Do not create, restore or rename any repo to "rescue"
them: a repo with an old name ends the redirect that keeps v2.0.26+ updating.

## Đóng gói Windows

- `packaging/build_installer.ps1` gọi `BUILD_EXE.bat` (PyInstaller onedir) rồi Inno Setup.
- Chạy được ở **cả** pwsh 7 lẫn Windows PowerShell 5.1.
- **Mọi `.ps1` chứa tiếng Việt phải giữ UTF-8 BOM.** Không BOM thì 5.1 đọc theo ANSI, chuỗi vỡ
  và script chết với `string is missing the terminator` — rất khó lần ra. `BUILD_EXE.bat` gọi
  `assert_no_embedded_database.ps1` bằng `powershell.exe` (5.1) ngay cả trong CI, nên đây là
  bẫy thật. Có test chặn trong `test_packaging_contract.py`.
- Dùng đường dẫn **ngắn** khi build ngoài repo (ví dụ `C:\wt`): Inno Setup gãy khi vượt
  MAX_PATH, và pnpm từ chối `node_modules` dạng junction.
- `packaging/TikTokAffiliateUpdater-v1.0.0.ps1` được ghim SHA-256 trong feed đã ký. **Đụng vào
  là hỏng bản phát hành đang chạy.**

## Python dependencies: ranges and the lock

`requirements.txt` and `requirements-api.txt` hold the ranges. `requirements-api.lock.txt` pins every
package, transitive ones included, with hashes. The release, the installer candidate, `BUILD_EXE.bat`
and the CI test job install only the lock
(`pip install --no-deps --require-hashes --only-binary :all: -r requirements-api.lock.txt`), so the installer that
ships has exactly the versions CI tested. `--only-binary` makes a pin without a wheel fail loudly instead
of building from source with build tools pip does not hash-check. `--no-deps` lets the lock leave out
Pillow: `pystray` asks for it but does not use it on Windows. PyInstaller stays a separate exact pin,
installed after the lock.

```bash
python -m scripts.lock_requirements                          # after editing requirements*.txt (needs uv)
python -m scripts.lock_requirements --upgrade-package fastapi # move one pin inside its range
python -m scripts.lock_requirements --check                  # offline; CI and the contract tests run it
```

- Relocking keeps every pin the ranges still allow; only `--upgrade-package X` or `--upgrade` moves one.
- The lock is universal (Windows and Linux, Python 3.12), so the Linux CI jobs test the same pins.
- CI step "Check the Python lock matches the ranges" fails when a range changed without a relock. A
  Dependabot security PR that bumps a range fails there: check out its branch, run the command and push
  the lock to the same PR. Comment-only edits to the ranges need no relock.
- Dependabot can also bump a single pin in the lock. If CI then fails to install it (a conflict with
  another pin), run `python -m scripts.lock_requirements --upgrade-package <name>` on its branch instead.
- `START_REPORT.bat` still installs the ranges for running from source.

## Giao diện

Styling is split in two (measured 2026-12-25):

- `web/src/app/globals.css` (~1,110 lines, ~90 global class names): design tokens, theme, base
  element rules and the remaining shared global classes. These names are **unscoped**, and the
  element selectors (`button, input, select` and friends near the top of the file) still style
  every component, including the ones that use CSS modules.
- 26 CSS modules (~4,700 lines) next to the pages and components they style. New UI goes into a module.

Risks that remain: a global class can still collide with another one (at v2.1.2 the update
page's `.download-progress` matched the dashboard's `.target-track` rule and was clipped to 8 px,
and that bug shipped), and a component can reference a global class that no longer exists (#69
found 16 class names with no rule; several had lost their rules in the module migration). Grep for a class before you rename or
delete it, and check that a literal `className` you add actually has a rule.

The UI e2e specs (and `web/e2e/clipping.ts`, which scanned them for content cut by `overflow: hidden`)
drove the pages in local mode against the FastAPI data API, so they were removed with that API in v3.2.
`web/e2e` now covers what runs without a Firebase sign-in: static routes, server meta, the
install-v3.1-first notice and the service worker. Signed-in pages are covered by `page-transitions.spec.ts`
and `pages.spec.ts` (`pnpm test:e2e:cloud` after a `NEXT_PUBLIC_FIREBASE_EMULATOR=1` build; the emulators
need Java 25). Both files skip every test when that variable is missing at run time too, so read the number of
passed tests, not only the exit code. `e2e/seed.mjs empty|one|many` fills the emulator with made-up shops; it is also the quick way
to look at a page by hand. `pages.spec.ts` checks every route for sideways scroll and axe violations: add a
new route to its list.

## Validate dữ liệu: vài quy tắc có nhiều bản sao cố ý

Account codes: `ACCOUNT_CODE_RE` in `web/src/lib/cloud/settings-model.ts` takes the **upper-cased**
value only (`A-Z0-9_.-`); `accounts.tsx` upper-cases the form input before the same check. Saved-view
filters rely on the upper-case-only pattern to refuse a lower-case `"all"` (the comparison with `"ALL"`
is case-sensitive): do not add `a-z` to it.

The TikTok export file name (`affiliate_orders*.xlsx`) has two hand-written copies:
`FILENAME_PATTERN` in `web/src/lib/engine/parser.ts` (the final check) and `EXPORT_FILENAME_RE` in
`imports.tsx` (the pre-check before upload). A mismatch only skips or retries files, but change both.

## Command line tool and MCP server (`web/cli`)

`web/cli/reports.mjs` holds the reports; `affiliate.mjs` prints them and `mcp.mjs` serves them as MCP tools. They read a
backup file only: no sign-in, no Firestore, no write. Keep it that way, because a second place that holds a credential is
a second place to leak it. Figures come from `src/lib/engine`; `engine/app-analytics.ts` is what the dashboard shows and
both sides call it, so add a new dashboard figure there. The MCP SDK and zod are dev dependencies and never reach the app
bundle. In MCP mode stdout belongs to the protocol: log to stderr.

## Android: đã thử và bỏ — thư mục đồng bộ liên tục qua SAF

Từng xây một tính năng để người dùng chọn một thư mục (Download) qua `ACTION_OPEN_DOCUMENT_TREE`
một lần, rồi app tự quét/nhập file mỗi khi mở app. **Đã bỏ hoàn toàn** — người dùng phản hồi việc
phải chọn tài khoản để đồng bộ rắc rối hơn cái lợi, quay lại chọn tệp thủ công cho nhanh gọn. Ghi
lại lý do kỹ thuật ở đây phòng khi có ai định làm lại hướng này:

**Cạm bẫy đã trả giá:** từ Android 11, hệ điều hành **khoá cứng** nút "Sử dụng thư mục này" khi
người dùng chọn thẳng thư mục `Download` gốc qua `ACTION_OPEN_DOCUMENT_TREE` — cùng loại giới hạn
với root bộ nhớ ngoài và `Android/data`/`Android/obb`. Đây là hạn chế của OS, không sửa được từ
phía app; `EXTRA_INITIAL_URI` trỏ thẳng vào đó cũng không né được (chỉ đỡ vài bước điều hướng, tới
đúng chỗ vẫn bị khoá). Bắt buộc phải đi tiếp vào một thư mục **con** bên trong Download mới chọn
được — điều này (cộng với việc phải tự chọn đúng account trước khi đồng bộ) là lý do chính khiến
tính năng bị đánh giá là rắc rối hơn lợi ích mang lại.

Nguồn: [Android Developers — Storage updates in Android 11](https://developer.android.com/about/versions/11/privacy/storage),
[CommonsWare — SAF Restrictions](https://commonsware.com/R/pages/chap-scoped-006).

## Gate cục bộ trước khi đề nghị push

```bash
.venv/Scripts/python -m pytest -q
.venv/Scripts/python -m scripts.sync_version --check
pnpm --dir web lint
pnpm --dir web exec tsc --noEmit
pnpm --dir web test:unit
pnpm --dir web build          # e2e phục vụ từ web/out, phải build lại trước khi chạy e2e
pnpm --dir web test:e2e
pnpm --dir web audit --prod
```

Sửa CSS mà quên `pnpm --dir web build` thì e2e vẫn chạy trên
bản build cũ và cho kết quả sai lệch.
