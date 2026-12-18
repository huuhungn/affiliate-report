package vn.io.huuhungn.affiliatereport;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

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
    }

    @Test
    public void theCiSuffixIsNotPartOfTheVersion() {
        assertEquals("3.2.0", ApkUpdate.appVersion("3.2.0-ci"));
        assertEquals("3.2.0", ApkUpdate.appVersion("3.2.0"));
    }

    @Test
    public void theApkComesFromTheReleaseHostOverHttpsUnderItsOwnName() {
        assertTrue(ApkUpdate.isAllowedApkUrl(URL, NAME, ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(URL.replace("https:", "http:"), NAME, ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(URL.replace("github.com", "evil.test"), NAME, ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(URL.replace("github.com", "github.com.evil.test"), NAME, ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(URL.replace("https://", "https://user@"), NAME, ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(URL.replace("github.com", "github.com:8443"), NAME, ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(URL, "AffiliateReport-v3.2.2-arm64.apk", ""));
        assertFalse(ApkUpdate.isAllowedApkUrl("not a url", NAME, ""));
        assertFalse(ApkUpdate.isAllowedApkUrl(null, NAME, ""));
        // The CI build's synthetic host, only when the build has one.
        String ci = "https://update-feed.ci.invalid/" + NAME;
        assertTrue(ApkUpdate.isAllowedApkUrl(ci, NAME, "update-feed.ci.invalid"));
        assertFalse(ApkUpdate.isAllowedApkUrl(ci, NAME, ""));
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
}
