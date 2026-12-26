package vn.io.huuhungn.affiliatereport;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * What the page sends for the running LIVE (web/src/lib/sample-live.ts): when the sample added last has had its minutes in
 * the bag, and how many are in it and still unpinned. No names: it shows on the lock screen. No Android classes, so it runs
 * in plain JVM tests.
 */
final class LiveTimerData {
    static final int MAX_PAYLOAD_CHARS = 200;

    /** What a payload asks for, given the alarm that is waiting and the one that already rang (0 = none). */
    enum Step {
        /** Not there yet: show the countdown and set the alarm. */
        COUNT_DOWN,
        /** The time passed but the alarm has not rung (an inexact one is late): leave it to ring. */
        LATE,
        /** It rang already: only the counts may have changed. */
        UPDATE_ALERT,
        /** Passed without an alarm (the app was closed or the phone restarted): never alert after the fact. */
        NOTHING
    }

    final long at;
    final int minutes;
    final int samples;
    final int unpinned;

    private LiveTimerData(long at, int minutes, int samples, int unpinned) {
        this.at = at;
        this.minutes = minutes;
        this.samples = samples;
        this.unpinned = unpinned;
    }

    /** Null for anything that is not a whole, bounded payload. */
    static LiveTimerData parse(String payload) {
        if (payload == null || payload.length() > MAX_PAYLOAD_CHARS) return null;
        try {
            JSONObject json = new JSONObject(payload);
            LiveTimerData data = new LiveTimerData(json.getLong("at"), json.getInt("minutes"), json.getInt("samples"), json.getInt("unpinned"));
            boolean whole = data.at > 0 && data.minutes > 0 && data.minutes <= 600
                    && data.samples > 0 && data.samples <= 1000 && data.unpinned >= 0 && data.unpinned <= data.samples;
            return whole ? data : null;
        } catch (JSONException | StackOverflowError unreadable) { // the parser recurses once per nested bracket
            return null;
        }
    }

    Step step(long now, long armed, long rang) {
        if (at > now) return Step.COUNT_DOWN;
        if (at == armed) return Step.LATE;
        return at == rang ? Step.UPDATE_ALERT : Step.NOTHING;
    }

    String countdownTitle() {
        return "Đang LIVE · chờ đủ " + minutes + " phút";
    }

    String countdownText() {
        return samples + " mẫu trong giỏ · " + (unpinned == 0 ? "đã ghim đủ" : unpinned + " chưa ghim");
    }

    String alertTitle() {
        return "Đủ " + minutes + " phút";
    }

    String alertText() {
        return unpinned == 0 ? "Đã ghim đủ " + samples + " mẫu." : "Còn " + unpinned + "/" + samples + " mẫu chưa ghim.";
    }
}
