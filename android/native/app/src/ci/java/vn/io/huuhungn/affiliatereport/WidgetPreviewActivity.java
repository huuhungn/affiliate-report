package vn.io.huuhungn.affiliatereport;

import android.app.Activity;
import android.appwidget.AppWidgetHost;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.graphics.Rect;
import android.os.Bundle;
import android.text.Layout;
import android.util.TypedValue;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * CI only: the provider's own RemoteViews at the 4x2, the narrowest and a taller size, so the emulator smoke can read and
 * photograph them without a launcher. RemoteViews.apply enforces the allowed view classes, as a launcher does, and a tap
 * fires the widget's own PendingIntent. The first line reports the font scale and every line of text that does not fit.
 * With `--ez bind true` it also makes a real widget id, for the settings screen; `--ei widget <id>` draws what that one
 * is set to.
 */
public class WidgetPreviewActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setFitsSystemWindows(true);
        page.setBackgroundColor(0xFF7F8785);
        TextView report = new TextView(this);
        report.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 10);
        page.addView(report);
        int widget = getIntent().getIntExtra("widget", AppWidgetManager.INVALID_APPWIDGET_ID);
        if (getIntent().getBooleanExtra("bind", false)) {
            int made = new AppWidgetHost(this, 1).allocateAppWidgetId();
            boolean bound = AppWidgetManager.getInstance(this)
                    .bindAppWidgetIdIfAllowed(made, new ComponentName(this, HomeWidgetProvider.class));
            TextView id = new TextView(this);
            id.setText("widget " + (bound ? made : "not bound"));
            page.addView(id);
        }
        String chosen = HomeWidgetProvider.choice(this, widget);
        LinearLayout row = new LinearLayout(this); // side by side: a phone on its side has no height for three
        View[] cells = {
            add(page, "widget-4x2", 250, 110, chosen),
            add(row, "widget-narrow", 180, 110, chosen),
            add(row, "widget-tall", 180, HomeWidgetProvider.ROOMY_DP, chosen),
        };
        page.addView(row);
        setContentView(page);
        page.postDelayed(() -> { // after the first layout and the relayout that sizing text to its box asks for
            StringBuilder cut = new StringBuilder();
            for (View cell : cells) findCut(cell, cell.getContentDescription(), cut);
            report.setText("font " + getResources().getConfiguration().fontScale + " cut:" + (cut.length() == 0 ? " none" : cut));
        }, 500);
    }

    /** A line is cut when it got less height than its text, or lost its end. */
    private void findCut(View view, CharSequence cell, StringBuilder cut) {
        if (view.getVisibility() != View.VISIBLE) return;
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) findCut(group.getChildAt(i), cell, cut);
            return;
        }
        TextView line = (TextView) view;
        Layout text = line.getLayout();
        Rect seen = new Rect();
        boolean whole = text != null && line.getGlobalVisibleRect(seen) && seen.height() >= line.getHeight()
                && text.getHeight() <= line.getHeight() - line.getCompoundPaddingTop() - line.getCompoundPaddingBottom()
                && text.getLineCount() <= line.getMaxLines() && text.getEllipsisCount(text.getLineCount() - 1) == 0;
        if (!whole) cut.append(' ').append(cell).append('/').append(getResources().getResourceEntryName(line.getId()));
    }

    private View add(LinearLayout page, String name, int widthDp, int heightDp, String chosen) {
        float density = getResources().getDisplayMetrics().density;
        FrameLayout cell = new FrameLayout(this);
        cell.setContentDescription(name); // how the smoke tells them apart in a uiautomator dump
        cell.addView(HomeWidgetProvider.views(this, heightDp, chosen).apply(this, cell));
        LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(Math.round(widthDp * density), Math.round(heightDp * density));
        size.setMargins(Math.round(16 * density), Math.round(12 * density), 0, 0);
        page.addView(cell, size);
        return cell;
    }
}
