package vn.io.huuhungn.affiliatereport;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What the page sends for the home screen widget (web/src/lib/home-widget.ts), and the date and count rules applied each
 * time the widget is drawn: they change while the app stays closed. No Android classes, so it runs in plain JVM tests.
 */
final class HomeWidgetData {
    static final int MAX_PAYLOAD_CHARS = 64 * 1024;
    /** Mirrors WIDGET_SAMPLES in home-widget.ts. */
    static final int MAX_SAMPLES = 100;
    private static final int MAX_AMOUNT_CHARS = 40;
    private static final TimeZone VIETNAM = TimeZone.getTimeZone("Asia/Ho_Chi_Minh");
    private static final long DAY_MS = 86_400_000L;

    /** An open sample: its deadline, and when it can no longer be posted. */
    static final class Sample {
        final String name;
        final long at;
        final long until;

        Sample(String name, long at, long until) {
            this.name = name;
            this.at = at;
            this.until = until;
        }
    }

    /** The Vietnam day (yyyy-MM-dd) the day's amount belongs to. */
    final String day;
    final String dayAmount;
    final String monthAmount;
    private final int redDays;
    private final List<Sample> samples;

    private HomeWidgetData(String day, String dayAmount, String monthAmount, int redDays, List<Sample> samples) {
        this.day = day;
        this.dayAmount = dayAmount;
        this.monthAmount = monthAmount;
        this.redDays = redDays;
        this.samples = samples;
    }

    /** Null for anything that is not a whole, bounded payload. */
    static HomeWidgetData parse(String payload) {
        if (payload == null || payload.length() > MAX_PAYLOAD_CHARS) return null;
        try {
            JSONObject json = new JSONObject(payload);
            String day = json.getString("day");
            String dayAmount = json.getString("dayAmount");
            String monthAmount = json.getString("monthAmount");
            JSONArray list = json.getJSONArray("samples");
            if (!day.matches("\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])")
                    || !isAmount(dayAmount) || !isAmount(monthAmount) || list.length() > MAX_SAMPLES) return null;
            List<Sample> samples = new ArrayList<>();
            for (int index = 0; index < list.length(); index++) {
                JSONObject sample = list.getJSONObject(index);
                samples.add(new Sample(sample.getString("name"), sample.getLong("at"), sample.getLong("until")));
            }
            return new HomeWidgetData(day, dayAmount, monthAmount, json.getInt("redDays"), samples);
        } catch (JSONException | StackOverflowError unreadable) { // the parser recurses once per nested bracket
            return null;
        }
    }

    private static boolean isAmount(String amount) {
        return !amount.isEmpty() && amount.length() <= MAX_AMOUNT_CHARS;
    }

    /** "Hôm nay" only while it is still that day in Vietnam, so an old figure never passes for today's. */
    String dayLabel(long now) {
        return day.equals(format("yyyy-MM-dd", now)) ? "Hôm nay" : "Ngày " + day.substring(8) + "/" + day.substring(5, 7);
    }

    String monthLabel() {
        return "Tháng " + Integer.parseInt(day.substring(5, 7));
    }

    /** The open sample with the nearest deadline that can still be posted (the list comes sorted), or null. */
    Sample nearest(long now) {
        for (Sample sample : samples) {
            if (sample.until > now) return sample;
        }
        return null;
    }

    /** web/src/lib/samples.ts's rules: overdue from the deadline on, "soon" within redDays calendar days. */
    String counts(long now) {
        int overdue = 0;
        int soon = 0;
        for (Sample sample : samples) {
            if (sample.until <= now) continue;
            if (sample.at <= now) overdue++;
            else if (calendarDay(sample.at) - calendarDay(now) <= redDays) soon++;
        }
        return overdue + " mẫu quá hạn · " + soon + " còn ≤ " + redDays + " ngày";
    }

    static String deadline(long at) {
        return "Hạn " + format("HH:mm · dd/MM", at);
    }

    private static long calendarDay(long ms) {
        return Math.floorDiv(ms + VIETNAM.getOffset(ms), DAY_MS);
    }

    private static String format(String pattern, long ms) {
        SimpleDateFormat format = new SimpleDateFormat(pattern, Locale.ROOT);
        format.setTimeZone(VIETNAM);
        return format.format(new Date(ms));
    }
}
