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
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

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
    // Cloud-mode Excel exports are built in the page, so they arrive as bytes. The page waits on this source name.
    private static final String SAVED_FILE_SOURCE = "saved-file";
    private static final String XLSX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private static final int MAX_SAVED_FILE_BYTES = 25 * 1024 * 1024;
    private static final byte[] ZIP_SIGNATURE = {'P', 'K', 3, 4};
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
    private File pendingInstallFile;
    private String pendingInstallVersion;
    private long pendingInstallSize;
    private String pendingInstallSha256;

    private final ActivityResultLauncher<Intent> createDocument = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                Uri destination = result.getData() == null ? null : result.getData().getData();
                File saved = pendingSavedFile;
                pendingSavedFile = null;
                if (saved != null) {
                    if (result.getResultCode() == RESULT_OK && destination != null) {
                        shareExecutor.execute(() -> copySavedFile(saved, destination));
                    } else {
                        saved.delete();
                        dispatchDownloadEvent("affiliate-report-download-error", SAVED_FILE_SOURCE, 0, "Đã hủy chọn nơi lưu.");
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
        if (savedInstanceState != null) {
            pendingDownloadUrl = savedInstanceState.getString(STATE_DOWNLOAD_URL);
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

        // Cloud-mode exports (xlsx) are built in the page: bytes in, the system "save as" picker out.
        @JavascriptInterface
        public void saveFile(String base64, String filename, String mimeType) {
            runOnUiThread(() -> handleSaveFile(base64, filename, mimeType));
        }

        // Google's web popup does not work in a WebView: the page gets a Google ID token from Android's account sheet.
        @JavascriptInterface
        public void googleSignIn() {
            runOnUiThread(MainActivity.this::handleGoogleSignIn);
        }
    }

    private void handleGoogleSignIn() {
        if (!isTrustedLoopbackUrl(getBridge().getWebView().getUrl())) {
            dispatchGoogleSignIn(null, "failed");
            return;
        }
        GetCredentialRequest request = new GetCredentialRequest.Builder()
                .addCredentialOption(new GetSignInWithGoogleOption.Builder(getString(R.string.default_web_client_id)).build())
                .build();
        CredentialManager.create(this).getCredentialAsync(
                this,
                request,
                new CancellationSignal(),
                ContextCompat.getMainExecutor(this),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse response) {
                        try {
                            if (!(response.getCredential() instanceof CustomCredential)) throw new IllegalStateException("Unexpected credential");
                            CustomCredential credential = (CustomCredential) response.getCredential();
                            if (!GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                                throw new IllegalStateException("Unexpected credential type");
                            }
                            dispatchGoogleSignIn(GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken(), null);
                        } catch (Exception error) {
                            Log.e("AffiliateReport", "Google sign-in returned no ID token", error);
                            dispatchGoogleSignIn(null, "failed");
                        }
                    }

                    @Override
                    public void onError(GetCredentialException error) {
                        Log.e("AffiliateReport", "Google sign-in failed: " + error.getType());
                        dispatchGoogleSignIn(null, googleSignInError(error));
                    }
                }
        );
    }

    static String googleSignInError(Exception error) {
        if (error instanceof GetCredentialCancellationException) return "cancelled";
        if (error instanceof NoCredentialException) return "no-account";
        return "failed";
    }

    private void dispatchGoogleSignIn(String idToken, String error) {
        org.json.JSONObject detail = new org.json.JSONObject();
        try {
            if (idToken != null) detail.put("idToken", idToken);
            if (error != null) detail.put("error", error);
        } catch (org.json.JSONException impossible) {
            return;
        }
        getBridge().getWebView().evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('affiliate-report-google-sign-in', {detail:" + detail + "}))",
                null
        );
    }

    private void handleSaveFile(String base64, String filename, String mimeType) {
        if (!isTrustedLoopbackUrl(getBridge().getWebView().getUrl())) {
            reportSaveFileError("Chỉ có thể lưu tệp từ ứng dụng cục bộ.");
            return;
        }
        if (pendingSavedFile != null || pendingDownloadUrl != null) {
            reportSaveFileError("Một tệp khác đang chờ chọn nơi lưu.");
            return;
        }
        // Checked before decoding: an oversized string would otherwise allocate its bytes first.
        if (!XLSX_MIME_TYPE.equals(mimeType) || !isEncodedWithinSavedFileLimit(base64)) {
            reportSaveFileError("Tệp Excel không hợp lệ hoặc quá lớn.");
            return;
        }
        String name = safeSavedFilename(filename);
        File saved = new File(new File(sharedImageDirectory(), UUID.randomUUID().toString()), name);
        pendingSavedFile = saved;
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
                        pendingSavedFile = null;
                        saved.delete();
                        reportSaveFileError("Không mở được bảng chọn nơi lưu của Android. Hãy thử lại.");
                    }
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    pendingSavedFile = null;
                    saved.delete();
                    reportSaveFileError("Không thể chuẩn bị tệp để lưu. Hãy thử lại.");
                });
            }
        });
    }

    private void copySavedFile(File file, Uri destination) {
        try (InputStream input = new FileInputStream(file);
             OutputStream output = getContentResolver().openOutputStream(destination, "w")) {
            if (output == null) throw new IllegalStateException("Không thể mở tệp đích");
            long copied = copyStream(input, output);
            runOnUiThread(() -> {
                dispatchDownloadEvent("affiliate-report-download-ready", SAVED_FILE_SOURCE, copied, null);
                Toast.makeText(this, "Đã lưu tệp.", Toast.LENGTH_SHORT).show();
            });
        } catch (Exception error) {
            runOnUiThread(() -> reportSaveFileError("Không thể lưu tệp. Hãy chọn lại nơi lưu."));
        } finally {
            file.delete();
        }
    }

    private void reportSaveFileError(String message) {
        dispatchDownloadEvent("affiliate-report-download-error", SAVED_FILE_SOURCE, 0, message);
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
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
        if (pendingInstallFile != null) outState.putString(STATE_INSTALL_FILE, pendingInstallFile.getAbsolutePath());
        if (pendingInstallVersion != null) outState.putString(STATE_INSTALL_VERSION, pendingInstallVersion);
        if (pendingInstallSize > 0) outState.putLong(STATE_INSTALL_SIZE, pendingInstallSize);
        if (pendingInstallSha256 != null) outState.putString(STATE_INSTALL_SHA256, pendingInstallSha256);
    }

    @Override
    public void onDestroy() {
        fileExecutor.shutdownNow();
        shareExecutor.shutdownNow();
        super.onDestroy();
    }

    static boolean isTrustedLoopbackUrl(String value) {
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
