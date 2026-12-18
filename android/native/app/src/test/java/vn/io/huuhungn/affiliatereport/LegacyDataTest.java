package vn.io.huuhungn.affiliatereport;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;

import org.junit.Test;

// Android's SQLite does not run in a JVM test: the emulator smoke opens a real database (scripts/ci/android_runtime_smoke.py).
public final class LegacyDataTest {
    @Test
    public void theDatabaseIsWhereThePythonRuntimeKeptIt() {
        assertEquals(new File("/files/data/affiliate_report.db"), LegacyData.databaseFile(new File("/files")));
    }

    @Test
    public void noFileAnEmptyFileOrAFrozenMigrationIsNothingToMove() throws IOException {
        File files = Files.createTempDirectory("files").toFile();
        File database = LegacyData.databaseFile(files);
        assertFalse(LegacyData.isUnmigrated(database));
        assertFalse(LegacyData.isUnmigrated(files));
        assertTrue(database.getParentFile().mkdirs());
        Files.write(database.toPath(), new byte[0]);
        assertFalse(LegacyData.isUnmigrated(database));
        Files.write(database.toPath(), new byte[] {1, 2, 3});
        Files.write(new File(database.getParentFile(), LegacyData.FROZEN_MARKER).toPath(), new byte[] {'{', '}'});
        assertFalse(LegacyData.isUnmigrated(database));
        assertArrayEquals(new byte[] {1, 2, 3}, Files.readAllBytes(database.toPath()));
    }
}
