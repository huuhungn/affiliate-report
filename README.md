# Affiliate Report

Ứng dụng cho Windows và Android để import Excel export từ TikTok Affiliate, chống double-count khi file bị overlap và theo dõi hiệu suất theo từng affiliate account. Từ v3.0.0 dữ liệu nằm trên đám mây (Firebase Auth + Cloud Firestore, gói miễn phí): đăng nhập một lần là máy tính và điện thoại thấy cùng dữ liệu. UI production là **Next.js Momentum Canvas**; parser, chống trùng và công thức báo cáo chạy bằng engine TypeScript ngay trong ứng dụng.

## Chức năng

- **Đăng nhập và dữ liệu đám mây (v3.0.0)**: đăng nhập bằng Google hoặc email + mật khẩu (chỉ email trong danh sách cho phép). Mỗi tài khoản chỉ thấy dữ liệu của mình (Firestore Security Rules). **Dữ liệu đám mây** has the cloud backup download, restore from a backup file and delete-my-data. Chi tiết: [Kiến trúc Firestore](docs/FIRESTORE-ARCHITECTURE.md).
- Parser đúng 47 cột TikTok; giữ ID dạng text và raw JSON để audit.
- Giới hạn upload 20 MB và 50.000 dòng/file.
- Dedupe file bằng SHA-256; versioning theo `account + order_id + sku_id` khi dữ liệu thay đổi.
- Dashboard `ALL` và từng account: đơn hàng, GMV, hoa hồng, huỷ, KPI ngày/tháng.
- Sửa KPI/ngày theo từng account; owner sửa thêm target tổng `ALL`.
- **Hàng mẫu**: lịch hạn trả mẫu cho sản phẩm nhận miễn phí theo từng account (dán nhiều sản phẩm một lần, chọn hạn chót trên lịch có tô màu và số hàng mẫu đã hẹn mỗi ngày), tự xếp theo hạn gần nhất, nhóm theo ngày, đếm ngược theo giờ thực; còn ≤ 3 ngày tô đỏ, ≤ 5 ngày tô vàng; khối "Ưu tiên ngay" nêu việc làm trước và xếp hạng tài khoản cần ưu tiên; trả bằng video thì ghi giờ đăng thật để biết đúng hạn hay trễ và theo dõi 3 ngày giữ video bằng thanh tiến độ; trả bằng LIVE thì đáp ứng tiêu chí ngay, một phiên trả được nhiều mẫu, có đồng hồ đếm 10 phút trong giỏ và đánh dấu đã ghim cho từng sản phẩm; mẫu chưa trả mà đã có video bán đúng sản phẩm đó thì được gợi ý ghi nhận bằng một lần bấm; gia hạn +7 ngày, link video, nhịp video/ngày cần giữ. Mục Hàng mẫu trên menu hiện số mẫu quá hạn hoặc còn ≤ 3 ngày, Tổng quan đưa chúng lên đầu việc cần làm; mẫu quá hạn hiện thời gian còn lại trong 28 ngày đăng bù; tài khoản từ 5 mẫu mở mà chưa trả mẫu nào và có mẫu quá hạn được cảnh báo có thể bị khoá xin mẫu.
- Upload `.xlsx`, phản hồi duplicate/inserted/updated/unchanged/rejected và lịch sử import gần nhất.
- Cloud-only: sign in with Google (Firebase Auth); data lives in Firestore under the signed-in account, so every device of that account sees the same data without pairing or sync packages.
- A device that still holds unmigrated local data from v2.x must install v3.1.0 first to move it (see [Legacy local data](#legacy-local-data)).
- Android serves the bundled web app at `https://localhost` with no local server; the update page verifies the signed feed itself before the app installs an APK.
- PWA responsive dùng chung cho web/desktop/Android, có safe-area, bottom navigation và luồng cài APK riêng cho Android.

## Cài và chạy trên máy Windows không cần Python

Tải installer từ [public GitHub Releases](https://github.com/huuhungn/affiliate-report/releases), đối chiếu `SHA256SUMS.txt`, rồi chạy `AffiliateReportSetup-v3.12.0.exe`.

Installer cài theo user vào `%LOCALAPPDATA%\AffiliateReport`, tạo shortcut Desktop/Start Menu. Double-click app sẽ:

1. khởi động FastAPI trên một cổng loopback còn trống;
2. phục vụ Next.js đã bundle cùng EXE;
3. tạo biểu tượng ở Windows system tray;
4. tự mở `http://127.0.0.1:<port>` trong trình duyệt.

App chỉ chạy một instance. Nếu mở shortcut lần nữa, instance mới sẽ mở lại dashboard hiện tại rồi tự thoát.

### Cách cài và mở app

1. Tải file setup mới nhất và `SHA256SUMS.txt` từ public Releases.
2. Mở PowerShell tại thư mục tải xuống và kiểm tra hash nếu cần:

   ```powershell
   Get-FileHash .\AffiliateReportSetup-v3.12.0.exe -Algorithm SHA256
   ```

   Giá trị phải trùng dòng tương ứng trong `SHA256SUMS.txt`.
3. Double-click setup. Vì app chưa có Authenticode, nếu SmartScreen hiện cảnh báo thì chọn **More info** → **Run anyway** sau khi đã kiểm tra hash.
4. Giữ tuỳ chọn tạo shortcut Desktop, hoàn tất cài đặt rồi mở **Affiliate Report** từ Desktop hoặc Start Menu.
5. Chờ vài giây; app tự mở trình duyệt tại một địa chỉ `http://127.0.0.1:<port>` chỉ truy cập được trên chính máy đó.

Lần đầu sử dụng: vào **Accounts** tạo account, vào **Imports** chọn account và upload file TikTok `.xlsx`, sau đó xem **Dashboard**/**Analytics** và đặt KPI tại **Targets**. Scope **ALL** tự tổng hợp các account; không upload file vào **ALL**.

### Mở lại, đóng app và xử lý lỗi

- Mở lại: dùng shortcut Desktop hoặc Start Menu; không cần chạy command.
- App không có cửa sổ desktop riêng; trình duyệt chính là giao diện. Đóng tab trình duyệt không dừng backend.
- Muốn dừng hoàn toàn: dùng nút **Thoát ứng dụng** trên web app, hoặc nhấp phải biểu tượng tray và chọn **Thoát ứng dụng**.
- Muốn mở lại dashboard khi app đang chạy: double-click biểu tượng tray hoặc mở shortcut lần nữa.
- Nếu trình duyệt không tự mở: mở shortcut lần nữa hoặc chọn **Mở Affiliate Report** trong tray. Log chẩn đoán nằm tại `%LOCALAPPDATA%\AffiliateReport\data\launcher.log`.
- Nếu app bị chặn khi cài/chạy: kiểm tra SmartScreen/antivirus và xác minh SHA-256 trước khi cho phép.
- Updates and reinstalls never touch a local database left by an older version. To delete cloud data, use **Dữ liệu đám mây → Xoá dữ liệu đám mây**; a wrong import is undone from **Imports**.

Máy người dùng không cần Python, Node.js, pnpm, Docker hoặc Railway. A legacy local database from v2.x stays at `%LOCALAPPDATA%\AffiliateReport\data\affiliate_report.db`; the app never modifies, moves or deletes it, and it is never bundled into the installer.

## Cài và sử dụng trên Android

Tải `AffiliateReport-v3.12.0-arm64.apk` từ cùng trang Releases và đối chiếu dòng tương ứng trong `SHA256SUMS.txt`. APK hỗ trợ thiết bị Android 7.0 trở lên dùng ABI `arm64-v8a`.

1. Mở APK, cho phép trình duyệt hoặc trình quản lý tệp cài ứng dụng không rõ nguồn khi Android yêu cầu, rồi xác nhận cài đặt.
2. Open **Affiliate Report** and sign in; no Windows machine, Docker or separate server is needed.
3. Dùng trình chọn tệp hệ thống để import Excel. Ứng dụng không yêu cầu quyền truy cập toàn bộ bộ nhớ.
4. Sign in with the same Google account as on Windows: the data is in the cloud, so uninstalling the app loses nothing. A phone that still holds v2.x local data must install v3.1.0 and move it before uninstalling, because Android deletes the local database with the app.

Android kiểm tra cùng update feed Ed25519 như Windows, xác minh filename/kích thước/SHA-256 của APK rồi chuyển tệp đã xác minh sang trình cài đặt hệ thống. Android vẫn bắt buộc người dùng xác nhận cài đặt và chỉ cho phép cài đè khi APK mới dùng đúng signing key.

## Legacy local data

Versions up to v2.9 kept the data in a SQLite file on each device and exchanged it by phone pairing or `.affsync` packages. v3.1 removed pairing, the sync packages, the shared-server mode (OIDC + PostgreSQL), user management and Reset Data / restore, and v3.2 removed the local data API altogether: the app is cloud-only.

**Install v3.1 first.** v3.1.0 is the last version that can move local data to the cloud. The local server opens the legacy database read-only (`mode=ro`) at start-up; when it still holds business data and was not frozen by a finished move, `/api/v1/meta` reports `legacy_unmigrated: true` and the sign-in page and the app show a notice: install [v3.1.0](https://github.com/huuhungn/affiliate-report/releases/tag/v3.1.0), sign in and move the data, then update again. On Android, which cannot install an older version over a newer one, the notice instead says not to uninstall the app, since that deletes the local database. The notice does not block sign-in, a device that does not need the old data can hide it, and the old file is never modified, moved or deleted.

Mục **Cập nhật phiên bản** tự check một lần khi owner mở dashboard và có nút kiểm tra lại. App đọc public feed `stable.json` + `stable.json.sig` từ `huuhungn/affiliate-report`, xác minh chữ ký Ed25519 bằng public key ghim trong app, rồi mới tải installer HTTPS đúng tên/kích thước/SHA-256. Không cần GitHub token trên máy người dùng; biến `TIKTOK_REPORT_UPDATE_FEED_URL` chỉ dùng được khi chạy source/dev, không dùng trong bản cài frozen.

Kết quả helper/installer được ghi tại `%LOCALAPPDATA%\AffiliateReport\data\updater.log` và thư mục `data\updates\v<version>` để chẩn đoán nếu update bị Windows hoặc antivirus chặn.

Artifact hiện cố ý **không code-sign**; Windows SmartScreen có thể cảnh báo và làm gián đoạn bước cài tự động cho tới khi người dùng chấp thuận. SHA-256 xác minh integrity, không thay thế publisher trust.

## Chạy source trên Windows

Yêu cầu cho máy phát triển: Python 3.11+, Node.js 22 và pnpm.

```powershell
corepack enable
.\START_REPORT.bat
```

Launcher tự tạo `.venv`, cài `requirements-api.txt`, build `web/out` khi thiếu rồi mở app. Kiểm tra nhanh không chạy server:

```powershell
.\START_REPORT.bat --check
```

## Chạy API và Next.js riêng khi phát triển

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-api.txt
.\.venv\Scripts\python.exe run_api.py
```

Terminal khác:

```powershell
Copy-Item web\.env.example web\.env.local
pnpm --dir web install --frozen-lockfile
pnpm --dir web dev
```

Mở `http://127.0.0.1:3000`; API local ở `http://127.0.0.1:8000`. The local server binds loopback only and holds no business data.

## Reports from the command line and from an AI app (MCP)

`web/cli/affiliate.mjs` answers questions from a backup file, with the same engine as the app. It only reads: it never
signs in, writes or uses the network. It runs from a source checkout and needs Node.js 22.18 or newer.

1. In the app, open the cloud settings page and download a backup (`affiliate-report-backup-*.ndjson`). The newest one in
   the Downloads folder is used; `--file` or `AFFILIATE_REPORT_BACKUP` picks another.
2. Run a report from `web/` after `pnpm install`:

```powershell
pnpm report --help
pnpm report summary --account MY.SHOP
pnpm report top --by content --start 2026-12-01 --json
```

| Report | Answers |
| --- | --- |
| `info` | What the backup holds and how fresh it is |
| `summary`, `daily` | Orders, GMV, commission, target and alerts of a period, or day by day |
| `top` | Best products, shops or videos |
| `orders` | Order lines by text or status |
| `samples` | Samples still to return, by deadline |
| `film-next` | Products worth filming again |
| `payouts` | Commission still waiting and when it should arrive |
| `race` | This month against the best month |

The same reports are MCP tools. For Claude Code:

```powershell
claude mcp add affiliate-report -- node C:\path\to\affiliate-report\web\cli\affiliate.mjs mcp
```

An AI app sends what a tool returns to its own provider: connect one only if you accept that for your order data. Sample
notes are never returned. A downloaded backup is not encrypted; delete the ones you no longer need.

## Build full installer

```powershell
.\BUILD_EXE.bat
.\packaging\build_installer.ps1 -SkipAppBuild
```

Artifact phát hành:

- `artifacts\installer\AffiliateReportSetup-v3.12.0.exe`
- `artifacts\android\AffiliateReport-v3.12.0-arm64.apk`
- `artifacts\installer\TikTokAffiliateUpdater-v1.0.0.ps1`
- `artifacts\installer\SHA256SUMS.txt`
- `artifacts\installer\stable.json`
- `artifacts\installer\stable.json.sig`

Không phát hành portable EXE. `BUILD_EXE.bat` chỉ tạo runtime staging nội bộ để Inno Setup đóng gói, đồng thời chạy privacy gate để chặn database người dùng lọt vào installer. Build installer cần Inno Setup 6 trên máy phát triển:

```powershell
winget install --id JRSoftware.InnoSetup --exact
```

## Kiểm tra

```powershell
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe -m compileall -q affiliate_report scripts tests desktop_launcher.py
.\.venv\Scripts\python.exe -m pip check
pnpm --dir web lint
pnpm --dir web test:unit
pnpm --dir web exec tsc --noEmit
pnpm --dir web build
git diff --check
```

The end-to-end suite drives the exported web app against the local server in a real browser (static routes, server meta, the install-v3.1-first notice, the service worker). Build `web/out` first and install Chromium once:

```powershell
pnpm --dir web build
pnpm --dir web exec playwright install chromium
pnpm --dir web test:e2e
```

Kịch bản này cố ý không nằm trong CI: mỗi lần chạy phải tải trình duyệt vài trăm MB, trong khi nó kiểm đúng luồng mà người dùng cũng sẽ tự chạy trên máy trước khi phát hành.

## Tài liệu

- [PRD](docs/PRD-TikTok-Affiliate-Report.md)
- [Input/output mapping](docs/DATA_MAPPING.md)
- [Phase 2 architecture](docs/PHASE-2-ARCHITECTURE.md)
- [Android local runtime](docs/android-runtime.md)

## Quy tắc dữ liệu

- File TikTok không chứa tên affiliate account sở hữu file; `Tên cửa hàng` là seller shop. Người upload phải chọn account, app không suy account từ filename.
- Không dedupe chỉ bằng `ID đơn hàng`: một order có thể có nhiều SKU.
- `Tổng số tiền nhận được cuối cùng` là KPI TikTok riêng, không phải `Hoa hồng thực tế` theo workbook.
- Một dòng không xuất hiện trong file sau không bị xem là đã xoá.
- Một dòng hỏng chỉ làm mất đúng dòng đó; phần còn lại của file vẫn được nhập và dòng bị loại được báo kèm số dòng.
- Nhập nhầm file thì dùng **Hoàn tác lần nhập này** trong Nhập dữ liệu, không cần reset toàn bộ.
- `REPORT AFF.xlsx` was the design source for the report output; the app does not need a Google Sheets link to run.

## Đổi tên từ v2.0.29

Ứng dụng trước đây tên là *TikTok Affiliate Report*, nay là **Affiliate Report** — tên cũ mang
nhãn hiệu không thuộc về dự án. Cách dùng không đổi: vẫn đọc đúng tệp Excel do TikTok Shop xuất
ra, vẫn 47 cột như cũ.

Đường dẫn đổi theo: thư mục cài `%LOCALAPPDATA%\AffiliateReport` cho máy cài mới, tệp dữ liệu
`affiliate_report.db`, và tệp cài đặt mang tiền tố `AffiliateReportSetup`.

Máy đã cài từ trước **giữ nguyên thư mục cũ** — Windows nhớ nơi đã cài và cài đè đúng chỗ đó,
nên không có gì phải di chuyển. Tệp database được đổi tên tự động lúc mở app, bản cũ vẫn nằm
nguyên bên cạnh làm dự phòng. Không tệp nào bị xoá.
