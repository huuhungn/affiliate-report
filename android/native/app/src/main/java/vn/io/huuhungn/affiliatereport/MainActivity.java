package vn.io.huuhungn.affiliatereport;

import android.content.ClipData;
import android.content.Intent;
import android.content.res.Configuration;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.os.CancellationSignal;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class MainActivity extends BridgeActivity {
    // Capacitor serves the bundled Next.js export (assets/public) at this origin; there is no local server after 3.2.
    static final String APP_ORIGIN = "https://localhost";
    private static final Pattern PAGE_PAYLOAD = Pattern.compile("((?:/[A-Za-z0-9_-]+)*/__next\\.[A-Za-z0-9_-]+)\\.([A-Za-z0-9_-]+(?:\\.[A-Za-z0-9_-]+)*)\\.txt");
    private static final String APK_MIME_TYPE = "application/vnd.android.package-archive";
    private static final String PNG_MIME_TYPE = "image/png";
    private static final String SHARED_IMAGE_SOURCE = "summary-image";
    private static final int MAX_SHARED_IMAGE_BYTES = 8 * 1024 * 1024;
    private static final long SHARED_IMAGE_RETENTION_MS = 24L * 60 * 60 * 1000;
    private static final byte[] PNG_SIGNATURE = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'};
    // The page's message channel (Google sign-in, saving a file, installing an update); see registerMessageBridge.
    private static final String MESSAGE_OBJECT = "AffiliateReportAndroidMessages";
    private static final String XLSX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private static final int MAX_SAVED_FILE_BYTES = 25 * 1024 * 1024;
    private static final byte[] ZIP_SIGNATURE = {'P', 'K', 3, 4};
    private static final int MAX_APK_REDIRECTS = 5;
    // What the Chaquopy runtime of 3.2 and older unpacked or wrote. files/data (the v2.x database) is not in this list.
    private static final String[] RETIRED_RUNTIME_FILES = {"chaquopy", "web", "android-local-token", "android-local-token.tmp"};
    private static final String STATE_SAVED_FILE = "affiliate_report_saved_file";
    private static final String STATE_SAVED_REQUEST = "affiliate_report_saved_request";
    private static final String STATE_INSTALL_FILE = "affiliate_report_install_file";
    private static final String STATE_INSTALL_VERSION = "affiliate_report_install_version";
    private static final String STATE_INSTALL_SIZE = "affiliate_report_install_size";
    private static final String STATE_INSTALL_SHA256 = "affiliate_report_install_sha256";
    private static final String STATE_OPEN_REQUEST = "affiliate_report_open_request";
    // web/src/lib/android-back.ts; a page without it, an older one or none loaded yet, answers false.
    private static final String CLOSE_LAYER_SCRIPT = "!!(window.affiliateReportBack && window.affiliateReportBack())";
    // A slow phone reading a large file is busy for seconds, not hung.
    private static final long BACK_ANSWER_MILLIS = 5000;
    private final ExecutorService fileExecutor = Executors.newSingleThreadExecutor();
    // Shared images get their own thread: queued behind an APK download, a share would open after the page gave up.
    private final ExecutorService shareExecutor = Executors.newSingleThreadExecutor();
    // The page's bytes, written to the cache and waiting for the user to pick where they go. Also the "busy" mark.
    private File pendingSavedFile;
    private String pendingSavedRequestId;
    // Only while this activity lives: after a process restart the page that asked is gone too, so nobody is left to answer.
    private JavaScriptReplyProxy pendingSavedReply;
    private final AtomicBoolean googleSignInPending = new AtomicBoolean();
    private CancellationSignal googleSignInCancel;
    // One APK download at a time, from the request until the installer opens or the request fails.
    private final AtomicBoolean apkInstallPending = new AtomicBoolean();
    private File pendingInstallFile;
    private String pendingInstallVersion;
    private long pendingInstallSize;
    private String pendingInstallSha256;
    private String pendingInstallRequestId;
    private JavaScriptReplyProxy pendingInstallReply;
    private volatile String runtimeInfo;

    private final ActivityResultLauncher<Intent> createDocument = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                Uri destination = result.getData() == null ? null : result.getData().getData();
                File saved = pendingSavedFile;
                String savedId = pendingSavedRequestId;
                JavaScriptReplyProxy savedReply = pendingSavedReply;
                pendingSavedFile = null;
                pendingSavedRequestId = null;
                pendingSavedReply = null;
                if (saved == null) return;
                if (result.getResultCode() == RESULT_OK && destination != null) {
                    shareExecutor.execute(() -> copySavedFile(saved, destination, savedId, savedReply));
                } else {
                    saved.delete();
                    replyError(savedReply, savedId, "Đã hủy chọn nơi lưu.");
                }
            }
    );

    private final ActivityResultLauncher<Intent> allowPackageInstalls = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                File apk = pendingInstallFile;
                String version = pendingInstallVersion;
                long size = pendingInstallSize;
                String sha256 = pendingInstallSha256;
                String id = pendingInstallRequestId;
                JavaScriptReplyProxy reply = pendingInstallReply;
                clearPendingInstall();
                if (apk != null && canRequestPackageInstalls()) {
                    launchPackageInstaller(apk, version, size, sha256, id, reply);
                } else if (apk != null) {
                    reportApkInstallError(id, reply, "Bạn chưa cho phép cài ứng dụng từ nguồn này.");
                }
            }
    );

    /** What the widget's samples lines, the LIVE notification and the "Hàng mẫu" shortcut send. */
    static final String ACTION_OPEN_SAMPLES = "vn.io.huuhungn.affiliatereport.OPEN_SAMPLES";
    /** The "Nhập tệp" shortcut (res/xml/shortcuts.xml). */
    static final String ACTION_OPEN_IMPORTS = "vn.io.huuhungn.affiliatereport.OPEN_IMPORTS";
    /** The page asked for, "samples" or "imports", until a signed-in page takes it; "" is none. */
    private final AtomicReference<String> openRequest = new AtomicReference<>("");

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Set either way: BridgeActivity.load() has just passed the starting intent to onNewIntent, on a recreation too, and
        // saved state means the same start again, not another tap: only one still waiting for a sign-in counts.
        openRequest.set(savedInstanceState == null
                ? requestedPage(getIntent().getAction(), getIntent().getFlags())
                : savedInstanceState.getString(STATE_OPEN_REQUEST, ""));
        WebView webView = getBridge().getWebView();
        // Capacitor answers a path without a file extension with the root index.html (an SPA's fallback). The export has one
        // index.html per route instead, so pages are served here and everything else is left to Capacitor.
        getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                WebResourceResponse own = interceptRequest(request);
                return own != null ? own : super.shouldInterceptRequest(view, request);
            }
        });
        webView.addJavascriptInterface(new AndroidAppBridge(), "AffiliateReportAndroid");
        registerMessageBridge();
        if (savedInstanceState != null) {
            String savedPath = savedInstanceState.getString(STATE_SAVED_FILE);
            if (savedPath != null && isInsideDirectory(sharedImageDirectory(), new File(savedPath))) {
                pendingSavedFile = new File(savedPath);
                pendingSavedRequestId = savedInstanceState.getString(STATE_SAVED_REQUEST);
            }
            String installPath = savedInstanceState.getString(STATE_INSTALL_FILE);
            if (installPath != null && isInsideDirectory(updateDirectory(), new File(installPath))) {
                pendingInstallFile = new File(installPath);
            }
            pendingInstallVersion = savedInstanceState.getString(STATE_INSTALL_VERSION);
            pendingInstallSize = savedInstanceState.getLong(STATE_INSTALL_SIZE, 0);
            pendingInstallSha256 = savedInstanceState.getString(STATE_INSTALL_SHA256);
        }
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                onBack();
            }
        });
        fileExecutor.execute(() -> removeRetiredRuntimeFiles(getFilesDir()));
        // Expired shares go at start, not only at the next share. Same executor as the shares, and only
        // folders older than a day, so a share being written is never touched.
        shareExecutor.execute(() -> pruneSharedImages(sharedImageDirectory(), System.currentTimeMillis()));
    }

    // The widget's text sizes, words and colours follow the phone's settings only when it is drawn: a new font size
    // recreates the activity and so resumes it, a new theme or language calls onConfigurationChanged.
    @Override
    public void onResume() {
        super.onResume();
        HomeWidgetProvider.redraw(getApplicationContext());
    }

    @Override
    public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        HomeWidgetProvider.redraw(getApplicationContext());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String page = requestedPage(intent.getAction(), intent.getFlags());
        if (page.isEmpty()) return;
        openRequest.set(page);
        // A page that is already open asks again; one that is still loading asks when it is ready.
        getBridge().getWebView().evaluateJavascript("window.dispatchEvent(new Event('affiliate-report-open-request'))", null);
    }

    private final BackGate backGate = new BackGate();

    /** Back closes the page's topmost layer first; only when the page had none does it leave the page or the app. */
    private void onBack() {
        WebView page = getBridge().getWebView();
        ValueCallback<String> answer = backGate.ask(() -> {
            if (page.canGoBack()) page.goBack();
            else moveTaskToBack(true);
        }, () -> moveTaskToBack(true));
        if (answer == null) return;
        page.postDelayed(() -> answer.onReceiveValue(null), BACK_ANSWER_MILLIS);
        page.evaluateJavascript(CLOSE_LAYER_SCRIPT, answer);
    }

    /** One Back at a time is put to the page: more of them while it is busy would each act once it wakes up. */
    static final class BackGate {
        private boolean waiting;

        /**
         * Null while an earlier Back still waits. Otherwise the first answer decides; a null answer is the timeout: a page
         * that hangs cannot go back either, so the app is left rather than Back being swallowed.
         */
        ValueCallback<String> ask(Runnable goBack, Runnable leave) {
            if (waiting) return null;
            waiting = true;
            boolean[] answered = {false};
            return value -> {
                if (answered[0]) return;
                answered[0] = true;
                waiting = false;
                if (value == null) leave.run();
                else if (!"true".equals(value)) goBack.run();
            };
        }
    }

    /**
     * The activity is exported, so any app can send it anything: only these two actions count, and nothing else of the
     * intent is read. Reopening from recents repeats the intent the task started with.
     */
    static String requestedPage(String action, int flags) {
        if ((flags & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return "";
        if (ACTION_OPEN_SAMPLES.equals(action)) return "samples";
        return ACTION_OPEN_IMPORTS.equals(action) ? "imports" : "";
    }

    private final class AndroidAppBridge {
        /**
         * The page's runtime facts (web/src/lib/android-native.ts AndroidRuntime). Every frame can call this, so it carries
         * nothing private: the version, whether v2.x data still waits to move, and the CI build's synthetic feed.
         */
        @JavascriptInterface
        public String runtimeInfo() {
            String info = runtimeInfo;
            if (info == null) {
                info = buildRuntimeInfo(
                        ApkUpdate.appVersion(BuildConfig.VERSION_NAME),
                        LegacyData.isUnmigrated(LegacyData.databaseFile(getFilesDir())),
                        BuildConfig.CI_UPDATE_HOST,
                        BuildConfig.CI_UPDATE_PUBLIC_KEY
                );
                runtimeInfo = info;
            }
            return info;
        }

        // The dashboard draws its summary image in the page, so it arrives as bytes.
        @JavascriptInterface
        public void shareImage(String pngBase64, String filename) {
            runOnUiThread(() -> handleShareImage(pngBase64, filename));
        }

        // The home screen widget shows what the page computed (web/src/lib/home-widget.ts); "" clears it.
        @JavascriptInterface
        public void updateWidget(String payload) {
            HomeWidgetProvider.save(getApplicationContext(), payload);
        }

        // The running LIVE's countdown notification (web/src/lib/sample-live.ts); "" ends it.
        @JavascriptInterface
        public void updateLiveTimer(String payload) {
            LiveTimer.apply(getApplicationContext(), payload);
        }

        @JavascriptInterface
        public String takeOpenRequest() {
            return openRequest.getAndSet("");
        }
    }

    static String buildRuntimeInfo(String version, boolean legacyUnmigrated, String ciUpdateHost, String ciUpdatePublicKey) {
        try {
            org.json.JSONObject info = new org.json.JSONObject().put("version", version).put("legacyUnmigrated", legacyUnmigrated);
            if (!ciUpdateHost.isEmpty() && !ciUpdatePublicKey.isEmpty()) {
                info.put("update", new org.json.JSONObject()
                        .put("feedUrl", "https://" + ciUpdateHost + "/stable.json")
                        .put("keyId", "ci-synthetic")
                        .put("publicKey", ciUpdatePublicKey)
                        .put("apkHost", ciUpdateHost));
            }
            return info.toString();
        } catch (org.json.JSONException impossible) {
            return "{}";
        }
    }

    /**
     * The asset of a page of the Next.js export (trailingSlash: true writes every route as route/index.html), or null for
     * a path with a file extension, which Capacitor serves. A missing page gets the export's 404.html.
     */
    static String pageAsset(String path) {
        String value = path == null || path.isEmpty() ? "/" : path;
        if (!value.startsWith("/") || value.substring(value.lastIndexOf('/') + 1).contains(".")) return null;
        for (String segment : value.split("/")) {
            if (segment.equals("..") || segment.equals(".") || segment.contains("\\")) return null;
        }
        return "public" + (value.endsWith("/") ? value : value + "/") + "index.html";
    }

    /**
     * The asset of a page's data for navigation inside the app, or null for any other path. Next.js asks for
     * /orders/__next.orders.__PAGE__.txt but an export built on Windows, as the released one is, writes
     * /orders/__next.orders/__PAGE__.txt. Unanswered, the page it opens can stay blank, menu included.
     * affiliate_report/static_export.py does the same for the Windows app.
     */
    static String payloadAsset(String path) {
        Matcher flat = PAGE_PAYLOAD.matcher(path == null ? "" : path);
        return flat.matches() ? "public" + flat.group(1) + "/" + flat.group(2).replace('.', '/') + ".txt" : null;
    }

    private WebResourceResponse interceptRequest(WebResourceRequest request) {
        Uri url = request.getUrl();
        if (!BuildConfig.CI_UPDATE_HOST.isEmpty() && BuildConfig.CI_UPDATE_HOST.equals(url.getHost())) {
            return ciFeedResponse(url);
        }
        if (!"https".equals(url.getScheme()) || !"localhost".equals(url.getHost()) || url.getPort() != -1) return null;
        if (!"GET".equals(request.getMethod())) return null;
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-cache");
        String payload = payloadAsset(url.getPath());
        if (payload != null) {
            try {
                return new WebResourceResponse("text/plain", "utf-8", 200, "OK", headers, getAssets().open(payload));
            } catch (IOException writtenFlat) {
                return null; // Capacitor serves the name as it was asked for, or answers 404.
            }
        }
        String asset = pageAsset(url.getPath());
        if (asset == null) return null;
        try {
            return new WebResourceResponse("text/html", "utf-8", 200, "OK", headers, getAssets().open(asset));
        } catch (IOException missing) {
            try {
                return new WebResourceResponse("text/html", "utf-8", 404, "Not Found", headers, getAssets().open("public/404.html"));
            } catch (IOException noNotFoundPage) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers, new java.io.ByteArrayInputStream(new byte[0]));
            }
        }
    }

    /** The CI build only: the synthetic signed feed lives on the CI runner (adb reverse), behind an https name. */
    private WebResourceResponse ciFeedResponse(Uri url) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Access-Control-Allow-Origin", APP_ORIGIN);
        try {
            HttpURLConnection connection = (HttpURLConnection) new URL(ciRunnerUrl(url.toString())).openConnection();
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(30_000);
            int status = connection.getResponseCode();
            InputStream body = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            return new WebResourceResponse("application/json", "utf-8", status, status >= 400 ? "Error" : "OK", headers,
                    body == null ? new java.io.ByteArrayInputStream(new byte[0]) : body);
        } catch (IOException error) {
            return new WebResourceResponse("text/plain", "utf-8", 502, "Bad Gateway", headers, new java.io.ByteArrayInputStream(new byte[0]));
        }
    }

    private static String ciRunnerUrl(String url) {
        return BuildConfig.CI_UPDATE_RUNNER + URI.create(url).getRawPath();
    }

    /** Deletes what the Chaquopy runtime left in files/. Only the names above; files/data and its database stay as they are. */
    static void removeRetiredRuntimeFiles(File filesDir) {
        for (String name : RETIRED_RUNTIME_FILES) {
            File retired = new File(filesDir, name);
            if (isInsideDirectory(filesDir, retired)) deleteTree(retired);
        }
    }

    private static void deleteTree(File file) {
        // listFiles of a symbolic link to a directory would walk outside files/: a link is removed, never followed.
        if (file.isDirectory() && !java.nio.file.Files.isSymbolicLink(file.toPath())) {
            File[] children = file.listFiles();
            if (children != null) for (File child : children) deleteTree(child);
        }
        if (file.exists() && !file.delete()) Log.w("AffiliateReport", "Could not delete the retired runtime file " + file.getName());
    }

    // The requests that matter (Google sign-in, saving a file, installing an update) do not use addJavascriptInterface, which
    // reaches every frame of the WebView. This listener is injected only into frames of the app's origin and tells which
    // frame and origin each message came from.
    private void registerMessageBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        WebViewCompat.addWebMessageListener(
                getBridge().getWebView(),
                MESSAGE_OBJECT,
                Collections.singleton(APP_ORIGIN),
                (view, message, sourceOrigin, isMainFrame, replyProxy) ->
                        onBridgeMessage(message.getData(), sourceOrigin.toString(), isMainFrame, replyProxy)
        );
    }

    static boolean isTrustedBridgeCaller(String origin, boolean isMainFrame) {
        return isMainFrame && isTrustedAppUrl(origin);
    }

    // An id the page makes up and the app echoes: it ties each reply to its request.
    static boolean isRequestId(String id) {
        return id != null && id.matches("[A-Za-z0-9-]{1,64}");
    }

    private void onBridgeMessage(String data, String origin, boolean isMainFrame, JavaScriptReplyProxy reply) {
        // An untrusted caller gets no answer at all. The size cap keeps a huge string from being parsed.
        if (data == null || !isTrustedBridgeCaller(origin, isMainFrame)
                || data.length() > ((MAX_SAVED_FILE_BYTES + 2) / 3) * 4 + 4096) return;
        String id = null;
        try {
            org.json.JSONObject request = new org.json.JSONObject(data);
            id = request.getString("id");
            if (!isRequestId(id)) return;
            String type = request.getString("type");
            if ("google-sign-in".equals(type)) {
                handleGoogleSignIn(id, reply);
            } else if ("save-file".equals(type)) {
                handleSaveFile(id, request.getString("base64"), request.getString("filename"), request.getString("mimeType"), reply);
            } else if ("install-apk".equals(type)) {
                handleInstallApk(id, request.getString("url"), request.getString("name"), request.getString("version"),
                        request.getLong("size"), request.getString("sha256"), reply);
            } else {
                replyError(reply, id, "failed");
            }
        } catch (org.json.JSONException | RuntimeException error) {
            if (isRequestId(id)) replyError(reply, id, "failed");
        }
    }

    private static void replyError(JavaScriptReplyProxy reply, String id, String message) {
        sendReply(reply, id, "error", message);
    }

    private static void sendReply(JavaScriptReplyProxy reply, String id, String key, Object value) {
        if (reply == null || id == null) return;
        try {
            reply.postMessage(new org.json.JSONObject().put("id", id).put(key, value).toString());
        } catch (org.json.JSONException impossible) {
            // a string and a number always serialize
        }
    }

    // Google's web popup does not work in a WebView: the page gets a Google ID token from Android's account sheet.
    // Each request carries a fresh nonce that Google puts into the token, and only one request runs at a time.
    private void handleGoogleSignIn(String id, JavaScriptReplyProxy reply) {
        if (!googleSignInPending.compareAndSet(false, true)) {
            replyError(reply, id, "busy");
            return;
        }
        String nonce = newNonce();
        googleSignInCancel = new CancellationSignal();
        try {
            GetCredentialRequest request = new GetCredentialRequest.Builder()
                    .addCredentialOption(new GetSignInWithGoogleOption.Builder(getString(R.string.default_web_client_id)).setNonce(nonce).build())
                    .build();
            CredentialManager.create(this).getCredentialAsync(
                    this,
                    request,
                    googleSignInCancel,
                    ContextCompat.getMainExecutor(this),
                    new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                        @Override
                        public void onResult(GetCredentialResponse response) {
                            googleSignInPending.set(false);
                            try {
                                if (!(response.getCredential() instanceof CustomCredential)) throw new IllegalStateException("Unexpected credential");
                                CustomCredential credential = (CustomCredential) response.getCredential();
                                if (!GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                                    throw new IllegalStateException("Unexpected credential type");
                                }
                                String idToken = GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken();
                                if (!tokenCarriesNonce(idToken, nonce)) throw new IllegalStateException("The ID token does not carry this request's nonce");
                                sendReply(reply, id, "idToken", idToken);
                            } catch (Exception error) {
                                Log.e("AffiliateReport", "Google sign-in returned no usable ID token", error);
                                replyError(reply, id, "failed");
                            }
                        }

                        @Override
                        public void onError(GetCredentialException error) {
                            googleSignInPending.set(false);
                            Log.e("AffiliateReport", "Google sign-in failed: " + error.getType());
                            replyError(reply, id, googleSignInError(error));
                        }
                    }
            );
        } catch (RuntimeException error) {
            googleSignInPending.set(false);
            Log.e("AffiliateReport", "Google sign-in could not start", error);
            replyError(reply, id, "failed");
        }
    }

    static String googleSignInError(Exception error) {
        if (error instanceof GetCredentialCancellationException) return "cancelled";
        if (error instanceof NoCredentialException) return "no-account";
        return "failed";
    }

    static String newNonce() {
        byte[] bytes = new byte[16];
        new SecureRandom().nextBytes(bytes);
        return hexDigest(bytes);
    }

    // The ID token's claims are read, not trusted: Firebase verifies the signature when the page signs in with it.
    // This only checks that Google minted the token for this request, so a token from an earlier request is refused.
    private static boolean tokenCarriesNonce(String idToken, String nonce) {
        if (idToken == null) return false;
        String[] parts = idToken.split("\\.");
        if (parts.length != 3) return false;
        try {
            byte[] payload = Base64.decode(parts[1], Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
            return payloadHasNonce(new String(payload, java.nio.charset.StandardCharsets.UTF_8), nonce);
        } catch (IllegalArgumentException error) {
            return false;
        }
    }

    static boolean payloadHasNonce(String payloadJson, String nonce) {
        if (nonce == null || nonce.isEmpty()) return false;
        try {
            return nonce.equals(new org.json.JSONObject(payloadJson).optString("nonce", null));
        } catch (org.json.JSONException error) {
            return false;
        }
    }

    // Cloud-mode exports (xlsx) are built in the page: bytes in, the system "save as" picker out.
    private void handleSaveFile(String id, String base64, String filename, String mimeType, JavaScriptReplyProxy reply) {
        if (pendingSavedFile != null) {
            replyError(reply, id, "Một tệp khác đang chờ chọn nơi lưu.");
            Toast.makeText(this, "Một tệp khác đang chờ chọn nơi lưu.", Toast.LENGTH_LONG).show();
            return;
        }
        // Checked before decoding: an oversized string would otherwise allocate its bytes first.
        if (!XLSX_MIME_TYPE.equals(mimeType) || !isEncodedWithinSavedFileLimit(base64)) {
            reportSaveFileError(reply, id, "Tệp Excel không hợp lệ hoặc quá lớn.");
            return;
        }
        String name = safeSavedFilename(filename);
        File saved = new File(new File(sharedImageDirectory(), UUID.randomUUID().toString()), name);
        pendingSavedFile = saved;
        pendingSavedRequestId = id;
        pendingSavedReply = reply;
        shareExecutor.execute(() -> {
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                if (!isSavableXlsx(bytes)) throw new IllegalArgumentException("Not an xlsx within the size limit");
                pruneSharedImages(sharedImageDirectory(), System.currentTimeMillis());
                if (!saved.getParentFile().mkdirs()) throw new IllegalStateException("Cannot create the save directory");
                try (OutputStream output = new FileOutputStream(saved)) {
                    output.write(bytes);
                }
                runOnUiThread(() -> {
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE)
                            .setType(XLSX_MIME_TYPE)
                            .putExtra(Intent.EXTRA_TITLE, name);
                    try {
                        createDocument.launch(intent);
                    } catch (RuntimeException error) {
                        clearPendingSave(saved);
                        reportSaveFileError(reply, id, "Không mở được bảng chọn nơi lưu của Android. Hãy thử lại.");
                    }
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    clearPendingSave(saved);
                    reportSaveFileError(reply, id, "Không thể chuẩn bị tệp để lưu. Hãy thử lại.");
                });
            }
        });
    }

    private void clearPendingSave(File saved) {
        pendingSavedFile = null;
        pendingSavedRequestId = null;
        pendingSavedReply = null;
        saved.delete();
    }

    private void copySavedFile(File file, Uri destination, String id, JavaScriptReplyProxy reply) {
        try (InputStream input = new FileInputStream(file);
             OutputStream output = getContentResolver().openOutputStream(destination, "w")) {
            if (output == null) throw new IllegalStateException("Không thể mở tệp đích");
            long copied = copyStream(input, output);
            runOnUiThread(() -> {
                sendReply(reply, id, "saved", copied);
                Toast.makeText(this, "Đã lưu tệp.", Toast.LENGTH_SHORT).show();
            });
        } catch (Exception error) {
            runOnUiThread(() -> reportSaveFileError(reply, id, "Không thể lưu tệp. Hãy chọn lại nơi lưu."));
        } finally {
            file.delete();
        }
    }

    private void reportSaveFileError(JavaScriptReplyProxy reply, String id, String message) {
        replyError(reply, id, message);
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }

    static boolean isInsideDirectory(File directory, File file) {
        try {
            return file.getCanonicalPath().startsWith(directory.getCanonicalPath() + File.separator);
        } catch (java.io.IOException error) {
            return false;
        }
    }

    static boolean isEncodedWithinSavedFileLimit(String base64) {
        return base64 != null && base64.length() <= ((MAX_SAVED_FILE_BYTES + 2) / 3) * 4;
    }

    // An xlsx is a zip: anything else, or an empty or oversized body, is not what the page builds.
    static boolean isSavableXlsx(byte[] value) {
        if (value == null || value.length < ZIP_SIGNATURE.length || value.length > MAX_SAVED_FILE_BYTES) return false;
        for (int index = 0; index < ZIP_SIGNATURE.length; index++) {
            if (value[index] != ZIP_SIGNATURE[index]) return false;
        }
        return true;
    }

    static String safeSavedFilename(String filename) {
        String candidate = filename == null ? "" : new File(filename).getName().trim();
        return candidate.matches("[A-Za-z0-9._-]{1,96}\\.xlsx") ? candidate : "affiliate-report.xlsx";
    }


    private void handleShareImage(String pngBase64, String filename) {
        if (!isTrustedAppUrl(getBridge().getWebView().getUrl())) {
            reportShareImageError("Chỉ có thể chia sẻ ảnh từ ứng dụng cục bộ.");
            return;
        }
        String name = safeImageFilename(filename);
        shareExecutor.execute(() -> {
            try {
                // Checked before decoding: an oversized string would otherwise allocate its bytes first.
                if (!isEncodedWithinImageLimit(pngBase64)) throw new IllegalArgumentException("Encoded image over the size limit");
                byte[] png = Base64.decode(pngBase64, Base64.DEFAULT);
                if (!isSharablePng(png)) throw new IllegalArgumentException("Not a PNG within the size limit");
                File directory = sharedImageDirectory();
                pruneSharedImages(directory, System.currentTimeMillis());
                File image = newSharedImage(directory, name);
                try (OutputStream output = new FileOutputStream(image)) {
                    output.write(png);
                }
                Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", image);
                runOnUiThread(() -> {
                    Intent send = new Intent(Intent.ACTION_SEND)
                            .setType(PNG_MIME_TYPE)
                            .putExtra(Intent.EXTRA_STREAM, uri)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    // The chooser's preview reads the image through ClipData, which carries the same grant.
                    send.setClipData(ClipData.newRawUri(name, uri));
                    try {
                        startActivity(Intent.createChooser(send, "Chia sẻ ảnh tóm tắt"));
                    } catch (RuntimeException error) {
                        reportShareImageError("Không mở được bảng chia sẻ của Android. Hãy thử lại.");
                        return;
                    }
                    // The page says the sheet is open only now, not when it handed the image over.
                    dispatchDownloadEvent("affiliate-report-download-ready", SHARED_IMAGE_SOURCE, 0, null);
                });
            } catch (Exception error) {
                runOnUiThread(() -> reportShareImageError("Không thể chuẩn bị ảnh để chia sẻ. Hãy thử lại."));
            }
        });
    }

    // The FileProvider's shared_images path (res/xml/file_paths.xml).
    private File sharedImageDirectory() {
        return new File(getCacheDir(), "shared");
    }

    private void reportShareImageError(String message) {
        dispatchDownloadEvent("affiliate-report-download-error", SHARED_IMAGE_SOURCE, 0, message);
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }

    static boolean isEncodedWithinImageLimit(String base64) {
        return base64 != null && base64.length() <= ((MAX_SHARED_IMAGE_BYTES + 2) / 3) * 4;
    }

    static boolean isSharablePng(byte[] value) {
        if (value == null || value.length < PNG_SIGNATURE.length || value.length > MAX_SHARED_IMAGE_BYTES) return false;
        for (int index = 0; index < PNG_SIGNATURE.length; index++) {
            if (value[index] != PNG_SIGNATURE[index]) return false;
        }
        return true;
    }

    // A recipient may read a shared URI much later (an unsent draft), so every share gets its
    // own folder: a newer image never replaces or removes one already handed out.
    static File newSharedImage(File directory, String name) {
        File share = new File(directory, UUID.randomUUID().toString());
        if (!share.mkdirs()) throw new IllegalStateException("Cannot create the share directory");
        return new File(share, name);
    }

    static void pruneSharedImages(File directory, long now) {
        File[] shares = directory.listFiles();
        if (shares == null) return;
        for (File share : shares) {
            if (now - share.lastModified() < SHARED_IMAGE_RETENTION_MS) continue;
            File[] files = share.listFiles();
            if (files != null) for (File file : files) file.delete();
            share.delete();
        }
    }

    static String safeImageFilename(String filename) {
        String candidate = filename == null ? "" : new File(filename).getName().trim();
        return candidate.matches("[A-Za-z0-9._-]{1,96}\\.png") ? candidate : "tom-tat-affiliate.png";
    }

    @Override
    public void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putString(STATE_OPEN_REQUEST, openRequest.get());
        if (pendingSavedFile != null) {
            outState.putString(STATE_SAVED_FILE, pendingSavedFile.getAbsolutePath());
            outState.putString(STATE_SAVED_REQUEST, pendingSavedRequestId);
        }
        if (pendingInstallFile != null) outState.putString(STATE_INSTALL_FILE, pendingInstallFile.getAbsolutePath());
        if (pendingInstallVersion != null) outState.putString(STATE_INSTALL_VERSION, pendingInstallVersion);
        if (pendingInstallSize > 0) outState.putLong(STATE_INSTALL_SIZE, pendingInstallSize);
        if (pendingInstallSha256 != null) outState.putString(STATE_INSTALL_SHA256, pendingInstallSha256);
    }

    @Override
    public void onDestroy() {
        if (googleSignInCancel != null) googleSignInCancel.cancel();
        fileExecutor.shutdownNow();
        shareExecutor.shutdownNow();
        super.onDestroy();
    }

    static boolean isTrustedAppUrl(String value) {
        if (value == null) return false;
        try {
            URI uri = URI.create(value);
            return "https".equals(uri.getScheme())
                    && "localhost".equals(uri.getHost())
                    && uri.getPort() == -1
                    && uri.getRawUserInfo() == null;
        } catch (IllegalArgumentException ignored) {
            return false;
        }
    }

    /**
     * The page verified the signed feed and asks for its APK. The app does not take the page's word for it: the name,
     * version (newer than this app), host and size are checked here, and the download must have the feed's exact size and
     * SHA-256 before Android's installer, which in turn only accepts an APK signed with this app's key.
     */
    private void handleInstallApk(String id, String url, String name, String version, long size, String sha256, JavaScriptReplyProxy reply) {
        String expectedSha256 = sha256.toUpperCase(Locale.ROOT);
        String installed = ApkUpdate.appVersion(BuildConfig.VERSION_NAME);
        if (!ApkUpdate.isNewer(version, installed)
                || !ApkUpdate.apkName(version).equals(name)
                || !ApkUpdate.isApkSize(size)
                || !ApkUpdate.isSha256(expectedSha256)
                || !ApkUpdate.isAllowedApkUrl(url, version, BuildConfig.CI_UPDATE_HOST)) {
            reportApkInstallError(id, reply, "Bản cập nhật không hợp lệ cho ứng dụng này.");
            return;
        }
        if (!apkInstallPending.compareAndSet(false, true)) {
            replyError(reply, id, "Một bản cập nhật khác đang được tải.");
            return;
        }
        fileExecutor.execute(() -> downloadApkAndLaunch(url, version, size, expectedSha256, id, reply));
    }

    private File updateDirectory() {
        return new File(getCacheDir(), "updates");
    }

    private void downloadApkAndLaunch(String source, String version, long expectedSize, String expectedSha256, String id, JavaScriptReplyProxy reply) {
        File updateDir = updateDirectory();
        File partial = new File(updateDir, "AffiliateReport-update.apk.part");
        File apk = new File(updateDir, "AffiliateReport-update.apk");
        HttpURLConnection connection = null;
        try {
            if (!updateDir.isDirectory() && !updateDir.mkdirs()) {
                throw new IllegalStateException("Không thể tạo thư mục cập nhật");
            }
            long deadline = SystemClock.elapsedRealtime() + ApkUpdate.DOWNLOAD_DEADLINE_MS;
            connection = openApkConnection(source);
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long copied;
            try (InputStream input = connection.getInputStream();
                 OutputStream output = new FileOutputStream(partial, false)) {
                copied = ApkUpdate.copyApk(input, output, digest, expectedSize, SystemClock::elapsedRealtime, deadline);
            }
            String actualSha256 = hexDigest(digest.digest());
            if (!ApkUpdate.matchesApkMetadata(copied, actualSha256, expectedSize, expectedSha256)) {
                throw new IllegalStateException("APK không khớp thông tin xác minh");
            }
            PackageInfo archive = getPackageManager().getPackageArchiveInfo(partial.getPath(), 0);
            if (!ApkUpdate.isThisAppsPackage(archive == null ? null : archive.packageName, getPackageName())) {
                throw new IllegalStateException("APK không phải bản cập nhật của ứng dụng này");
            }
            if (apk.exists() && !apk.delete()) throw new IllegalStateException("Không thể thay tệp cập nhật cũ");
            if (!partial.renameTo(apk)) throw new IllegalStateException("Không thể hoàn tất tệp cập nhật");
            runOnUiThread(() -> requestPackageInstall(apk, version, copied, actualSha256, id, reply));
        } catch (Exception error) {
            Log.e("AffiliateReport", "The APK update was refused", error);
            if (partial.exists()) partial.delete();
            runOnUiThread(() -> reportApkInstallError(id, reply, "Không thể xác minh APK. Hãy thử lại hoặc tải từ trang phát hành."));
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /** Follows GitHub's redirect to its asset storage by hand, so every hop is checked to stay on https. */
    private HttpURLConnection openApkConnection(String source) throws IOException {
        String next = source;
        if (!BuildConfig.CI_UPDATE_HOST.isEmpty() && BuildConfig.CI_UPDATE_HOST.equals(URI.create(source).getHost())) {
            next = ciRunnerUrl(source);
        }
        for (int hop = 0; hop <= MAX_APK_REDIRECTS; hop++) {
            URL url = new URL(next);
            // The CI build's runner is plain http on the emulator's loopback (adb reverse), and only as the first hop.
            boolean ciRunner = hop == 0 && !BuildConfig.CI_UPDATE_RUNNER.isEmpty() && next.startsWith(BuildConfig.CI_UPDATE_RUNNER + "/");
            if (!"https".equals(url.getProtocol()) && !ciRunner) throw new IOException("APK redirect left https");
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(60_000);
            connection.setInstanceFollowRedirects(false);
            int status = connection.getResponseCode();
            if (status >= 200 && status < 300) return connection;
            String location = connection.getHeaderField("Location");
            connection.disconnect();
            if (status < 300 || status >= 400 || location == null) throw new IOException("HTTP " + status);
            next = new URL(url, location).toString();
        }
        throw new IOException("Too many APK redirects");
    }

    private void requestPackageInstall(File apk, String version, long size, String sha256, String id, JavaScriptReplyProxy reply) {
        if (!canRequestPackageInstalls()) {
            pendingInstallFile = apk;
            pendingInstallVersion = version;
            pendingInstallSize = size;
            pendingInstallSha256 = sha256;
            pendingInstallRequestId = id;
            pendingInstallReply = reply;
            try {
                allowPackageInstalls.launch(new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())
                ));
            } catch (RuntimeException error) {
                clearPendingInstall();
                reportApkInstallError(id, reply, "Không thể mở phần cấp quyền cài đặt.");
            }
            return;
        }
        launchPackageInstaller(apk, version, size, sha256, id, reply);
    }

    private boolean canRequestPackageInstalls() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getPackageManager().canRequestPackageInstalls();
    }

    private void launchPackageInstaller(File apk, String version, long size, String sha256, String id, JavaScriptReplyProxy reply) {
        apkInstallPending.set(false);
        try {
            Uri contentUri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apk);
            Intent install = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(contentUri, APK_MIME_TYPE)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(install);
            if (reply != null && id != null) {
                try {
                    reply.postMessage(new org.json.JSONObject()
                            .put("id", id)
                            .put("installer", true)
                            .put("version", version)
                            .put("size", size)
                            .put("sha256", sha256)
                            .toString());
                } catch (org.json.JSONException impossible) {
                    // strings and numbers always serialize
                }
            }
        } catch (RuntimeException error) {
            reportApkInstallError(id, reply, "Không thể mở trình cài đặt Android.");
        }
    }

    private void clearPendingInstall() {
        pendingInstallFile = null;
        pendingInstallVersion = null;
        pendingInstallSize = 0;
        pendingInstallSha256 = null;
        pendingInstallRequestId = null;
        pendingInstallReply = null;
    }

    private void reportApkInstallError(String id, JavaScriptReplyProxy reply, String message) {
        apkInstallPending.set(false);
        replyError(reply, id, message);
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }

    private void dispatchDownloadEvent(String eventName, String source, long size, String message) {
        org.json.JSONObject detail = new org.json.JSONObject();
        try {
            detail.put("source", source);
            if (size > 0) detail.put("size", size);
            if (message != null) detail.put("message", message);
        } catch (org.json.JSONException impossible) {
            return;
        }
        getBridge().getWebView().evaluateJavascript(
                "window.dispatchEvent(new CustomEvent(" + org.json.JSONObject.quote(eventName)
                        + ", {detail:" + detail + "}))",
                null
        );
    }

    private static long copyStream(InputStream input, OutputStream output) throws IOException {
        byte[] buffer = new byte[32 * 1024];
        long total = 0;
        int count;
        while ((count = input.read(buffer)) != -1) {
            output.write(buffer, 0, count);
            total += count;
        }
        return total;
    }

    private static String hexDigest(byte[] value) {
        StringBuilder result = new StringBuilder(value.length * 2);
        for (byte item : value) result.append(String.format(Locale.ROOT, "%02X", item & 0xff));
        return result.toString();
    }
}
