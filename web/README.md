# Affiliate Report PWA

Next.js/PWA Operations Cockpit cho FastAPI. Đây là UI production dùng chung cho browser, bộ cài Windows hiện tại và các wrapper Tauri/Capacitor khi có nhu cầu native thật.

## Chạy local

Từ thư mục gốc, chạy API:

```powershell
python -m pip install -r requirements-api.txt
python run_api.py
```

Từ `web/`:

```powershell
Copy-Item .env.example .env.local
pnpm install
pnpm dev
```

Mở `http://127.0.0.1:3000`.

## PWA

- Manifest: `src/app/manifest.ts`
- Service worker: `public/sw.js`
- App shell có thể mở offline; dữ liệu báo cáo vẫn cần kết nối mạng tới Firestore.
- Cloud-only: the app signs in with Firebase Auth and reads and writes Firestore directly. The local server is loopback only, serves the export, meta and the updater, holds no business data and keeps no token in `localStorage`.
- When meta reports `legacy_unmigrated`, the sign-in page and the app shell show a notice asking to install v3.1.0 to move v2.x local data first (`src/components/legacy-data-notice.tsx`).
