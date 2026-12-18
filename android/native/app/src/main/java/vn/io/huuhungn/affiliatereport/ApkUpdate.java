package vn.io.huuhungn.affiliatereport;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.security.MessageDigest;
import java.util.function.LongSupplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The app's own checks on an APK the page asks it to install. The page verified the signed feed (web/src/lib/
 * android-update.ts); these rules are applied again here so a page alone can never make the app hand Android's installer
 * an APK of the wrong name, version, host, size or SHA-256.
 */
final class ApkUpdate {
    static final long MAX_APK_BYTES = 250L * 1024 * 1024;
    /** The whole download, not one read: a server that trickles bytes would otherwise hold the update forever. */
    static final long DOWNLOAD_DEADLINE_MS = 20L * 60 * 1000;
    /** Release assets; web/src/lib/android-update.ts keeps the same list. */
    static final String RELEASE_HOST = "github.com";
    /** This repository's release downloads; stable.json's APK URL starts here (tests/test_android_update_contract.py). */
    static final String RELEASE_PATH = "/huuhungn/affiliate-report/releases/download/";
    private static final Pattern VERSION = Pattern.compile("(\\d{1,9})\\.(\\d{1,9})\\.(\\d{1,9})");
    private static final Pattern SHA256 = Pattern.compile("[0-9A-F]{64}");

    private ApkUpdate() {
    }

    /** The plain x.y.z of a versionName: the CI build adds "-ci". */
    static String appVersion(String versionName) {
        int suffix = versionName.indexOf('-');
        return suffix < 0 ? versionName : versionName.substring(0, suffix);
    }

    /** -1, 0 or 1; null when either is not x.y.z. */
    static Integer compareVersions(String left, String right) {
        Matcher a = VERSION.matcher(left == null ? "" : left);
        Matcher b = VERSION.matcher(right == null ? "" : right);
        if (!a.matches() || !b.matches()) return null;
        for (int group = 1; group <= 3; group++) {
            int order = Long.compare(Long.parseLong(a.group(group)), Long.parseLong(b.group(group)));
            if (order != 0) return order;
        }
        return 0;
    }

    static boolean isNewer(String candidate, String installed) {
        Integer order = compareVersions(candidate, installed);
        return order != null && order > 0;
    }

    static boolean isSha256(String value) {
        return value != null && SHA256.matcher(value).matches();
    }

    static boolean isApkSize(long size) {
        return size > 0 && size <= MAX_APK_BYTES;
    }

    static String apkName(String version) {
        return "AffiliateReport-v" + version + "-arm64.apk";
    }

    /**
     * https, no credentials, default port, no query, and exactly the release asset of that version in this repository
     * (or, in the CI build, that file at the root of its synthetic feed host). A redirect from there is followed only to
     * another https address.
     */
    static boolean isAllowedApkUrl(String url, String version, String extraHost) {
        if (url == null || compareVersions(version, version) == null) return false;
        try {
            URI uri = new URI(url);
            String host = uri.getHost();
            String path = uri.getRawPath();
            String name = apkName(version);
            boolean release = RELEASE_HOST.equals(host) && (RELEASE_PATH + "v" + version + "/" + name).equals(path);
            boolean ci = extraHost != null && !extraHost.isEmpty() && extraHost.equals(host) && ("/" + name).equals(path);
            return "https".equals(uri.getScheme())
                    && (release || ci)
                    && uri.getRawUserInfo() == null
                    && uri.getPort() == -1
                    && uri.getRawQuery() == null
                    && uri.getRawFragment() == null;
        } catch (Exception error) {
            return false;
        }
    }

    /** The downloaded file is an update of this app, not another package; Android then insists on this app's signer. */
    static boolean isThisAppsPackage(String archivePackage, String appPackage) {
        return archivePackage != null && archivePackage.equals(appPackage);
    }

    static boolean matchesApkMetadata(long actualSize, String actualSha256, long expectedSize, String expectedSha256) {
        return actualSize == expectedSize
                && actualSize > 0
                && actualSha256 != null
                && expectedSha256 != null
                && actualSha256.equalsIgnoreCase(expectedSha256);
    }

    /**
     * Copies the APK body while hashing it. Stops past the expected size (a longer body is the wrong file, and it should
     * not fill the cache first) and once {@code clock} passes {@code deadline}, checked after every read.
     */
    static long copyApk(InputStream input, OutputStream output, MessageDigest digest, long limit, LongSupplier clock, long deadline)
            throws IOException {
        byte[] buffer = new byte[32 * 1024];
        long total = 0;
        int count;
        while ((count = input.read(buffer)) != -1) {
            if (clock.getAsLong() > deadline) throw new IOException("APK download took too long");
            total += count;
            if (total > limit) throw new IOException("APK larger than the feed says");
            output.write(buffer, 0, count);
            digest.update(buffer, 0, count);
        }
        return total;
    }
}
