package vn.io.huuhungn.affiliatereport;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;

import org.junit.Test;

public final class MainActivityTest {
    @Test
    public void downloadBoundaryAllowsOnlyTheLocalApi() {
        assertTrue(MainActivity.isTrustedLoopbackUrl("http://127.0.0.1:8765/api/v1/orders/export.xlsx"));
        assertFalse(MainActivity.isTrustedLoopbackUrl("http://localhost:8765/api/v1/orders/export.xlsx"));
        assertFalse(MainActivity.isTrustedLoopbackUrl("https://127.0.0.1:8765/api/v1/orders/export.xlsx"));
        assertFalse(MainActivity.isTrustedLoopbackUrl("http://127.0.0.1:9000/api/v1/orders/export.xlsx"));
        assertFalse(MainActivity.isTrustedLoopbackUrl("https://example.com/file.xlsx"));
        assertFalse(MainActivity.isTrustedLoopbackUrl("not a URL"));
    }

    @Test
    public void sharedImageStringIsBoundedBeforeDecoding() {
        int limit = ((8 * 1024 * 1024 + 2) / 3) * 4;
        assertTrue(MainActivity.isEncodedWithinImageLimit("iVBORw0KGgo="));
        assertTrue(MainActivity.isEncodedWithinImageLimit("A".repeat(limit)));
        assertFalse(MainActivity.isEncodedWithinImageLimit("A".repeat(limit + 1)));
        assertFalse(MainActivity.isEncodedWithinImageLimit(null));
    }

    @Test
    public void apkDetectionUsesMimeTypeOrFileExtension() {
        assertTrue(MainActivity.isApkDownload(
                "http://127.0.0.1:8765/api/v1/admin/update/android/package",
                "application/vnd.android.package-archive"
        ));
        assertTrue(MainActivity.isApkDownload(
                "http://127.0.0.1:8765/cache/AffiliateReport.apk",
                "application/octet-stream"
        ));
        assertFalse(MainActivity.isApkDownload(
                "http://127.0.0.1:8765/api/v1/orders/export.xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        ));
    }

    @Test
    public void apkMetadataRequiresExactSizeAndSha256() {
        String digest = "A".repeat(64);
        assertTrue(MainActivity.matchesApkMetadata(123, digest, 123, digest.toLowerCase()));
        assertFalse(MainActivity.matchesApkMetadata(122, digest, 123, digest));
        assertFalse(MainActivity.matchesApkMetadata(123, "B".repeat(64), 123, digest));
        assertFalse(MainActivity.matchesApkMetadata(0, digest, 0, digest));
    }

    @Test
    public void downloadFilenameCannotEscapeTheChosenDirectory() {
        assertEquals(
                "AffiliateReport.affsync",
                MainActivity.safeDownloadFilename(
                        "../../AffiliateReport.affsync",
                        "http://127.0.0.1:8765/api/v1/sync/export/download/token",
                        "application/vnd.affiliate-report.sync"
                )
        );
    }

    @Test
    public void sharedImageMustBeAPngWithinTheLimit() {
        byte[] png = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', 0, 0};
        assertTrue(MainActivity.isSharablePng(png));
        assertFalse(MainActivity.isSharablePng(new byte[] {'G', 'I', 'F', '8', '9', 'a', 0, 0}));
        assertFalse(MainActivity.isSharablePng(new byte[] {(byte) 0x89, 'P', 'N', 'G'}));
        assertFalse(MainActivity.isSharablePng(null));
        byte[] huge = new byte[8 * 1024 * 1024 + 1];
        System.arraycopy(png, 0, huge, 0, 8);
        assertFalse(MainActivity.isSharablePng(huge));
    }

    @Test
    public void sharedImageNameStaysAPngInTheShareDirectory() {
        assertEquals("tom-tat-affiliate-2026-03-01_2026-03-31.png", MainActivity.safeImageFilename("tom-tat-affiliate-2026-03-01_2026-03-31.png"));
        assertEquals("evil.png", MainActivity.safeImageFilename("../../evil.png"));
        assertEquals("tom-tat-affiliate.png", MainActivity.safeImageFilename("notes.txt"));
        assertEquals("tom-tat-affiliate.png", MainActivity.safeImageFilename("tổng.png"));
        assertEquals("tom-tat-affiliate.png", MainActivity.safeImageFilename(null));
    }

    @Test
    public void aNewShareKeepsEarlierImagesUntilTheyExpire() throws IOException {
        File shared = Files.createTempDirectory("shared").toFile();
        long now = System.currentTimeMillis();
        File first = MainActivity.newSharedImage(shared, "tom-tat-affiliate.png");
        File second = MainActivity.newSharedImage(shared, "tom-tat-affiliate.png");
        Files.write(first.toPath(), new byte[] {1});
        Files.write(second.toPath(), new byte[] {2});
        // The same name never points a URI handed out earlier at a newer image.
        assertNotEquals(first.getParentFile(), second.getParentFile());
        assertEquals("tom-tat-affiliate.png", second.getName());

        MainActivity.pruneSharedImages(shared, now);
        assertTrue(first.isFile());
        assertTrue(second.isFile());

        assertTrue(first.getParentFile().setLastModified(now - 25L * 60 * 60 * 1000));
        MainActivity.pruneSharedImages(shared, now);
        assertFalse(first.getParentFile().exists());
        assertTrue(second.isFile());
    }

    @Test
    public void savedFileStringIsBoundedBeforeDecoding() {
        int limit = ((25 * 1024 * 1024 + 2) / 3) * 4;
        assertTrue(MainActivity.isEncodedWithinSavedFileLimit("UEsDBA=="));
        assertTrue(MainActivity.isEncodedWithinSavedFileLimit("A".repeat(limit)));
        assertFalse(MainActivity.isEncodedWithinSavedFileLimit("A".repeat(limit + 1)));
        assertFalse(MainActivity.isEncodedWithinSavedFileLimit(null));
    }

    @Test
    public void savedFileMustBeAZipWithinTheLimit() {
        byte[] xlsx = {'P', 'K', 3, 4, 0, 0};
        assertTrue(MainActivity.isSavableXlsx(xlsx));
        assertFalse(MainActivity.isSavableXlsx(new byte[] {'M', 'Z', 0, 0, 0}));
        assertFalse(MainActivity.isSavableXlsx(new byte[] {'P', 'K', 3}));
        assertFalse(MainActivity.isSavableXlsx(null));
        byte[] huge = new byte[25 * 1024 * 1024 + 1];
        System.arraycopy(xlsx, 0, huge, 0, 4);
        assertFalse(MainActivity.isSavableXlsx(huge));
    }

    @Test
    public void savedFilenameIsAPlainXlsxName() {
        assertEquals("affiliate-orders.xlsx", MainActivity.safeSavedFilename("affiliate-orders.xlsx"));
        assertEquals("affiliate-orders.xlsx", MainActivity.safeSavedFilename("../../affiliate-orders.xlsx"));
        assertEquals("affiliate-report.xlsx", MainActivity.safeSavedFilename("report.apk"));
        assertEquals("affiliate-report.xlsx", MainActivity.safeSavedFilename("bad name.xlsx"));
        assertEquals("affiliate-report.xlsx", MainActivity.safeSavedFilename(null));
    }

    @Test
    public void nullUrlIsNotTrustedInsteadOfThrowing() {
        assertFalse(MainActivity.isTrustedLoopbackUrl(null));
    }

    @Test
    public void bridgeCallersMustBeTheAppOriginInTheMainFrame() {
        assertTrue(MainActivity.isTrustedBridgeCaller("http://127.0.0.1:8765", true));
        assertFalse(MainActivity.isTrustedBridgeCaller("http://127.0.0.1:8765", false));
        assertFalse(MainActivity.isTrustedBridgeCaller("https://example.com", true));
        assertFalse(MainActivity.isTrustedBridgeCaller("http://127.0.0.1:9000", true));
        assertFalse(MainActivity.isTrustedBridgeCaller("null", true));
        assertFalse(MainActivity.isTrustedBridgeCaller(null, true));
    }

    @Test
    public void requestIdsAreShortPlainTokens() {
        assertTrue(MainActivity.isRequestId("m3x9k2-12"));
        assertFalse(MainActivity.isRequestId(""));
        assertFalse(MainActivity.isRequestId(null));
        assertFalse(MainActivity.isRequestId("a\"b"));
        assertFalse(MainActivity.isRequestId("a".repeat(65)));
    }

    @Test
    public void googleNonceIsFreshHexAndTheTokenMustCarryIt() {
        String first = MainActivity.newNonce();
        assertEquals(32, first.length());
        assertTrue(first.matches("[0-9A-F]{32}"));
        assertNotEquals(first, MainActivity.newNonce());
        assertTrue(MainActivity.payloadHasNonce("{\"sub\":\"1\",\"nonce\":\"" + first + "\"}", first));
        assertFalse(MainActivity.payloadHasNonce("{\"nonce\":\"OTHER\"}", first));
        assertFalse(MainActivity.payloadHasNonce("{\"sub\":\"1\"}", first));
        assertFalse(MainActivity.payloadHasNonce("not json", first));
        assertFalse(MainActivity.payloadHasNonce("{\"nonce\":\"\"}", ""));
    }

    @Test
    public void aSavedFileMustLiveInsideItsDirectory() throws IOException {
        File directory = Files.createTempDirectory("shared").toFile();
        assertTrue(MainActivity.isInsideDirectory(directory, new File(directory, "id/a.xlsx")));
        assertFalse(MainActivity.isInsideDirectory(directory, new File(directory, "../escape.xlsx")));
        assertFalse(MainActivity.isInsideDirectory(directory, directory));
        assertFalse(MainActivity.isInsideDirectory(directory, new File("/etc/passwd")));
    }
}

