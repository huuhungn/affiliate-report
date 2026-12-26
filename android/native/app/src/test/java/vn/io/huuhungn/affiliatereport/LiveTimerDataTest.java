package vn.io.huuhungn.affiliatereport;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class LiveTimerDataTest {
    private static final long AT = 1_798_160_400_000L;

    private static String payload(long at, int samples, int unpinned) {
        return "{\"at\":" + at + ",\"minutes\":10,\"samples\":" + samples + ",\"unpinned\":" + unpinned + "}";
    }

    @Test
    public void saysHowManyAreInTheBagAndStillUnpinned() {
        LiveTimerData data = LiveTimerData.parse(payload(AT, 3, 2));
        assertEquals("Đang LIVE · chờ đủ 10 phút", data.countdownTitle());
        assertEquals("3 mẫu trong giỏ · 2 chưa ghim", data.countdownText());
        assertEquals("Đủ 10 phút", data.alertTitle());
        assertEquals("Còn 2/3 mẫu chưa ghim.", data.alertText());
        data = LiveTimerData.parse(payload(AT, 3, 0));
        assertEquals("3 mẫu trong giỏ · đã ghim đủ", data.countdownText());
        assertEquals("Đã ghim đủ 3 mẫu.", data.alertText());
    }

    @Test
    public void alertsOnlyForATimeThatHadItsAlarm() {
        LiveTimerData data = LiveTimerData.parse(payload(AT, 1, 1));
        assertEquals(LiveTimerData.Step.COUNT_DOWN, data.step(AT - 1, 0, 0));
        assertEquals(LiveTimerData.Step.COUNT_DOWN, data.step(AT - 1, AT, 0));
        // An inexact alarm that is late still rings; one that rang is only brought up to date.
        assertEquals(LiveTimerData.Step.LATE, data.step(AT + 1, AT, 0));
        assertEquals(LiveTimerData.Step.UPDATE_ALERT, data.step(AT + 1, 0, AT));
        // The app opens on a LIVE already past its time: nothing alerts.
        assertEquals(LiveTimerData.Step.NOTHING, data.step(AT, 0, 0));
        assertEquals(LiveTimerData.Step.NOTHING, data.step(AT + 1, AT - 60_000, AT - 60_000));
    }

    @Test
    public void refusesWhatIsNotAWholeBoundedPayload() {
        for (String raw : new String[] {
                null, "", "{", "[]", "{\"at\":1}",
                payload(0, 1, 0), payload(AT, 0, 0), payload(AT, 1, 2), payload(AT, 1, -1), payload(AT, 1001, 0),
                payload(AT, 1, 1).replace("10,", "0,"), payload(AT, 1, 1) + " ".repeat(LiveTimerData.MAX_PAYLOAD_CHARS),
                "[".repeat(LiveTimerData.MAX_PAYLOAD_CHARS),
        }) {
            assertNull(String.valueOf(raw), LiveTimerData.parse(raw));
        }
    }
}
