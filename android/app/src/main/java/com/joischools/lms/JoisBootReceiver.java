package com.joischools.lms;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

public class JoisBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;

        SharedPreferences prefs = context.getSharedPreferences(JoisAlertsPlugin.PREFS_NAME, Context.MODE_PRIVATE);
        boolean enabled = prefs.getBoolean(JoisAlertsPlugin.KEY_ENABLED, false);
        String token = prefs.getString(JoisAlertsPlugin.KEY_AUTH_TOKEN, "");
        if (enabled && !token.isEmpty()) {
            JoisAlertsPlugin.scheduleBackgroundJob(context);
            JoisAlertsPlugin.startRealtimeService(context, false);
        }
    }
}
