package vn.io.huuhungn.affiliatereport;

import java.net.URI;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The app's own checks on an APK the page asks it to install. The page verified the signed feed (web/src/lib/
 * android-update.ts); these rules are applied again here so a page alone can never make the app hand Android's installer
 * an APK of the wrong name, version, host, size or SHA-256.
 */
final class ApkUpdate {
    static final long MAX_APK_BYTES = 250L * 1024 * 1024;
    /** Release assets; web/src/lib/android-update.ts keeps the same list. */
    static final String RELEASE_HOST = "github.com";
    private static final Pattern VERSION = Pattern.compile("(\\d+)\\.(\\d+)\\.(\\d+)");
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
     * https on the release host (or the CI build's synthetic feed host), no credentials, default port, and the file the
     * feed names. A redirect from there is followed only to another https address.
     */
    static boolean isAllowedApkUrl(String url, String name, String extraHost) {
        if (url == null || name == null) return false;
        try {
            URI uri = new URI(url);
            String host = uri.getHost();
            String path = uri.getRawPath();
            boolean allowedHost = RELEASE_HOST.equals(host) || (extraHost != null && !extraHost.isEmpty() && extraHost.equals(host));
            return "https".equals(uri.getScheme())
                    && allowedHost
                    && uri.getRawUserInfo() == null
                    && uri.getPort() == -1
                    && path != null
                    && path.endsWith("/" + name);
        } catch (Exception error) {
            return false;
        }
    }

    static boolean matchesApkMetadata(long actualSize, String actualSha256, long expectedSize, String expectedSha256) {
        return actualSize == expectedSize
                && actualSize > 0
                && actualSha256 != null
                && expectedSha256 != null
                && actualSha256.equalsIgnoreCase(expectedSha256);
    }
}
