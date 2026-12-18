package vn.io.huuhungn.affiliatereport;

import android.database.Cursor;
import android.database.DatabaseErrorHandler;
import android.database.sqlite.SQLiteDatabase;
import android.util.Log;

import java.io.File;
import java.util.HashSet;
import java.util.Set;

/**
 * The SQLite database of the v2.x local mode, looked at read-only: the rule of affiliate_report/legacy_data.py.
 *
 * Versions up to 3.2 ran a Python server that kept it at files/data/affiliate_report.db. Only v3.1.0 can move its data to
 * the cloud, and uninstalling the app deletes it, so the page asks not to uninstall while it holds data. This class never
 * writes, moves or deletes the file.
 */
final class LegacyData {
    // Written next to the database by v3.0 and v3.1 once a verified cloud migration froze it read-only.
    static final String FROZEN_MARKER = "legacy-frozen.json";
    // Android's default handler deletes a database it finds corrupt, even one opened read-only. This one keeps the
    // file: the open then fails, and the catch below counts it as unmigrated.
    static final DatabaseErrorHandler KEEP_CORRUPT_FILE = corrupt -> { };
    // The tables v3.0 and v3.1 offered to move to the cloud when any of them had a row.
    static final String[] DATA_TABLES = {"accounts", "import_batches", "sample_tasks", "monthly_targets"};

    private LegacyData() {
    }

    static File databaseFile(File filesDir) {
        return new File(new File(filesDir, "data"), "affiliate_report.db");
    }

    /** Whether the old database holds data that was never moved to the cloud. Never throws. */
    static boolean isUnmigrated(File database) {
        try {
            if (!database.isFile() || new File(database.getParentFile(), FROZEN_MARKER).exists() || database.length() == 0) {
                return false;
            }
            // OPEN_READONLY: no schema upgrade, no journal rollback, no write. NO_LOCALIZED_COLLATORS: Android would
            // otherwise create its android_metadata table.
            try (SQLiteDatabase db = SQLiteDatabase.openDatabase(
                    database.getPath(),
                    null,
                    SQLiteDatabase.OPEN_READONLY | SQLiteDatabase.NO_LOCALIZED_COLLATORS,
                    KEEP_CORRUPT_FILE
            )) {
                Set<String> tables = new HashSet<>();
                try (Cursor names = db.rawQuery("SELECT name FROM sqlite_master WHERE type = 'table'", null)) {
                    while (names.moveToNext()) tables.add(names.getString(0));
                }
                for (String table : DATA_TABLES) {
                    if (!tables.contains(table)) continue;
                    try (Cursor row = db.rawQuery("SELECT EXISTS (SELECT 1 FROM \"" + table + "\")", null)) {
                        if (row.moveToFirst() && row.getInt(0) != 0) return true;
                    }
                }
                return false;
            }
        } catch (Exception | LinkageError error) {
            // A file that is there but cannot be read (corrupt, locked) may still hold data: keeping the notice is safe.
            Log.w("AffiliateReport", "Could not read the old database, so it counts as not moved to the cloud", error);
            return true;
        }
    }
}
