package vn.io.huuhungn.affiliatereport;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.widget.ArrayAdapter;
import android.widget.ListView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Which account one widget shows: a list of the accounts the page sent last, "all accounts" first. A tap chooses and
 * closes. Leaving it changes nothing: before Android 12 the launcher opens it for every new widget and drops the widget
 * unless the answer is OK, so Back is an OK too and the widget shows all accounts.
 */
public class WidgetConfigActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        int id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        Intent result = new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        setResult(RESULT_CANCELED, result);
        AppWidgetManager manager = AppWidgetManager.getInstance(this);
        AppWidgetProviderInfo info = manager == null ? null : manager.getAppWidgetInfo(id);
        // Exported for the launcher: any app can open it, with any number.
        if (info == null || !new ComponentName(this, HomeWidgetProvider.class).equals(info.provider)) {
            finish();
            return;
        }
        setResult(RESULT_OK, result);

        HomeWidgetData data = HomeWidgetProvider.stored(this);
        List<HomeWidgetData.Account> accounts = data == null ? Collections.emptyList() : data.accounts;
        List<String> names = new ArrayList<>();
        names.add(getString(R.string.widget_all));
        String chosen = HomeWidgetProvider.choice(this, id);
        int checked = 0;
        for (HomeWidgetData.Account account : accounts) {
            if (account.code.equals(chosen)) checked = names.size();
            // As the pages list them (account-directory).
            names.add(account.name.equals(account.code) ? account.name : account.name + " — " + account.code);
        }

        ListView list = new ListView(this);
        TextView title = line(R.string.widget_config_title, 18);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) title.setAccessibilityHeading(true);
        list.addHeaderView(title, null, false);
        if (accounts.isEmpty()) list.addFooterView(line(R.string.widget_config_signed_out, 14), null, false);
        list.addFooterView(line(R.string.widget_race_note, 14), null, false);
        // Rows of at least 48dp that wrap at a large font and say which one is chosen.
        list.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_list_item_single_choice, names));
        list.setChoiceMode(ListView.CHOICE_MODE_SINGLE);
        list.setItemChecked(list.getHeaderViewsCount() + checked, true);
        list.setOnItemClickListener((parent, view, position, row) -> {
            int index = position - list.getHeaderViewsCount();
            HomeWidgetProvider.choose(this, id, index == 0 ? null : accounts.get(index - 1).code);
            finish();
        });
        setContentView(list);
    }

    private TextView line(int text, int sp) {
        TextView line = new TextView(this);
        line.setText(text);
        line.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        int side = Math.round(16 * getResources().getDisplayMetrics().density);
        line.setPadding(side, side, side, side / 2);
        return line;
    }
}
