package vn.io.huuhungn.affiliatereport;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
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

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        synchronized (HomeWidgetProvider.class) { // or figures read just before a sign-out could be drawn just after it
            manager.updateAppWidget(ids, views(context));
        }
    }

    /** From the page: "" clears (sign-out), and a payload that cannot be read leaves the previous one. */
    static synchronized void save(Context context, String payload) {
        if (payload == null) return;
        SharedPreferences.Editor editor = preferences(context).edit();
        if (payload.isEmpty()) editor.remove(PAYLOAD);
        else if (HomeWidgetData.parse(payload) != null) editor.putString(PAYLOAD, payload);
        else return;
        editor.commit(); // off the main thread; cleared figures must not come back after a crash
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return; // a device without home screen widgets
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, HomeWidgetProvider.class));
        if (ids.length > 0) manager.updateAppWidget(ids, views(context));
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    static RemoteViews views(Context context) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.home_widget);
        Intent open = new Intent(context, MainActivity.class)
                .setAction(Intent.ACTION_MAIN)
                .addCategory(Intent.CATEGORY_LAUNCHER)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        views.setOnClickPendingIntent(android.R.id.background,
                PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE));

        HomeWidgetData data = HomeWidgetData.parse(preferences(context).getString(PAYLOAD, null));
        views.setViewVisibility(R.id.widget_open, data == null ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_content, data == null ? View.GONE : View.VISIBLE);
        if (data == null) return views;

        long now = System.currentTimeMillis();
        String dayLabel = data.dayLabel(now);
        views.setTextViewText(R.id.widget_day_label, dayLabel);
        amount(views, R.id.widget_day_amount, dayLabel, data.dayAmount);
        views.setTextViewText(R.id.widget_month_label, data.monthLabel());
        amount(views, R.id.widget_month_amount, data.monthLabel(), data.monthAmount);

        HomeWidgetData.Sample nearest = data.nearest(now);
        int openSamples = nearest == null ? View.GONE : View.VISIBLE;
        views.setViewVisibility(R.id.widget_counts, openSamples);
        views.setViewVisibility(R.id.widget_sample, openSamples);
        views.setViewVisibility(R.id.widget_deadline, openSamples);
        views.setViewVisibility(R.id.widget_calm, nearest == null ? View.VISIBLE : View.GONE);
        if (nearest != null) {
            views.setTextViewText(R.id.widget_counts, data.counts(now));
            views.setTextViewText(R.id.widget_sample, nearest.name);
            views.setTextViewText(R.id.widget_deadline, HomeWidgetData.deadline(nearest.at));
        }
        return views;
    }

    private static void amount(RemoteViews views, int id, String label, String amount) {
        views.setTextViewText(id, amount);
        // "•••" is the page's hidden amount; a screen reader would spell the dots.
        views.setContentDescription(id, "Hoa hồng " + label.toLowerCase(Locale.ROOT) + ": "
                + (amount.startsWith("•") ? "đã ẩn" : amount));
        // Android 8+ sizes the text to its box and ignores this; Android 7 would cut a long amount without it (74dp on a narrow widget).
        views.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_SP, Math.min(18f, 140f / amount.length()));
    }
}
