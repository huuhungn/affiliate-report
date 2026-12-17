package vn.io.huuhungn.affiliatereport;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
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
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public final class MainActivity extends BridgeActivity {
    private static final int API_PORT = 8765;
    private static final String APP_URL = "http://127.0.0.1:8765/";
    private static final String LOCAL_TOKEN_COOKIE = "android_local_token";
    private static final String APK_MIME_TYPE = "application/vnd.android.package-archive";
    private static final String PNG_MIME_TYPE = "image/png";
    private static final String SHARED_IMAGE_SOURCE = "summary-image";
    private static final int MAX_SHARED_IMAGE_BYTES = 8 * 1024 * 1024;
    private static final long SHARED_IMAGE_RETENTION_MS = 24L * 60 * 60 * 1000;
    private static final byte[] PNG_SIGNATURE = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'};
    // The page's message channel for the cloud mode (Google sign-in, saving a file); see registerMessageBridge.
    private static final String MESSAGE_OBJECT = "AffiliateReportAndroidMessages";
    private static final String APP_ORIGIN = "http://127.0.0.1:8765";
    private static final String XLSX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private static final int MAX_SAVED_FILE_BYTES = 25 * 1024 * 1024;
    private static final byte[] ZIP_SIGNATURE = {'P', 'K', 3, 4};
    private static final String STATE_SAVED_FILE = "affiliate_report_saved_file";
    private static final String STATE_SAVED_REQUEST = "affiliate_report_saved_request";
    private static final String STATE_DOWNLOAD_URL = "affiliate_report_download_url";
    private static final String STATE_INSTALL_FILE = "affiliate_report_install_file";
    private static final String STATE_INSTALL_VERSION = "affiliate_report_install_version";
    private static final String STATE_INSTALL_SIZE = "affiliate_report_install_size";
    private static final String STATE_INSTALL_SHA256 = "affiliate_report_install_sha256";
    private final ExecutorService fileExecutor = Executors.newSingleThreadExecutor();
    // Shared images get their own thread: queued behind an APK download, a share would open after the page gave up.
    private final ExecutorService shareExecutor = Executors.newSingleThreadExecutor();
    private String pendingDownloadUrl;
    // The page's bytes, written to the cache and waiting for the user to pick where they go. Also the "busy" mark.
    private File pendingSavedFile;
    private String pendingSavedRequestId;
    // Only while this activity lives: after a process restart the page that asked is gone too, so nobody is left to answer.
    private JavaScriptReplyProxy pendingSavedReply;
    private final AtomicBoolean googleSignInPending = new AtomicBoolean();
    private CancellationSignal googleSignInCancel;
    private File pendingInstallFile;
    private String pendingInstallVersion;
    private long pendingInstallSize;
    private String pendingInstallSha256;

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
                if (saved != null) {
                    if (result.getResultCode() == RESULT_OK && destination != null) {
                        shareExecutor.execute(() -> copySavedFile(saved, destination, savedId, savedReply));
                    } else {
                        saved.delete();
                        replyError(savedReply, savedId, "Đã hủy chọn nơi lưu.");
                    }
                    return;
                }
                String source = pendingDownloadUrl;
                pendingDownloadUrl = null;
                if (result.getResultCode() == RESULT_OK && destination != null && source != null) {
                    fileExecutor.execute(() -> saveLoopbackDownload(source, destination));
                } else if (source != null) {
                    dispatchDownloadEvent(
                            "affiliate-report-download-error",
                            source,
                            0,
                            "Đã hủy chọn nơi lưu."
                    );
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
                clearPendingInstall();
                if (apk != null && canRequestPackageInstalls()) {
                    launchPackageInstaller(apk, version, size, sha256);
                } else if (apk != null) {
                    dispatchApkInstallError("Bạn chưa cho phép cài ứng dụng từ nguồn này.");
                    Toast.makeText(
                            this,
                            "Cần cho phép cài ứng dụng từ nguồn này để hoàn tất cập nhật.",
                            Toast.LENGTH_LONG
                    ).show();
                }
            }
    );

    @Override
    public void onCreate(Bundle savedInstanceState) {
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setCookie(APP_URL, LOCAL_TOKEN_COOKIE + "=; Max-Age=0; Path=/");
        super.onCreate(savedInstanceState);
        getBridge().getWebView().addJavascriptInterface(
                new AndroidDownloadBridge(),
                "AffiliateReportAndroid"
        );
        registerMessageBridge();
        if (savedInstanceState != null) {
            pendingDownloadUrl = savedInstanceState.getString(STATE_DOWNLOAD_URL);
            String savedPath = savedInstanceState.getString(STATE_SAVED_FILE);
            if (savedPath != null && isInsideDirectory(sharedImageDirectory(), new File(savedPath))) {
                pendingSavedFile = new File(savedPath);
                pendingSavedRequestId = savedInstanceState.getString(STATE_SAVED_REQUEST);
            }
            String installPath = savedInstanceState.getString(STATE_INSTALL_FILE);
            if (installPath != null) pendingInstallFile = new File(installPath);
            pendingInstallVersion = savedInstanceState.getString(STATE_INSTALL_VERSION);
            pendingInstallSize = savedInstanceState.getLong(STATE_INSTALL_SIZE, 0);
            pendingInstallSha256 = savedInstanceState.getString(STATE_INSTALL_SHA256);
        }
        getBridge().getWebView().setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            if (!isTrustedLoopbackUrl(url)) {
                Toast.makeText(this, "Chỉ có thể lưu tệp từ ứng dụng cục bộ.", Toast.LENGTH_LONG).show();
                return;
            }
            if (isApkDownload(url, mimeType)) {
                fileExecutor.execute(() -> downloadApkAndLaunch(url));
                return;
            }
            pendingDownloadUrl = url;
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(mimeType == null || mimeType.trim().isEmpty() ? "application/octet-stream" : mimeType)
                    .putExtra(Intent.EXTRA_TITLE, URLUtil.guessFileName(url, contentDisposition, mimeType));
            createDocument.launch(intent);
        });
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (getBridge().getWebView().canGoBack()) {
                    getBridge().getWebView().goBack();
                } else {
                    moveTaskToBack(true);
                }
            }
        });
        fileExecutor.execute(this::connectToLocalRuntime);
        // Expired shares go at start, not only at the next share. Same executor as the shares, and only
        // folders older than a day, so a share being written is never touched.
        shareExecutor.execute(() -> pruneSharedImages(sharedImageDirectory(), System.currentTimeMillis()));
    }

    private final class AndroidDownloadBridge {
        @JavascriptInterface
        public void download(String source, String filename, String mimeType) {
            runOnUiThread(() -> handleNativeDownload(source, filename, mimeType));
        }

        // The dashboard draws its summary image in the page, so it arrives as bytes, not as a loopback URL.
        @JavascriptInterface
        public void shareImage(String pngBase64, String filename) {
            runOnUiThread(() -> handleShareImage(pngBase64, filename));
        }
    }

    // The cloud mode's requests (Google sign-in, saving a file) do not use addJavascriptInterface, which reaches every frame
    // of the WebView. This listener is injected only into frames of the app's origin and tells which frame and origin each
    // message came from. A WebView without the feature gets no channel: the page then asks for an app update instead.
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
        return isMainFrame && isTrustedLoopbackUrl(origin);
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
            } else {
                replyError(reply, id, "failed");
            }
        } catch (org.json.JSONException error) {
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
        if (pendingSavedFile != null || pendingDownloadUrl != null) {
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
        if (!isTrustedLoopbackUrl(getBridge().getWebView().getUrl())) {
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

    private void handleNativeDownload(String source, String filename, String mimeType) {
        String currentPage = getBridge().getWebView().getUrl();
        if (!isTrustedLoopbackUrl(currentPage) || !isTrustedLoopbackUrl(source)) {
            dispatchDownloadEvent(
                    "affiliate-report-download-error",
                    source == null ? "" : source,
                    0,
                    "Chỉ có thể lưu tệp từ ứng dụng cục bộ."
            );
            return;
        }
        if (isApkDownload(source, mimeType)) {
            fileExecutor.execute(() -> downloadApkAndLaunch(source));
            return;
        }
        if (pendingDownloadUrl != null) {
            dispatchDownloadEvent(
                    "affiliate-report-download-error",
                    source,
                    0,
                    "Một tệp khác đang chờ chọn nơi lưu."
            );
            return;
        }
        pendingDownloadUrl = source;
        String safeFilename = safeDownloadFilename(filename, source, mimeType);
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(mimeType == null || mimeType.trim().isEmpty() ? "application/octet-stream" : mimeType)
                .putExtra(Intent.EXTRA_TITLE, safeFilename);
        createDocument.launch(intent);
    }

    private void connectToLocalRuntime() {
        try {
            AffiliateReportApplication application = (AffiliateReportApplication) getApplication();
            if (!application.awaitRuntimeReady(65_000)) {
                throw new IllegalStateException("Không thể khởi động dữ liệu cục bộ.");
            }
            String token = application.getLocalToken();
            runOnUiThread(() -> CookieManager.getInstance().setCookie(
                    APP_URL,
                    LOCAL_TOKEN_COOKIE + "=" + token + "; Path=/; HttpOnly; SameSite=Strict",
                    accepted -> {
                        if (Boolean.TRUE.equals(accepted)) {
                            CookieManager.getInstance().flush();
                            // APK vừa cài bản web mới (khác lần trước tái dùng bundle cũ):
                            // WebView vẫn có thể giữ HTML/JS cache từ bản trước dù server giờ
                            // trả bản mới. Xoá đúng một lần ở đây thay vì mọi lần mở app.
                            if (application.isWebBundleFreshlyInstalled()) {
                                getBridge().getWebView().clearCache(true);
                            }
                            getBridge().getWebView().loadUrl(APP_URL);
                        } else {
                            showStartupFailure("Không thể mở phiên dữ liệu riêng tư.");
                        }
                    }
            ));
        } catch (Exception error) {
            runOnUiThread(() -> showStartupFailure("Không thể khởi động dữ liệu cục bộ. Hãy đóng và mở lại ứng dụng."));
        }
    }

    private void showStartupFailure(String message) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
        String safe = org.json.JSONObject.quote(message);
        getBridge().getWebView().evaluateJavascript(
                "window.affiliateReportStartupFailed && window.affiliateReportStartupFailed(" + safe + ")",
                null
        );
    }

    @Override
    public void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putString(STATE_DOWNLOAD_URL, pendingDownloadUrl);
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

    static boolean isTrustedLoopbackUrl(String value) {
        if (value == null) return false;
        try {
            URI uri = URI.create(value);
            return "http".equals(uri.getScheme())
                    && "127.0.0.1".equals(uri.getHost())
                    && uri.getPort() == API_PORT;
        } catch (IllegalArgumentException ignored) {
            return false;
        }
    }

    static boolean isApkDownload(String url, String mimeType) {
        if (APK_MIME_TYPE.equalsIgnoreCase(mimeType == null ? "" : mimeType.trim())) return true;
        try {
            String path = URI.create(url).getPath();
            return path != null && path.toLowerCase(Locale.ROOT).endsWith(".apk");
        } catch (IllegalArgumentException ignored) {
            return false;
        }
    }

    static String safeDownloadFilename(String filename, String source, String mimeType) {
        String candidate = filename == null ? "" : new File(filename).getName().trim();
        if (!candidate.isEmpty()) return candidate;
        return URLUtil.guessFileName(source, null, mimeType);
    }

    private void downloadApkAndLaunch(String source) {
        File updateDir = new File(getCacheDir(), "updates");
        File partial = new File(updateDir, "AffiliateReport-update.apk.part");
        File apk = new File(updateDir, "AffiliateReport-update.apk");
        HttpURLConnection connection = null;
        try {
            if (!updateDir.isDirectory() && !updateDir.mkdirs()) {
                throw new IllegalStateException("Không thể tạo thư mục cập nhật");
            }
            connection = openLoopbackConnection(source);
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) throw new IllegalStateException("HTTP " + status);
            String expectedSha256 = requiredHeader(connection, "X-Affiliate-Report-SHA256").toUpperCase(Locale.ROOT);
            if (!expectedSha256.matches("[0-9A-F]{64}")) throw new IllegalStateException("SHA-256 không hợp lệ");
            long expectedSize;
            try {
                expectedSize = Long.parseLong(requiredHeader(connection, "X-Affiliate-Report-Size"));
            } catch (NumberFormatException error) {
                throw new IllegalStateException("Dung lượng APK không hợp lệ", error);
            }
            if (expectedSize <= 0) throw new IllegalStateException("Dung lượng APK không hợp lệ");
            String expectedVersion = requiredHeader(connection, "X-Affiliate-Report-Version");
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long copied;
            try (InputStream input = connection.getInputStream();
                 OutputStream output = new FileOutputStream(partial, false)) {
                copied = copyStream(input, output, digest);
            }
            String actualSha256 = hexDigest(digest.digest());
            if (!matchesApkMetadata(copied, actualSha256, expectedSize, expectedSha256)) {
                throw new IllegalStateException("APK không khớp thông tin xác minh");
            }
            if (apk.exists() && !apk.delete()) throw new IllegalStateException("Không thể thay tệp cập nhật cũ");
            if (!partial.renameTo(apk)) throw new IllegalStateException("Không thể hoàn tất tệp cập nhật");
            runOnUiThread(() -> requestPackageInstall(apk, expectedVersion, copied, actualSha256));
        } catch (Exception error) {
            if (partial.exists()) partial.delete();
            runOnUiThread(() -> {
                dispatchApkEvent(
                        "affiliate-report-apk-error",
                        null,
                        0,
                        null,
                        "Không thể xác minh APK. Hãy thử lại hoặc tải từ trang phát hành."
                );
                Toast.makeText(this, "Không thể xác minh APK.", Toast.LENGTH_LONG).show();
            });
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void requestPackageInstall(File apk, String version, long size, String sha256) {
        if (!canRequestPackageInstalls()) {
            pendingInstallFile = apk;
            pendingInstallVersion = version;
            pendingInstallSize = size;
            pendingInstallSha256 = sha256;
            try {
                allowPackageInstalls.launch(new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())
                ));
            } catch (RuntimeException error) {
                clearPendingInstall();
                dispatchApkInstallError("Không thể mở phần cấp quyền cài đặt.");
            }
            return;
        }
        launchPackageInstaller(apk, version, size, sha256);
    }

    private boolean canRequestPackageInstalls() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getPackageManager().canRequestPackageInstalls();
    }

    private void launchPackageInstaller(File apk, String version, long size, String sha256) {
        try {
            Uri contentUri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apk);
            Intent install = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(contentUri, APK_MIME_TYPE)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(install);
            dispatchApkEvent("affiliate-report-apk-ready", version, size, sha256, null);
        } catch (RuntimeException error) {
            dispatchApkInstallError("Không thể mở trình cài đặt Android.");
        }
    }

    private void clearPendingInstall() {
        pendingInstallFile = null;
        pendingInstallVersion = null;
        pendingInstallSize = 0;
        pendingInstallSha256 = null;
    }

    private void dispatchApkInstallError(String message) {
        dispatchApkEvent("affiliate-report-apk-error", null, 0, null, message);
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }

    private HttpURLConnection openLoopbackConnection(String source) throws Exception {
        if (!isTrustedLoopbackUrl(source)) throw new IllegalArgumentException("URL nội bộ không hợp lệ");
        HttpURLConnection connection = (HttpURLConnection) new URL(source).openConnection();
        connection.setConnectTimeout(10_000);
        connection.setReadTimeout(120_000);
        connection.setInstanceFollowRedirects(false);
        AffiliateReportApplication application = (AffiliateReportApplication) getApplication();
        connection.setRequestProperty("X-Android-Local-Token", application.getLocalToken());
        String cookies = CookieManager.getInstance().getCookie(source);
        if (cookies != null && !cookies.trim().isEmpty()) connection.setRequestProperty("Cookie", cookies);
        return connection;
    }

    private static String requiredHeader(HttpURLConnection connection, String name) {
        String value = connection.getHeaderField(name);
        if (value == null || value.trim().isEmpty()) throw new IllegalStateException("Thiếu header " + name);
        return value.trim();
    }

    static boolean matchesApkMetadata(long actualSize, String actualSha256, long expectedSize, String expectedSha256) {
        return actualSize == expectedSize
                && actualSize > 0
                && actualSha256 != null
                && expectedSha256 != null
                && actualSha256.equalsIgnoreCase(expectedSha256);
    }

    private void dispatchApkEvent(String eventName, String version, long size, String sha256, String message) {
        org.json.JSONObject detail = new org.json.JSONObject();
        try {
            if (version != null) detail.put("version", version);
            if (size > 0) detail.put("size", size);
            if (sha256 != null) detail.put("sha256", sha256);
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

    private static long copyStream(InputStream input, OutputStream output) throws Exception {
        byte[] buffer = new byte[32 * 1024];
        long total = 0;
        int count;
        while ((count = input.read(buffer)) != -1) {
            output.write(buffer, 0, count);
            total += count;
        }
        return total;
    }

    private static long copyStream(InputStream input, OutputStream output, MessageDigest digest) throws Exception {
        byte[] buffer = new byte[32 * 1024];
        long total = 0;
        int count;
        while ((count = input.read(buffer)) != -1) {
            output.write(buffer, 0, count);
            digest.update(buffer, 0, count);
            total += count;
        }
        return total;
    }

    private static String hexDigest(byte[] value) {
        StringBuilder result = new StringBuilder(value.length * 2);
        for (byte item : value) result.append(String.format(Locale.ROOT, "%02X", item & 0xff));
        return result.toString();
    }

    private void saveLoopbackDownload(String source, Uri destination) {
        HttpURLConnection connection = null;
        try {
            connection = openLoopbackConnection(source);
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) throw new IllegalStateException("HTTP " + status);
            try (InputStream input = connection.getInputStream();
                 OutputStream output = getContentResolver().openOutputStream(destination, "w")) {
                if (output == null) throw new IllegalStateException("Không thể mở tệp đích");
                long copied = copyStream(input, output);
                runOnUiThread(() -> {
                    dispatchDownloadEvent("affiliate-report-download-ready", source, copied, null);
                    Toast.makeText(this, "Đã lưu tệp.", Toast.LENGTH_SHORT).show();
                });
            }
        } catch (Exception error) {
            runOnUiThread(() -> {
                dispatchDownloadEvent(
                        "affiliate-report-download-error",
                        source,
                        0,
                        "Không thể lưu tệp. Hãy chọn lại nơi lưu."
                );
                Toast.makeText(this, "Không thể lưu tệp.", Toast.LENGTH_LONG).show();
            });
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
}
