package com.joischools.lms;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;

@CapacitorPlugin(
    name = "JoisAlerts",
    permissions = {
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class JoisAlertsPlugin extends Plugin {

    public static final String PREFS_NAME = "jois_alerts_prefs";
    public static final String KEY_API_BASE_URL = "api_base_url";
    public static final String KEY_AUTH_TOKEN = "auth_token";
    public static final String KEY_USER_ID = "user_id";
    public static final String KEY_USER_ROLE = "user_role";
    public static final String KEY_ENABLED = "alerts_enabled";
    public static final String KEY_REALTIME_ENABLED = "realtime_enabled";
    public static final String KEY_SEEN_FINGERPRINTS = "seen_fingerprints";
    public static final String KEY_SEEDED = "alerts_seeded";

    public static final int BACKGROUND_JOB_ID = 90421;

    private static final String CHANNEL_MESSAGES = "jois_messages";
    private static final String CHANNEL_ANNOUNCEMENTS = "jois_announcements";
    private static final String CHANNEL_LEAVE = "jois_leave";
    private static final String CHANNEL_ACADEMICS = "jois_academics";
    private static final String CHANNEL_UPDATES = "jois_updates";

    private JSObject pendingLaunchAction = null;

    @Override
    public void load() {
        ensureChannels(getContext());
        if (getActivity() != null && getActivity().getIntent() != null) {
            extractIntentAction(getActivity().getIntent());
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent != null) {
            extractIntentAction(intent);
        }
    }

    private void extractIntentAction(Intent intent) {
        if (intent == null || !intent.getBooleanExtra("jois_alert_tap", false)) {
            return;
        }
        JSObject action = new JSObject();
        action.put("id", intent.getStringExtra("jois_alert_id"));
        action.put("view", intent.getStringExtra("jois_view"));
        action.put("category", intent.getStringExtra("jois_category"));
        action.put("senderId", intent.getStringExtra("jois_sender_id"));
        action.put("senderName", intent.getStringExtra("jois_sender_name"));
        action.put("senderRole", intent.getStringExtra("jois_sender_role"));

        intent.removeExtra("jois_alert_tap");
        pendingLaunchAction = action;
        notifyListeners("alertTapped", action, true);
    }

    @PluginMethod
    public void getPendingLaunchAction(PluginCall call) {
        JSObject ret = new JSObject();
        if (pendingLaunchAction != null) {
            ret.put("action", pendingLaunchAction);
            pendingLaunchAction = null;
        } else {
            ret.put("action", JSObject.NULL);
        }
        call.resolve(ret);
    }

    @Override
    @PluginMethod
    public void checkPermissions(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("notifications", resolvePermissionStatus(getContext()));
        call.resolve(ret);
    }

    @Override
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            JSObject ret = new JSObject();
            ret.put("notifications", NotificationManagerCompat.from(getContext()).areNotificationsEnabled() ? "granted" : "denied");
            call.resolve(ret);
            return;
        }

        if (getPermissionState("notifications") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("notifications", "granted");
            call.resolve(ret);
            return;
        }

        requestPermissionForAlias("notifications", call, "notificationsPermsCallback");
    }

    @PermissionCallback
    private void notificationsPermsCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("notifications", resolvePermissionStatus(getContext()));
        call.resolve(ret);
    }

    private String resolvePermissionStatus(Context context) {
        if (context == null) return "denied";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            PermissionState state = getPermissionState("notifications");
            if (state == PermissionState.GRANTED) {
                return NotificationManagerCompat.from(context).areNotificationsEnabled() ? "granted" : "denied";
            }
            if (state == PermissionState.DENIED) {
                return "denied";
            }
            return "prompt";
        }
        return NotificationManagerCompat.from(context).areNotificationsEnabled() ? "granted" : "denied";
    }

    @PluginMethod
    public void notify(PluginCall call) {
        String id = call.getString("id", String.valueOf(System.currentTimeMillis()));
        String title = call.getString("title", "JOIS LMS");
        String body = call.getString("body", "You have a new update.");
        String category = call.getString("category", "announcement");
        String view = call.getString("view", "Home");
        String senderId = call.getString("senderId");
        String senderName = call.getString("senderName");
        String senderRole = call.getString("senderRole");

        boolean shown = showNativeNotification(
            getContext(),
            id,
            title,
            body,
            category,
            view,
            senderId,
            senderName,
            senderRole
        );

        JSObject ret = new JSObject();
        ret.put("shown", shown);
        call.resolve(ret);
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        updateServiceVisibility(true);
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        updateServiceVisibility(false);
    }

    private void updateServiceVisibility(boolean foreground) {
        Context context = getContext();
        if (context == null) return;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (!prefs.getBoolean(KEY_ENABLED, false) || !prefs.getBoolean(KEY_REALTIME_ENABLED, true)) return;
        if (prefs.getString(KEY_AUTH_TOKEN, "").isEmpty()) return;
        startRealtimeService(context, foreground);
    }

    @PluginMethod
    public void setAppVisibility(PluginCall call) {
        boolean foreground = Boolean.TRUE.equals(call.getBoolean("foreground", true));
        updateServiceVisibility(foreground);
        call.resolve();
    }

    @PluginMethod
    public void configureBackgroundSync(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }

        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        boolean realtimeEnabled = Boolean.TRUE.equals(call.getBoolean("realtimeEnabled", true));
        String apiBaseUrl = call.getString("apiBaseUrl", "");
        String authToken = call.getString("authToken", "");
        String userId = call.getString("userId", "");
        String role = call.getString("role", "");

        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit();

        if (!enabled || authToken == null || authToken.isEmpty() || apiBaseUrl == null || apiBaseUrl.isEmpty()) {
            editor.putBoolean(KEY_ENABLED, false)
                .putBoolean(KEY_REALTIME_ENABLED, false)
                .remove(KEY_AUTH_TOKEN)
                .remove(KEY_USER_ID)
                .remove(KEY_USER_ROLE)
                .remove(KEY_SEEN_FINGERPRINTS)
                .putBoolean(KEY_SEEDED, false)
                .apply();
            stopRealtimeService(context);
            cancelBackgroundJob(context);
            call.resolve();
            return;
        }

        String previousUserId = prefs.getString(KEY_USER_ID, "");
        if (!userId.equals(previousUserId)) {
            editor.remove(KEY_SEEN_FINGERPRINTS).putBoolean(KEY_SEEDED, false);
        }

        editor.putBoolean(KEY_ENABLED, true)
            .putBoolean(KEY_REALTIME_ENABLED, realtimeEnabled)
            .putString(KEY_API_BASE_URL, apiBaseUrl.replaceAll("/+$", ""))
            .putString(KEY_AUTH_TOKEN, authToken)
            .putString(KEY_USER_ID, userId)
            .putString(KEY_USER_ROLE, role)
            .apply();

        scheduleBackgroundJob(context);
        if (realtimeEnabled) {
            startRealtimeService(context, true);
        } else {
            stopRealtimeService(context);
        }
        call.resolve();
    }

    @PluginMethod
    public void markSeenFingerprints(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.resolve();
            return;
        }
        JSArray arr = call.getArray("fingerprints");
        if (arr == null) {
            call.resolve();
            return;
        }
        List<String> incoming = new ArrayList<>();
        for (int i = 0; i < arr.length(); i++) {
            try {
                String val = arr.getString(i);
                if (val != null && !val.isEmpty()) {
                    incoming.add(val);
                }
            } catch (JSONException ignored) {}
        }
        mergeSeenFingerprints(context, incoming, true);
        call.resolve();
    }

    public static void mergeSeenFingerprints(Context context, List<String> newIds, boolean markSeeded) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        Set<String> merged = new LinkedHashSet<>(loadSeenFingerprints(prefs));
        merged.addAll(newIds);

        List<String> list = new ArrayList<>(merged);
        if (list.size() > 250) {
            list = list.subList(list.size() - 250, list.size());
        }

        JSONArray json = new JSONArray();
        for (String s : list) {
            json.put(s);
        }

        SharedPreferences.Editor editor = prefs.edit().putString(KEY_SEEN_FINGERPRINTS, json.toString());
        if (markSeeded) {
            editor.putBoolean(KEY_SEEDED, true);
        }
        editor.apply();
    }

    public static Set<String> loadSeenFingerprints(SharedPreferences prefs) {
        Set<String> out = new LinkedHashSet<>();
        String raw = prefs.getString(KEY_SEEN_FINGERPRINTS, "[]");
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                String val = arr.optString(i, "");
                if (!val.isEmpty()) out.add(val);
            }
        } catch (JSONException ignored) {}
        return out;
    }

    public static void scheduleBackgroundJob(Context context) {
        JobScheduler scheduler = (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (scheduler == null) return;

        ComponentName serviceComponent = new ComponentName(context, JoisAlertJobService.class);
        JobInfo.Builder builder = new JobInfo.Builder(BACKGROUND_JOB_ID, serviceComponent)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true)
            .setPeriodic(15 * 60 * 1000L);

        scheduler.schedule(builder.build());
    }

    public static void cancelBackgroundJob(Context context) {
        JobScheduler scheduler = (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (scheduler != null) {
            scheduler.cancel(BACKGROUND_JOB_ID);
        }
    }

    public static void startRealtimeService(Context context, boolean appInForeground) {
        if (context == null) return;
        try {
            Intent serviceIntent = new Intent(context, JoisRealtimeService.class);
            serviceIntent.putExtra("app_in_foreground", appInForeground);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(serviceIntent);
            } else {
                context.startService(serviceIntent);
            }
        } catch (Exception ignored) {
            // Fall back to JobScheduler on Android 12+ background FGS restrictions
            scheduleBackgroundJob(context);
        }
    }

    public static void stopRealtimeService(Context context) {
        if (context == null) return;
        try {
            Intent serviceIntent = new Intent(context, JoisRealtimeService.class);
            context.stopService(serviceIntent);
        } catch (Exception ignored) {}
    }

    public static void ensureChannels(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        AudioAttributes audioAttrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();

        createChannel(manager, CHANNEL_MESSAGES, "Messages & Chat", "Direct messages and broadcast alerts", soundUri, audioAttrs);
        createChannel(manager, CHANNEL_ANNOUNCEMENTS, "Announcements & Bulletins", "School announcements and notices", soundUri, audioAttrs);
        createChannel(manager, CHANNEL_LEAVE, "Leave Updates", "Leave approvals, rejections, and requests", soundUri, audioAttrs);
        createChannel(manager, CHANNEL_ACADEMICS, "Academics & Homework", "Homework, timetable, and assessment updates", soundUri, audioAttrs);
        createChannel(manager, CHANNEL_UPDATES, "School Updates", "Attendance, documents, fee receipts, and transport alerts", soundUri, audioAttrs);
    }

    private static void createChannel(
        NotificationManager manager,
        String id,
        String name,
        String description,
        Uri soundUri,
        AudioAttributes audioAttrs
    ) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription(description);
        channel.enableLights(true);
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[] { 0, 180, 100, 180 });
        channel.setSound(soundUri, audioAttrs);
        manager.createNotificationChannel(channel);
    }

    private static String channelForCategory(String category) {
        if (category == null) return CHANNEL_UPDATES;
        switch (category) {
            case "chat":
                return CHANNEL_MESSAGES;
            case "announcement":
                return CHANNEL_ANNOUNCEMENTS;
            case "leave":
                return CHANNEL_LEAVE;
            case "academics":
                return CHANNEL_ACADEMICS;
            default:
                return CHANNEL_UPDATES;
        }
    }

    public static boolean showNativeNotification(
        Context context,
        String notifId,
        String title,
        String body,
        String category,
        String view,
        String senderId,
        String senderName,
        String senderRole
    ) {
        if (context == null) return false;
        ensureChannels(context);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ActivityCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                return false;
            }
        }
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) {
            return false;
        }

        String channelId = channelForCategory(category);
        int requestCode = notifId != null ? notifId.hashCode() : (int) System.currentTimeMillis();

        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        launchIntent.putExtra("jois_alert_tap", true);
        launchIntent.putExtra("jois_alert_id", notifId);
        launchIntent.putExtra("jois_view", view != null ? view : "Home");
        launchIntent.putExtra("jois_category", category != null ? category : "announcement");
        if (senderId != null) launchIntent.putExtra("jois_sender_id", senderId);
        if (senderName != null) launchIntent.putExtra("jois_sender_name", senderName);
        if (senderRole != null) launchIntent.putExtra("jois_sender_role", senderRole);

        PendingIntent pendingIntent = PendingIntent.getActivity(
            context,
            requestCode,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Bitmap largeIcon = BitmapFactory.decodeResource(context.getResources(), R.mipmap.ic_launcher);
        String safeTitle = (title != null && !title.trim().isEmpty()) ? title : "JOIS LMS Update";
        String safeBody = (body != null && !body.trim().isEmpty()) ? body : "Tap to view details in JOIS LMS";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_jois)
            .setColor(0xFF2563EB)
            .setContentTitle(safeTitle)
            .setContentText(safeBody)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent);

        if (largeIcon != null) {
            builder.setLargeIcon(largeIcon);
        }
        if ("chat".equals(category)) {
            builder.setCategory(NotificationCompat.CATEGORY_MESSAGE);
        } else {
            builder.setCategory(NotificationCompat.CATEGORY_EVENT);
        }

        try {
            NotificationManagerCompat.from(context).notify(requestCode, builder.build());
            return true;
        } catch (SecurityException ignored) {
            return false;
        }
    }
}
