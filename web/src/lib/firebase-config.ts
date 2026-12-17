// Public web config of the Firebase project `affiliate-report-app`. These are identifiers, not secrets: access is
// decided by Security Rules and the email allowlist (docs/FIREBASE-OWNER-SETUP.md). The emulator is a build-time
// choice: without NEXT_PUBLIC_FIREBASE_EMULATOR=1 the emulator branch below is dead code and its hosts are not in the bundle.
const EMULATOR = process.env.NEXT_PUBLIC_FIREBASE_EMULATOR === "1";

export const FIREBASE_EMULATOR: boolean = EMULATOR;

export const firebaseConfig = EMULATOR
  ? { apiKey: "demo-key", authDomain: "demo-affiliate-report.firebaseapp.com", projectId: "demo-affiliate-report", appId: "demo-app" }
  : {
      apiKey: "AIzaSyAn9qdjPwj9kiRQZqmGqpgokM3if4tlztM",
      authDomain: "affiliate-report-app.firebaseapp.com",
      projectId: "affiliate-report-app",
      storageBucket: "affiliate-report-app.firebasestorage.app",
      messagingSenderId: "115269316053",
      appId: "1:115269316053:web:08a671b4f470f3886c215c",
    };

/** Where the local emulators listen (firebase.json); null in every release build. */
export const emulatorHosts = EMULATOR ? { auth: "http://127.0.0.1:9099", firestoreHost: "127.0.0.1", firestorePort: 8088 } : null;
