package vn.io.huuhungn.affiliatereport;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import java.util.Locale;

/**
 * The home screen widget. It only draws what the page last sent (HomeWidgetData); the system asks again every half hour,
 * which moves the day's label and the sample counts along while the app stays closed.
 */
public class HomeWidgetProvider extends AppWidgetProvider {
    private static final String PREFERENCES = "home-widget";
    private static final String PAYLOAD = "payload";
    /** Followed by a widget's id: the account code it is set to; absent for all accounts. */
    private static final String ACCOUNT = "account.";
    // The box holds 110dp at the smallest size, so text follows the system font size only this far. The day and month
    // labels share a narrow widget's width; the other lines have all of it.
    private static final float LABEL_SCALE = 1.1f;
    private static final float LINE_SCALE = 1.4f;
    /** With a larger font every line needs about 125dp; a lower widget gives up the product's name. */
    static final int ROOMY_DP = 130;
    /** The account's name takes a line more, so a widget of one account gives up the product's name up to this height. */
    static final int ACCOUNT_ROOMY_DP = ROOMY_DP + 15;

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        synchronized (HomeWidgetProvider.class) { // or figures read just before a sign-out could be drawn just after it
            draw(context, manager, ids);
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        onUpdate(context, manager, new int[] {id}); // resized: there may now be room for the product's name, or none
    }

    @Override
    public void onDeleted(Context context, int[] ids) {
        SharedPreferences.Editor editor = preferences(context).edit();
        for (int id : ids) editor.remove(ACCOUNT + id);
        editor.apply();
    }

    /** The account code a widget is set to, or null for all accounts. */
    static String choice(Context context, int id) {
        return preferences(context).getString(ACCOUNT + id, null);
    }

    /** From the settings screen; null is all accounts. Only codes are kept, which show nowhere without a payload. */
    static synchronized void choose(Context context, int id, String code) {
        SharedPreferences.Editor editor = preferences(context).edit();
        if (code == null) editor.remove(ACCOUNT + id);
        else editor.putString(ACCOUNT + id, code);
        editor.commit();
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager != null) draw(context, manager, new int[] {id});
    }

    /** What the page sent last, or null when signed out. */
    static HomeWidgetData stored(Context context) {
        return HomeWidgetData.parse(preferences(context).getString(PAYLOAD, null));
    }

    /** Draws every widget again with the phone's settings as they are now. */
    static synchronized void redraw(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return; // a device without home screen widgets
        draw(context, manager, manager.getAppWidgetIds(new ComponentName(context, HomeWidgetProvider.class)));
    }

    /** From the page: "" clears (sign-out), and a payload that cannot be read leaves the previous one. */
    static synchronized void save(Context context, String payload) {
        if (payload == null) return;
        SharedPreferences.Editor editor = preferences(context).edit();
        if (payload.isEmpty()) editor.remove(PAYLOAD);
        else if (HomeWidgetData.parse(payload) != null) editor.putString(PAYLOAD, payload);
        else return;
        editor.commit(); // off the main thread; cleared figures must not come back after a crash
        redraw(context);
    }

    /** The launcher reports the height in landscape as the smallest and the one in portrait as the largest; 0 is unknown. */
    private static void draw(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) {
            Bundle size = manager.getAppWidgetOptions(id);
            String chosen = choice(context, id);
            manager.updateAppWidget(id, new RemoteViews(
                    views(context, size.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT), chosen),
                    views(context, size.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT), chosen)));
        }
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    /** Opens the app on Samples: the widget's samples lines and the LIVE notification. */
    static PendingIntent openSamples(Context context) {
        Intent samples = new Intent(context, MainActivity.class)
                .setAction(MainActivity.ACTION_OPEN_SAMPLES)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(context, 0, samples, PendingIntent.FLAG_IMMUTABLE);
    }

    /** `chosen`: the account code the widget is set to, or null for all accounts. */
    static RemoteViews views(Context context, int heightDp, String chosen) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.home_widget);
        Intent open = new Intent(context, MainActivity.class)
                .setAction(Intent.ACTION_MAIN)
                .addCategory(Intent.CATEGORY_LAUNCHER)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        views.setOnClickPendingIntent(android.R.id.background,
                PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE));
        views.setOnClickPendingIntent(R.id.widget_samples, openSamples(context));
        float fontScale = context.getResources().getConfiguration().fontScale;

        HomeWidgetData data = stored(context);
        views.setViewVisibility(R.id.widget_open, data == null ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_content, data == null ? View.GONE : View.VISIBLE);
        text(views, R.id.widget_open, 14, fontScale, LINE_SCALE);
        if (data == null) return views;
        // Set to an account: its name, or that all accounts show because it is no longer there.
        String account = null;
        if (chosen != null) {
            HomeWidgetData.Account found = data.account(chosen);
            account = found == null ? context.getString(R.string.widget_all) : found.name;
            data = data.forAccount(chosen);
        }
        views.setViewVisibility(R.id.widget_account, account == null ? View.GONE : View.VISIBLE);
        if (account != null) {
            views.setTextViewText(R.id.widget_account, account);
            // A box of fixed height, as for the counts: Android 8+ sizes the name to it.
            views.setTextViewTextSize(R.id.widget_account, TypedValue.COMPLEX_UNIT_DIP, 10);
        }
        boolean tight = account != null && heightDp < ACCOUNT_ROOMY_DP;
        float lineScale = tight ? LABEL_SCALE : LINE_SCALE;
        text(views, R.id.widget_day_label, 12, fontScale, LABEL_SCALE);
        text(views, R.id.widget_month_label, 12, fontScale, LABEL_SCALE);
        // The counts and the amounts sit in boxes of fixed height, so they keep their size. Android 8+ sizes them itself
        // and ignores this; 10dp keeps the whole counts sentence on a narrow widget on Android 7.
        views.setTextViewTextSize(R.id.widget_counts, TypedValue.COMPLEX_UNIT_DIP, 10);
        text(views, R.id.widget_deadline, 12, fontScale, lineScale);
        text(views, R.id.widget_calm, 12, fontScale, lineScale);

        long now = System.currentTimeMillis();
        String dayLabel = data.dayLabel(now);
        views.setTextViewText(R.id.widget_day_label, dayLabel);
        amount(views, R.id.widget_day_amount, dayLabel, data.dayAmount);
        views.setTextViewText(R.id.widget_month_label, data.monthLabel());
        amount(views, R.id.widget_month_amount, data.monthLabel(), data.monthAmount);
        String race = data.raceLine(heightDp, account != null, fontScale, now);
        views.setViewVisibility(R.id.widget_race, race == null ? View.GONE : View.VISIBLE);
        if (race != null) {
            views.setTextViewText(R.id.widget_race, race);
            views.setContentDescription(R.id.widget_race, race.replaceAll("•+\\u00a0?₫?", "đã ẩn"));
            // As for the amounts: Android 7 would cut a long gap on a narrow widget without it.
            views.setTextViewTextSize(R.id.widget_race, TypedValue.COMPLEX_UNIT_DIP, Math.min(10f, 300f / race.length()));
        }

        HomeWidgetData.Sample nearest = data.nearest(now);
        int openSamples = nearest == null ? View.GONE : View.VISIBLE;
        views.setViewVisibility(R.id.widget_counts, openSamples);
        views.setViewVisibility(R.id.widget_sample, tight || fontScale > 1f && heightDp < ROOMY_DP ? View.GONE : openSamples);
        text(views, R.id.widget_sample, 13, fontScale, LINE_SCALE);
        views.setViewVisibility(R.id.widget_deadline, openSamples);
        views.setViewVisibility(R.id.widget_calm, nearest == null ? View.VISIBLE : View.GONE);
        if (nearest != null) {
            views.setTextViewText(R.id.widget_counts, data.counts(now));
            views.setTextViewText(R.id.widget_sample, nearest.name);
            views.setTextViewText(R.id.widget_deadline, HomeWidgetData.deadline(nearest.at));
        }
        return views;
    }

    /** `size` in sp at normal font size, drawn in dp so that the system font size cannot push it past `limit`. */
    private static void text(RemoteViews views, int id, float size, float fontScale, float limit) {
        views.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_DIP, size * Math.min(fontScale, limit));
    }

    private static void amount(RemoteViews views, int id, String label, String amount) {
        views.setTextViewText(id, amount);
        // "•••" is the page's hidden amount; a screen reader would spell the dots.
        views.setContentDescription(id, "Hoa hồng " + label.toLowerCase(Locale.ROOT) + ": "
                + (amount.startsWith("•") ? "đã ẩn" : amount));
        // Android 8+ sizes the text to its box and ignores this; Android 7 would cut a long amount without it (74dp on a narrow widget).
        views.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_DIP, Math.min(18f, 140f / amount.length()));
    }
}
