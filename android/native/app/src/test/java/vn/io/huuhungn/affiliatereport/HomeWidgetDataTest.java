package vn.io.huuhungn.affiliatereport;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import java.time.OffsetDateTime;
import java.util.Collections;
import java.util.TimeZone;
import org.junit.Test;

public class HomeWidgetDataTest {
    private static final long DAY_MS = 86_400_000L;
    /** 08:00 on 25 December 2026 in Vietnam. */
    private static final long NOW = at("2026-12-25T08:00:00+07:00");

    private static long at(String time) {
        return OffsetDateTime.parse(time).toInstant().toEpochMilli();
    }

    private static String sample(String name, String deadline) {
        return "{\"name\":\"" + name + "\",\"at\":" + at(deadline) + ",\"until\":" + (at(deadline) + 28 * DAY_MS) + "}";
    }

    private static String payload(String... samples) {
        return "{\"day\":\"2026-12-25\",\"dayAmount\":\"1.000 ₫\",\"monthAmount\":\"9.000 ₫\",\"redDays\":3,\"samples\":["
                + String.join(",", samples) + "]}";
    }

    @Test
    public void theDayIsTodayOnlyOnThatVietnamDayWhateverTheDeviceZone() {
        HomeWidgetData data = HomeWidgetData.parse(payload());
        TimeZone zone = TimeZone.getDefault();
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("America/Los_Angeles"));
            assertEquals("Hôm nay", data.dayLabel(at("2026-12-25T00:00:00+07:00")));
            assertEquals("Hôm nay", data.dayLabel(at("2026-12-25T23:59:59+07:00")));
            assertEquals("Ngày 25/12", data.dayLabel(at("2026-12-26T00:00:00+07:00")));
            assertEquals("Tháng 12", data.monthLabel());
            assertEquals("Hạn 12:33 · 27/12", HomeWidgetData.deadline(at("2026-12-27T12:33:00+07:00")));
        } finally {
            TimeZone.setDefault(zone);
        }
    }

    @Test
    public void countsOverdueAndDueWithinThreeCalendarDaysAtTheTimeOfDrawing() {
        HomeWidgetData data = HomeWidgetData.parse(payload(
                sample("late", "2026-12-24T09:00:00+07:00"),
                sample("now", "2026-12-25T08:00:00+07:00"),
                sample("third day", "2026-12-28T23:59:00+07:00"),
                sample("fourth day", "2026-12-29T00:00:00+07:00")));
        assertEquals("2 mẫu quá hạn · 1 còn ≤ 3 ngày", data.counts(NOW));
        assertEquals("late", data.nearest(NOW).name);
        // The next day, with the app still closed.
        assertEquals("2 mẫu quá hạn · 2 còn ≤ 3 ngày", data.counts(NOW + DAY_MS));
    }

    @Test
    public void aSamplePastItsLateWindowNoLongerCounts() {
        HomeWidgetData data = HomeWidgetData.parse(payload(sample("old", "2026-11-27T09:00:00+07:00")));
        assertEquals("old", data.nearest(NOW).name);
        assertNull(data.nearest(NOW + 2 * DAY_MS));
        assertEquals("0 mẫu quá hạn · 0 còn ≤ 3 ngày", data.counts(NOW + 2 * DAY_MS));
    }

    @Test
    public void refusesWhatIsNotAWholeBoundedPayload() {
        assertNotNull(HomeWidgetData.parse(payload()));
        for (String bad : new String[] {
                null, "", "not json", "[]", "{}",
                payload().replace("2026-12-25", "25/12"),
                payload().replace("\"1.000 ₫\"", "\"\""),
                payload().replace("9.000 ₫", String.join("", Collections.nCopies(41, "9"))),
                payload("{\"name\":\"x\",\"at\":\"soon\",\"until\":1}"),
                payload(Collections.nCopies(HomeWidgetData.MAX_SAMPLES + 1, sample("x", "2026-12-26T09:00:00+07:00"))
                        .toArray(new String[0])),
                payload() + String.join("", Collections.nCopies(HomeWidgetData.MAX_PAYLOAD_CHARS, " "))
        }) {
            assertNull(bad, HomeWidgetData.parse(bad));
        }
    }

    private static String accountSample(String name, String deadline, String account) {
        return sample(name, deadline).replace("}", ",\"account\":\"" + account + "\"}");
    }

    private static String account(String code, String name, String day, String amount) {
        return "{\"code\":\"" + code + "\",\"name\":\"" + name + "\",\"day\":\"" + day + "\",\"dayAmount\":\"" + amount
                + "\",\"monthAmount\":\"" + amount + "0\"}";
    }

    private static String withAccounts(String samples, String accounts) {
        return payload(samples).replace("]}", "],\"accounts\":[" + accounts + "]}");
    }

    @Test
    public void aWidgetOfOneAccountShowsItsAmountsDayAndSamplesOnly() {
        HomeWidgetData all = HomeWidgetData.parse(withAccounts(
                accountSample("of a", "2026-12-24T09:00:00+07:00", "A") + "," + accountSample("of b", "2026-12-26T09:00:00+07:00", "B"),
                account("A", "Một", "2026-12-25", "5") + "," + account("B", "Hai", "2026-12-23", "7") + "," + account("C", "Ba", "2026-12-25", "0")));
        HomeWidgetData b = all.forAccount("B");
        assertEquals("Hai", all.account("B").name);
        assertEquals("7", b.dayAmount);
        assertEquals("70", b.monthAmount);
        assertEquals("Ngày 23/12", b.dayLabel(NOW));
        assertEquals("of b", b.nearest(NOW).name);
        assertEquals("0 mẫu quá hạn · 1 còn ≤ 3 ngày", b.counts(NOW));
        assertNull(all.forAccount("C").nearest(NOW));
        // Removed or archived: all accounts again.
        assertNull(all.account("GONE"));
        assertEquals("1.000 ₫", all.forAccount("GONE").dayAmount);
        assertEquals("of a", all.forAccount("GONE").nearest(NOW).name);
    }

    @Test
    public void aPayloadKeptFromBeforeAccountsStillReads() {
        HomeWidgetData data = HomeWidgetData.parse(payload(sample("old", "2026-12-24T09:00:00+07:00")));
        assertEquals("old", data.nearest(NOW).name);
        assertEquals(0, data.accounts.size());
        assertNull(data.account("A"));
    }

    @Test
    public void refusesAccountsThatAreNotWholeOrBounded() {
        String one = account("A", "Một", "2026-12-25", "5");
        for (String accounts : new String[] {
                "1", "{}", account("", "Một", "2026-12-25", "5"), account("A", "", "2026-12-25", "5"),
                account("A", "Một", "25/12", "5"), account("A", "n".repeat(201), "2026-12-25", "5"),
                String.join(",", Collections.nCopies(HomeWidgetData.MAX_ACCOUNTS + 1, one)),
        }) {
            assertNull(accounts, HomeWidgetData.parse(withAccounts("", accounts)));
        }
        assertNull(HomeWidgetData.parse(payload().replace("]}", "],\"accounts\":1}")));
        assertNotNull(HomeWidgetData.parse(withAccounts("", String.join(",", Collections.nCopies(HomeWidgetData.MAX_ACCOUNTS, one)))));
    }

    private static String raced(String race, String samples) {
        return payload(samples).replace("\"redDays\"", "\"race\":" + race + ",\"redDays\"");
    }

    @Test
    public void theRaceLineIsReadAndAnythingElseJustLeavesItOut() {
        String line = "24/12: hơn T11 5.000 ₫";
        assertEquals(line, HomeWidgetData.parse(raced("\"" + line + "\"", "")).raceLine(HomeWidgetProvider.ROOMY_DP, false, 1f, NOW));
        // A payload from before the line, and one that sends something odd: everything else still draws.
        for (String payload : new String[] {payload(), raced("null", ""), raced("\"\"", ""), raced("\"" + "x".repeat(81) + "\"", "")}) {
            HomeWidgetData data = HomeWidgetData.parse(payload);
            assertEquals("1.000 ₫", data.dayAmount);
            assertNull(payload, data.raceLine(200, false, 1f, NOW));
        }
    }

    @Test
    public void theRaceLineShowsOnlyWhereItPushesNothingOut() {
        String open = sample("open", "2026-12-24T09:00:00+07:00");
        HomeWidgetData data = HomeWidgetData.parse(raced("\"r\"", open));
        assertNull(data.raceLine(HomeWidgetProvider.ROOMY_DP - 1, false, 1f, NOW));
        assertEquals("r", data.raceLine(HomeWidgetProvider.ROOMY_DP, false, 1f, NOW));
        // A larger font makes every line taller.
        assertNull(data.raceLine(HomeWidgetProvider.ROOMY_DP + 14, false, 1.3f, NOW));
        assertEquals("r", data.raceLine(HomeWidgetProvider.ROOMY_DP + 15, false, 1.3f, NOW));
        // The account's name takes a line of its own.
        assertNull(data.raceLine(HomeWidgetProvider.ROOMY_DP + 14, true, 1f, NOW));
        assertEquals("r", data.raceLine(HomeWidgetProvider.ROOMY_DP + 15, true, 1f, NOW));
        // With no sample left to return there is room even on the lowest widget.
        assertEquals("r", HomeWidgetData.parse(raced("\"r\"", "")).raceLine(110, false, 1f, NOW));
        assertNull(HomeWidgetData.parse(raced("\"r\"", "")).raceLine(110, false, 1.3f, NOW));
        assertNull(HomeWidgetData.parse(raced("\"r\"", "")).raceLine(110, true, 1f, NOW));
    }

    @Test
    public void aWidgetOfOneAccountShowsThatAccountsRace() {
        String own = account("A", "Một", "2026-12-25", "5").replace("}", ",\"race\":\"of a\"}");
        String none = account("B", "Hai", "2026-12-25", "5");
        HomeWidgetData all = HomeWidgetData.parse(withAccounts("", own + "," + none)
                .replace("\"redDays\"", "\"race\":\"of all\",\"redDays\""));
        assertEquals("of all", all.raceLine(200, false, 1f, NOW));
        assertEquals("of a", all.forAccount("A").raceLine(200, true, 1f, NOW));
        assertNull(all.forAccount("B").raceLine(200, true, 1f, NOW));
    }
}
