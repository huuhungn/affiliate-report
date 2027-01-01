package vn.io.huuhungn.affiliatereport;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;

import org.junit.Test;

public final class MainActivityTest {
    @Test
    public void backStaysWithAPageThatClosedALayerAndGoesBackOtherwise() {
        StringBuilder done = new StringBuilder();
        MainActivity.BackGate gate = new MainActivity.BackGate();
        Runnable goBack = () -> done.append("back ");
        Runnable leave = () -> done.append("leave ");
        gate.ask(goBack, leave).onReceiveValue("true");
        assertEquals("", done.toString());
        // A page without the function, a script that failed and an empty page all answer something else.
        gate.ask(goBack, leave).onReceiveValue("false");
        gate.ask(goBack, leave).onReceiveValue("null");
        assertEquals("back back ", done.toString());
    }

    @Test
    public void aPageThatNeverAnswersDoesNotKeepBackAndOnlyTheFirstAnswerCounts() {
        StringBuilder done = new StringBuilder();
        MainActivity.BackGate gate = new MainActivity.BackGate();
        Runnable goBack = () -> done.append("back ");
        Runnable leave = () -> done.append("leave ");
        android.webkit.ValueCallback<String> hung = gate.ask(goBack, leave);
        hung.onReceiveValue(null);
        hung.onReceiveValue("false");
        assertEquals("leave ", done.toString());
        done.setLength(0);
        android.webkit.ValueCallback<String> answered = gate.ask(goBack, leave);
        answered.onReceiveValue("true");
        answered.onReceiveValue(null);
        assertEquals("", done.toString());
    }

    @Test
    public void aBackPressedWhileOneStillWaitsIsIgnored() {
        MainActivity.BackGate gate = new MainActivity.BackGate();
        Runnable nothing = () -> {};
        android.webkit.ValueCallback<String> first = gate.ask(nothing, nothing);
        assertNull(gate.ask(nothing, nothing));
        first.onReceiveValue("false");
        android.webkit.ValueCallback<String> second = gate.ask(nothing, nothing);
        // The late timeout of the first one does not open the gate while the second still waits.
        first.onReceiveValue(null);
        assertNull(gate.ask(nothing, nothing));
        second.onReceiveValue(null);
        assertNotNull(gate.ask(nothing, nothing));
    }

    @Test
    public void onlyTheBundledAppOriginIsTrusted() {
        assertTrue(MainActivity.isTrustedAppUrl("https://localhost/settings/update/"));
        assertTrue(MainActivity.isTrustedAppUrl("https://localhost"));
        assertFalse(MainActivity.isTrustedAppUrl("http://localhost/"));
        assertFalse(MainActivity.isTrustedAppUrl("https://localhost:8443/"));
        assertFalse(MainActivity.isTrustedAppUrl("http://127.0.0.1:8765/"));
        assertFalse(MainActivity.isTrustedAppUrl("https://user@localhost/"));
        assertFalse(MainActivity.isTrustedAppUrl("https://localhost.example.com/"));
        assertFalse(MainActivity.isTrustedAppUrl("not a URL"));
        assertFalse(MainActivity.isTrustedAppUrl(null));
    }

    @Test
    public void everyRouteOfTheExportIsItsOwnIndexHtml() {
        assertEquals("public/index.html", MainActivity.pageAsset("/"));
        assertEquals("public/index.html", MainActivity.pageAsset(""));
        assertEquals("public/orders/index.html", MainActivity.pageAsset("/orders/"));
        assertEquals("public/settings/update/index.html", MainActivity.pageAsset("/settings/update"));
        // Files are Capacitor's to serve.
        assertNull(MainActivity.pageAsset("/_next/static/chunks/app.js"));
        assertNull(MainActivity.pageAsset("/orders/index.txt"));
        // Nothing outside the export.
        assertNull(MainActivity.pageAsset("/../capacitor.config/"));
        assertNull(MainActivity.pageAsset("/a/../../b/"));
        assertNull(MainActivity.pageAsset("relative/"));
    }

    @Test
    public void theDataOfAPageIsFoundWhereTheExportWritesIt() {
        assertEquals("public/orders/__next.orders/__PAGE__.txt", MainActivity.payloadAsset("/orders/__next.orders.__PAGE__.txt"));
        assertEquals("public/settings/update/__next.settings/update/__PAGE__.txt", MainActivity.payloadAsset("/settings/update/__next.settings.update.__PAGE__.txt"));
        // Written as they are asked for.
        assertNull(MainActivity.payloadAsset("/__next.__PAGE__.txt"));
        assertNull(MainActivity.payloadAsset("/orders/__next._tree.txt"));
        assertNull(MainActivity.payloadAsset("/orders/index.txt"));
        assertNull(MainActivity.payloadAsset("/orders/"));
        assertNull(MainActivity.payloadAsset(null));
        // Nothing outside the export.
        assertNull(MainActivity.payloadAsset("/../__next.orders.__PAGE__.txt"));
        assertNull(MainActivity.payloadAsset("/orders/__next.orders...__PAGE__.txt"));
    }

    @Test
    public void runtimeInfoCarriesTheCiFeedOnlyWhenTheBuildHasOne() throws Exception {
        org.json.JSONObject release = new org.json.JSONObject(MainActivity.buildRuntimeInfo("3.2.0", true, "", ""));
        assertEquals("3.2.0", release.getString("version"));
        assertTrue(release.getBoolean("legacyUnmigrated"));
        assertFalse(release.has("update"));
        assertFalse(new org.json.JSONObject(MainActivity.buildRuntimeInfo("3.2.0", false, "update-feed.ci.invalid", "")).has("update"));
        org.json.JSONObject ci = new org.json.JSONObject(MainActivity.buildRuntimeInfo("3.2.0", false, "update-feed.ci.invalid", "K".repeat(43) + "="));
        assertEquals("https://update-feed.ci.invalid/stable.json", ci.getJSONObject("update").getString("feedUrl"));
        assertEquals("update-feed.ci.invalid", ci.getJSONObject("update").getString("apkHost"));
    }

    @Test
    public void retiredRuntimeFilesGoButTheOldDatabaseStays() throws IOException {
        File files = Files.createTempDirectory("files").toFile();
        File database = LegacyData.databaseFile(files);
        assertTrue(database.getParentFile().mkdirs());
        Files.write(database.toPath(), new byte[] {1, 2, 3});
        File updates = new File(files, "data/updates/v3.1.0/AffiliateReport-v3.1.0-arm64.apk");
        assertTrue(updates.getParentFile().mkdirs());
        Files.write(updates.toPath(), new byte[] {4});
        File python = new File(files, "chaquopy/AssetFinder/stdlib/os.py");
        assertTrue(python.getParentFile().mkdirs());
        Files.write(python.toPath(), new byte[] {5});
        File web = new File(files, "web/3.2.0/index.html");
        assertTrue(web.getParentFile().mkdirs());
        Files.write(web.toPath(), new byte[] {6});
        Files.write(new File(files, "android-local-token").toPath(), new byte[] {7});

        MainActivity.removeRetiredRuntimeFiles(files);

        assertFalse(new File(files, "chaquopy").exists());
        assertFalse(new File(files, "web").exists());
        assertFalse(new File(files, "android-local-token").exists());
        assertArrayEquals(new byte[] {1, 2, 3}, Files.readAllBytes(database.toPath()));
        assertTrue(updates.isFile());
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
    public void bridgeCallersMustBeTheAppOriginInTheMainFrame() {
        assertTrue(MainActivity.isTrustedBridgeCaller("https://localhost", true));
        assertFalse(MainActivity.isTrustedBridgeCaller("https://localhost", false));
        assertFalse(MainActivity.isTrustedBridgeCaller("https://example.com", true));
        // The origin of 3.2 and older is no longer the app.
        assertFalse(MainActivity.isTrustedBridgeCaller("http://127.0.0.1:8765", true));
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

    @Test
    public void onlyTheAppsOwnActionsAskForAPageAndNotWhenReopenedFromRecents() {
        assertEquals("samples", MainActivity.requestedPage(MainActivity.ACTION_OPEN_SAMPLES, 0x10000000)); // FLAG_ACTIVITY_NEW_TASK
        assertEquals("imports", MainActivity.requestedPage(MainActivity.ACTION_OPEN_IMPORTS, 0x10008000)); // and CLEAR_TASK
        assertEquals("", MainActivity.requestedPage(MainActivity.ACTION_OPEN_SAMPLES, 0x10100000)); // and LAUNCHED_FROM_HISTORY
        assertEquals("", MainActivity.requestedPage(MainActivity.ACTION_OPEN_IMPORTS, 0x10100000));
        assertEquals("", MainActivity.requestedPage("android.intent.action.MAIN", 0));
        assertEquals("", MainActivity.requestedPage("android.intent.action.VIEW", 0));
        assertEquals("", MainActivity.requestedPage(null, 0));
    }
}

