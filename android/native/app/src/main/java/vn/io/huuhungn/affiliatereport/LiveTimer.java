package vn.io.huuhungn.affiliatereport;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;

/**
 * The running LIVE outside the app: an ongoing countdown in the notification shade and one alert when it ends
 * (LiveTimerData). No service: the system chronometer counts and an alarm rings. A restart of the phone drops both;
 * opening the app before the time brings them back.
 */
public class LiveTimer extends BroadcastReceiver {
    /** web/src/lib/reminders.ts leaves notifications with this tag alone. */
    static final String TAG = "live-timer";
    private static final int COUNTDOWN = 1;
    private static final int ALERT = 2;
    private static final String COUNTDOWN_CHANNEL = "live-countdown";
    private static final String ALERT_CHANNEL = "live-ready";
    private static final String PREFERENCES = "live-timer";
    private static final String PAYLOAD = "payload";
    /** The time the waiting alarm is set for, and the one that already rang. */
    private static final String ARMED = "armed";
    private static final String RANG = "rang";

    /** From the page: "" ends it, and a payload that cannot be read changes nothing. */
    static synchronized void apply(Context context, String payload) {
        if (payload == null) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        SharedPreferences preferences = preferences(context);
        LiveTimerData data = LiveTimerData.parse(payload);
        if (data == null) {
            if (!payload.isEmpty()) return;
            alarms.cancel(alarm(context));
            manager.cancel(TAG, COUNTDOWN);
            manager.cancel(TAG, ALERT);
            preferences.edit().clear().commit();
            return;
        }
        long now = System.currentTimeMillis();
        SharedPreferences.Editor editor = preferences.edit().putString(PAYLOAD, payload);
        switch (data.step(now, preferences.getLong(ARMED, 0), preferences.getLong(RANG, 0))) {
            case COUNT_DOWN:
                editor.putLong(ARMED, data.at).remove(RANG).commit();
                ring(context, alarms, data.at);
                manager.cancel(TAG, ALERT); // a sample added after the alert starts the wait again
                countDown(context, manager, data, now);
                break;
            case LATE:
                editor.commit();
                manager.cancel(TAG, COUNTDOWN); // Android 7 has no timeout and would count below zero
                break;
            case UPDATE_ALERT:
                editor.commit();
                if (showing(manager)) alert(context, manager, data); // one swiped away stays away
                break;
            default:
                editor.remove(ARMED).commit();
                alarms.cancel(alarm(context));
                manager.cancel(TAG, COUNTDOWN);
                manager.cancel(TAG, ALERT);
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        synchronized (LiveTimer.class) {
            SharedPreferences preferences = preferences(context);
            LiveTimerData data = LiveTimerData.parse(preferences.getString(PAYLOAD, null));
            if (data == null || data.at != preferences.getLong(ARMED, 0)) return;
            preferences.edit().remove(ARMED).putLong(RANG, data.at).commit();
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            manager.cancel(TAG, COUNTDOWN);
            alert(context, manager, data);
        }
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    private static PendingIntent alarm(Context context) {
        return PendingIntent.getBroadcast(context, 0, new Intent(context, LiveTimer.class),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /**
     * Exact where that asks the user for nothing: before Android 12, and from 13 with USE_EXACT_ALARM. Android 12 gets an
     * inexact alarm, which may ring minutes late; a user is never sent to settings.
     */
    private static void ring(Context context, AlarmManager alarms, long at) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()) {
            alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm(context));
        } else {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm(context));
        }
    }

    private static void countDown(Context context, NotificationManager manager, LiveTimerData data, long now) {
        NotificationCompat.Builder builder = builder(context, manager, COUNTDOWN_CHANNEL, "Đếm giờ LIVE", NotificationManager.IMPORTANCE_LOW)
                .setContentTitle(data.countdownTitle())
                .setContentText(data.countdownText())
                .setOngoing(true)
                .setUsesChronometer(true)
                .setChronometerCountDown(true)
                .setWhen(data.at)
                .setShowWhen(true)
                .setTimeoutAfter(data.at - now); // Android 8+: gone at zero instead of counting below it
        // Without the notification permission Android drops it; the LIVE is timed on the page all the same.
        manager.notify(TAG, COUNTDOWN, builder.build());
    }

    private static void alert(Context context, NotificationManager manager, LiveTimerData data) {
        NotificationCompat.Builder builder = builder(context, manager, ALERT_CHANNEL, "LIVE đủ thời gian", NotificationManager.IMPORTANCE_HIGH)
                .setContentTitle(data.alertTitle())
                .setContentText(data.alertText())
                .setPriority(NotificationCompat.PRIORITY_HIGH) // Android 7 has no channels
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setAutoCancel(true);
        manager.notify(TAG, ALERT, builder.build());
    }

    private static NotificationCompat.Builder builder(Context context, NotificationManager manager, String channel, String name, int importance) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(new NotificationChannel(channel, name, importance));
        }
        return new NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_stat_sample)
                .setContentIntent(HomeWidgetProvider.openSamples(context))
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC) // counts only, nothing to hide on the lock screen
                .setOnlyAlertOnce(true);
    }

    private static boolean showing(NotificationManager manager) {
        for (StatusBarNotification shown : manager.getActiveNotifications()) {
            if (shown.getId() == ALERT && TAG.equals(shown.getTag())) return true;
        }
        return false;
    }
}
