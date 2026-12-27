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
    /** Mirrors WIDGET_ACCOUNTS in home-widget.ts. */
    static final int MAX_ACCOUNTS = 100;
    private static final int MAX_AMOUNT_CHARS = 40;
    private static final int MAX_RACE_CHARS = 80;
    private static final int MAX_CODE_CHARS = 64;
    private static final int MAX_NAME_CHARS = 200;
    private static final TimeZone VIETNAM = TimeZone.getTimeZone("Asia/Ho_Chi_Minh");
    private static final long DAY_MS = 86_400_000L;

    /** An open sample: its deadline, and when it can no longer be posted. */
    static final class Sample {
        final String name;
        final long at;
        final long until;
        /** The code of the account it belongs to; "" in a payload from before widgets had one. */
        final String account;

        Sample(String name, long at, long until, String account) {
            this.name = name;
            this.at = at;
            this.until = until;
            this.account = account;
        }
    }

    /** What a widget set to one account shows, and what the settings screen lists. */
    static final class Account {
        final String code;
        final String name;
        final String day;
        final String dayAmount;
        final String monthAmount;
        /** The line about the best month; "" when there is none. */
        final String race;

        Account(String code, String name, String day, String dayAmount, String monthAmount, String race) {
            this.code = code;
            this.name = name;
            this.day = day;
            this.dayAmount = dayAmount;
            this.monthAmount = monthAmount;
            this.race = race;
        }
    }

    /** The Vietnam day (yyyy-MM-dd) the day's amount belongs to. */
    final String day;
    final String dayAmount;
    final String monthAmount;
    private final String race;
    private final int redDays;
    private final List<Sample> samples;
    final List<Account> accounts;

    private HomeWidgetData(String day, String dayAmount, String monthAmount, String race, int redDays, List<Sample> samples, List<Account> accounts) {
        this.day = day;
        this.dayAmount = dayAmount;
        this.monthAmount = monthAmount;
        this.race = race;
        this.redDays = redDays;
        this.samples = samples;
        this.accounts = accounts;
    }

    /** The account with this code, or null: removed, archived, or not sent by an older version. */
    Account account(String code) {
        for (Account account : accounts) {
            if (account.code.equals(code)) return account;
        }
        return null;
    }

    /** The figures and samples of one account; of all of them when there is no such account. */
    HomeWidgetData forAccount(String code) {
        Account account = account(code);
        if (account == null) return this;
        List<Sample> own = new ArrayList<>();
        for (Sample sample : samples) {
            if (sample.account.equals(account.code)) own.add(sample);
        }
        return new HomeWidgetData(account.day, account.dayAmount, account.monthAmount, account.race, redDays, own, accounts);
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
            if (!isDay(day) || !isAmount(dayAmount) || !isAmount(monthAmount) || list.length() > MAX_SAMPLES) return null;
            List<Sample> samples = new ArrayList<>();
            for (int index = 0; index < list.length(); index++) {
                JSONObject sample = list.getJSONObject(index);
                samples.add(new Sample(sample.getString("name"), sample.getLong("at"), sample.getLong("until"), sample.optString("account")));
            }
            List<Account> accounts = new ArrayList<>();
            if (json.has("accounts")) { // a payload kept from before the widgets had accounts has none
                JSONArray sent = json.getJSONArray("accounts");
                if (sent.length() > MAX_ACCOUNTS) return null;
                for (int index = 0; index < sent.length(); index++) {
                    JSONObject item = sent.getJSONObject(index);
                    Account account = new Account(item.getString("code"), item.getString("name"), item.getString("day"),
                            item.getString("dayAmount"), item.getString("monthAmount"), raceOf(item));
                    if (account.code.isEmpty() || account.code.length() > MAX_CODE_CHARS
                            || account.name.isEmpty() || account.name.length() > MAX_NAME_CHARS
                            || !isDay(account.day) || !isAmount(account.dayAmount) || !isAmount(account.monthAmount)) return null;
                    accounts.add(account);
                }
            }
            return new HomeWidgetData(day, dayAmount, monthAmount, raceOf(json), json.getInt("redDays"), samples, accounts);
        } catch (JSONException | StackOverflowError unreadable) { // the parser recurses once per nested bracket
            return null;
        }
    }

    /** Optional, and never a reason to refuse the payload: an older page sends none. */
    private static String raceOf(JSONObject json) {
        String race = json.isNull("race") ? "" : json.optString("race");
        return race.length() <= MAX_RACE_CHARS ? race : "";
    }

    private static boolean isDay(String day) {
        return day.matches("\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])");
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

    /**
     * The line about the best month, or null: there is none, or it would push the samples lines out. It takes a line, so
     * it needs a tall widget (taller still with a larger font), or, at the normal font size, one for all accounts with no
     * sample left to return.
     */
    String raceLine(int heightDp, boolean accountShown, float fontScale, long now) {
        int needed = (accountShown ? HomeWidgetProvider.ACCOUNT_ROOMY_DP : HomeWidgetProvider.ROOMY_DP) + (fontScale > 1f ? 15 : 0);
        boolean fits = heightDp >= needed || !accountShown && fontScale <= 1f && nearest(now) == null;
        return fits && !race.isEmpty() ? race : null;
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
