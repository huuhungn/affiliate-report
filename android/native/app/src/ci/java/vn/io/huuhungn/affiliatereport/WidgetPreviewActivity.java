package vn.io.huuhungn.affiliatereport;

import android.app.Activity;
import android.os.Bundle;
import android.widget.FrameLayout;
import android.widget.LinearLayout;

/**
 * CI only: the provider's own RemoteViews at the 4x2 and the narrowest size, so the emulator smoke can read and
 * photograph them without a launcher. RemoteViews.apply enforces the allowed view classes, as a launcher does.
 */
public class WidgetPreviewActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setFitsSystemWindows(true);
        page.setBackgroundColor(0xFF7F8785);
        add(page, "widget-4x2", 250);
        add(page, "widget-narrow", 180);
        setContentView(page);
    }

    private void add(LinearLayout page, String name, int widthDp) {
        float density = getResources().getDisplayMetrics().density;
        FrameLayout cell = new FrameLayout(this);
        cell.setContentDescription(name); // how the smoke tells the two apart in a uiautomator dump
        cell.addView(HomeWidgetProvider.views(this).apply(this, cell));
        LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(Math.round(widthDp * density), Math.round(110 * density));
        size.setMargins(Math.round(16 * density), Math.round(12 * density), 0, 0);
        page.addView(cell, size);
    }
}
