package vn.io.huuhungn.affiliatereport;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.security.MessageDigest;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.Test;

public final class ApkUpdateTest {
    private static final String NAME = "AffiliateReport-v3.2.1-arm64.apk";
    private static final String URL = "https://github.com/huuhungn/affiliate-report/releases/download/v3.2.1/" + NAME;

    @Test
    public void onlyANewerVersionIsAccepted() {
        assertTrue(ApkUpdate.isNewer("3.2.1", "3.2.0"));
        assertTrue(ApkUpdate.isNewer("3.10.0", "3.9.9"));
        assertFalse(ApkUpdate.isNewer("3.2.0", "3.2.0"));
        assertFalse(ApkUpdate.isNewer("3.1.9", "3.2.0"));
        assertFalse(ApkUpdate.isNewer("v3.2.1", "3.2.0"));
        assertFalse(ApkUpdate.isNewer("3.2", "3.2.0"));
        assertFalse(ApkUpdate.isNewer(null, "3.2.0"));
        assertNull(ApkUpdate.compareVersions("3.2.0-ci", "3.2.0"));
        // A number too large for a long is refused instead of crashing the bridge.
        assertFalse(ApkUpdate.isNewer("99999999999999999999.0.0", "3.2.0"));
    }

    @Test
    public void theCiSuffixIsNotPartOfTheVersion() {
        assertEquals("3.2.0", ApkUpdate.appVersion("3.2.0-ci"));
        assertEquals("3.2.0", ApkUpdate.appVersion("3.2.0"));
    }

    @Test
    public void theApkIsThisRepositorysReleaseAssetOfThatVersionOverHttps() {
        assertTrue(ApkUpdate.isAllowedApkUrl(URL, "3.2.1", ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(URL.replace("https:", "http:"), "3.2.1", ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(URL.replace("github.com", "evil.test"), "3.2.1", ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(URL.replace("github.com", "github.com.evil.test"), "3.2.1", ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(URL.replace("https://", "https://user@"), "3.2.1", ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(URL.replace("github.com", "github.com:8443"), "3.2.1", ""));
        // Another repository on the same host, another tag, or a query is not this release.
        assertFalse(ApkUpdate.isAllowedApkUrl(URL.replace("huuhungn/affiliate-report", "someone/affiliate-report"), "3.2.1", ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(URL.replace("/v3.2.1/", "/v3.2.0/"), "3.2.1", ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(URL + "?x=1", "3.2.1", ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(URL, "3.2.2", ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(URL, "v3.2.1", ""));
        assertFalse(ApkUpdate.isAllowedApkUrl("not a url", "3.2.1", ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(null, "3.2.1", ""));
        // The CI build's synthetic host, only when the build has one.
        String ci = "https://update-feed.ci.invalid/" + NAME;
        assertTrue(ApkUpdate.isAllowedApkUrl(ci, "3.2.1", "update-feed.ci.invalid"));
        assertFalse(ApkUpdate.isAllowedApkUrl(ci, "3.2.1", ""));
        assertFalse(ApkUpdate.isAllowedApkUrl("https://update-feed.ci.invalid/x/" + NAME, "3.2.1", "update-feed.ci.invalid"));
    }

    @Test
    public void onlyAnApkOfThisPackageGoesToTheInstaller() {
        assertTrue(ApkUpdate.isThisAppsPackage("vn.io.huuhungn.affiliatereport", "vn.io.huuhungn.affiliatereport"));
        assertFalse(ApkUpdate.isThisAppsPackage("com.example.other", "vn.io.huuhungn.affiliatereport"));
        assertFalse(ApkUpdate.isThisAppsPackage(null, "vn.io.huuhungn.affiliatereport"));
    }

    @Test
    public void sizeAndDigestMustMatchTheFeedExactly() {
        String digest = "A".repeat(64);
        assertTrue(ApkUpdate.matchesApkMetadata(123, digest, 123, digest.toLowerCase()));
        assertFalse(ApkUpdate.matchesApkMetadata(122, digest, 123, digest));
        assertFalse(ApkUpdate.matchesApkMetadata(123, "B".repeat(64), 123, digest));
        assertFalse(ApkUpdate.matchesApkMetadata(0, digest, 0, digest));
        assertTrue(ApkUpdate.isSha256(digest));
        assertFalse(ApkUpdate.isSha256("a".repeat(64)));
        assertFalse(ApkUpdate.isSha256("A".repeat(63)));
        assertTrue(ApkUpdate.isApkSize(250L * 1024 * 1024));
        assertFalse(ApkUpdate.isApkSize(250L * 1024 * 1024 + 1));
        assertFalse(ApkUpdate.isApkSize(0));
        assertEquals(NAME, ApkUpdate.apkName("3.2.1"));
    }

    @Test
    public void theCopyHashesTheBodyAndStopsAtTheLimitOrTheDeadline() throws Exception {
        byte[] body = new byte[100_000];
        for (int index = 0; index < body.length; index++) body[index] = (byte) index;
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        assertEquals(body.length, ApkUpdate.copyApk(new ByteArrayInputStream(body), output, digest, body.length, () -> 0L, 10L));
        assertEquals(body.length, output.size());
        assertTrue(MessageDigest.isEqual(MessageDigest.getInstance("SHA-256").digest(body), digest.digest()));

        assertThrows(IOException.class, () -> ApkUpdate.copyApk(
                new ByteArrayInputStream(body), new ByteArrayOutputStream(), MessageDigest.getInstance("SHA-256"),
                body.length - 1, () -> 0L, 10L));

        // Every read moves the clock past the deadline, as a server trickling bytes would.
        AtomicLong clock = new AtomicLong();
        assertThrows(IOException.class, () -> ApkUpdate.copyApk(
                new ByteArrayInputStream(body), new ByteArrayOutputStream(), MessageDigest.getInstance("SHA-256"),
                body.length, () -> clock.addAndGet(ApkUpdate.DOWNLOAD_DEADLINE_MS), ApkUpdate.DOWNLOAD_DEADLINE_MS));
    }
}
