package com.joischools.lms;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

public class JoisRealtimeService extends Service {

    private static final int STATUS_NOTIF_ID = 90422;
    private static final String CHANNEL_REALTIME_STATUS = "jois_realtime_status";

    private volatile boolean running = false;
    private volatile boolean appInForeground = true;
    private volatile String serverMode = "realtime";
    private Thread streamThread;
    private Thread backupPollThread;

    @Override
    public void onCreate() {
        super.onCreate();
        ensureStatusChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && intent.hasExtra("app_in_foreground")) {
            appInForeground = intent.getBooleanExtra("app_in_foreground", true);
        }

        SharedPreferences prefs = getSharedPreferences(JoisAlertsPlugin.PREFS_NAME, MODE_PRIVATE);
        boolean enabled = prefs.getBoolean(JoisAlertsPlugin.KEY_ENABLED, false);
        boolean realtime = prefs.getBoolean(JoisAlertsPlugin.KEY_REALTIME_ENABLED, true);
        String token = prefs.getString(JoisAlertsPlugin.KEY_AUTH_TOKEN, "");

        if (!enabled || !realtime || token.isEmpty()) {
            stopSelf();
            return START_NOT_STICKY;
        }

        Notification statusNotif = buildStatusNotification();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(STATUS_NOTIF_ID, statusNotif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(STATUS_NOTIF_ID, statusNotif);
            }
        } catch (Exception e) {
            stopSelf();
            return START_NOT_STICKY;
        }

        if (!running) {
            running = true;
            startWorkers();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        if (streamThread != null) streamThread.interrupt();
        if (backupPollThread != null) backupPollThread.interrupt();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void ensureStatusChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel ch = new NotificationChannel(
            CHANNEL_REALTIME_STATUS,
            "Real-Time Sync Status",
            NotificationManager.IMPORTANCE_MIN
        );
        ch.setDescription("Keeps JOIS LMS connected for instant alerts");
        ch.setShowBadge(false);
        ch.enableLights(false);
        ch.enableVibration(false);
        ch.setSound(null, null);
        manager.createNotificationChannel(ch);
    }

    private Notification buildStatusNotification() {
        Intent launch = new Intent(this, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
            this,
            STATUS_NOTIF_ID,
            launch,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        return new NotificationCompat.Builder(this, CHANNEL_REALTIME_STATUS)
            .setSmallIcon(R.drawable.ic_stat_jois)
            .setColor(0xFF2563EB)
            .setContentTitle("JOIS LMS Alerts Active")
            .setContentText("Listening for messages, announcements, leaves & updates")
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setOngoing(true)
            .setSilent(true)
            .setShowWhen(false)
            .setContentIntent(pi)
            .build();
    }

    private void startWorkers() {
        streamThread = new Thread(() -> {
            while (running) {
                HttpURLConnection conn = null;
                try {
                    SharedPreferences prefs = getSharedPreferences(JoisAlertsPlugin.PREFS_NAME, MODE_PRIVATE);
                    if (!isConfigActive(prefs)) {
                        running = false;
                        stopSelf();
                        return;
                    }
                    String apiBaseUrl = prefs.getString(JoisAlertsPlugin.KEY_API_BASE_URL, "");
                    String token = prefs.getString(JoisAlertsPlugin.KEY_AUTH_TOKEN, "");

                    URL url = new URL(apiBaseUrl + "/api/notifications/stream");
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(10000);
                    conn.setReadTimeout(35000);
                    conn.setRequestProperty("Authorization", "Bearer " + token);
                    conn.setRequestProperty("Accept", "text/event-stream");

                    int code = conn.getResponseCode();
                    if (code == 401) {
                        clearSessionOnUnauthorized(prefs);
                        running = false;
                        stopSelf();
                        return;
                    }
                    if (code < 200 || code >= 300) {
                        Thread.sleep(6000);
                        continue;
                    }

                    BufferedReader reader = new BufferedReader(
                        new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
                    );
                    String eventName = "message";
                    StringBuilder dataBuf = new StringBuilder();
                    String line;
                    while (running && (line = reader.readLine()) != null) {
                        if (line.isEmpty()) {
                            if (dataBuf.length() > 0) {
                                handleSseFrame(eventName, dataBuf.toString());
                                dataBuf.setLength(0);
                                eventName = "message";
                            }
                            continue;
                        }
                        if (line.startsWith(":")) continue;
                        if (line.startsWith("event:")) {
                            eventName = line.substring(6).trim();
                        } else if (line.startsWith("data:")) {
                            if (dataBuf.length() > 0) dataBuf.append('\n');
                            dataBuf.append(line.substring(5).trim());
                        }
                    }
                    reader.close();
                } catch (InterruptedException ie) {
                    return;
                } catch (Exception ignored) {
                } finally {
                    if (conn != null) conn.disconnect();
                }

                try {
                    Thread.sleep(4000);
                } catch (InterruptedException ie) {
                    return;
                }
            }
        }, "JoisSseThread");
        streamThread.start();

        backupPollThread = new Thread(() -> {
            while (running) {
                try {
                    SharedPreferences prefs = getSharedPreferences(JoisAlertsPlugin.PREFS_NAME, MODE_PRIVATE);
                    if (!isConfigActive(prefs)) {
                        running = false;
                        stopSelf();
                        return;
                    }
                    // When the WebView is active in foreground, Header.tsx already polls & alerts;
                    // when minimized/backgrounded, native service polls feed directly!
                    if (!appInForeground || "serverless".equals(serverMode)) {
                        pollFeedOnce(prefs);
                    }
                    long sleepMs = "serverless".equals(serverMode) ? 5000L : 20000L;
                    Thread.sleep(sleepMs);
                } catch (InterruptedException ie) {
                    return;
                } catch (Exception ignored) {
                    try {
                        Thread.sleep(8000L);
                    } catch (InterruptedException ie2) {
                        return;
                    }
                }
            }
        }, "JoisFeedPollThread");
        backupPollThread.start();
    }

    private boolean isConfigActive(SharedPreferences prefs) {
        boolean enabled = prefs.getBoolean(JoisAlertsPlugin.KEY_ENABLED, false);
        boolean realtime = prefs.getBoolean(JoisAlertsPlugin.KEY_REALTIME_ENABLED, true);
        String apiBaseUrl = prefs.getString(JoisAlertsPlugin.KEY_API_BASE_URL, "");
        String token = prefs.getString(JoisAlertsPlugin.KEY_AUTH_TOKEN, "");
        return enabled && realtime && !apiBaseUrl.isEmpty() && !token.isEmpty();
    }

    private void clearSessionOnUnauthorized(SharedPreferences prefs) {
        prefs.edit()
            .putBoolean(JoisAlertsPlugin.KEY_ENABLED, false)
            .remove(JoisAlertsPlugin.KEY_AUTH_TOKEN)
            .apply();
        JoisAlertsPlugin.cancelBackgroundJob(getApplicationContext());
    }

    private void handleSseFrame(String eventName, String rawData) {
        try {
            JSONObject payload = new JSONObject(rawData);
            if ("connected".equals(eventName)) {
                String m = payload.optString("mode", "");
                if (!m.isEmpty()) serverMode = m;
                return;
            }
            if ("notification".equals(eventName)) {
                deliverItems(Collections.singletonList(payload), true);
            }
        } catch (Exception ignored) {}
    }

    private void pollFeedOnce(SharedPreferences prefs) {
        HttpURLConnection conn = null;
        try {
            String apiBaseUrl = prefs.getString(JoisAlertsPlugin.KEY_API_BASE_URL, "");
            String token = prefs.getString(JoisAlertsPlugin.KEY_AUTH_TOKEN, "");
            URL url = new URL(apiBaseUrl + "/api/notifications/feed?limit=25");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Accept", "application/json");

            int code = conn.getResponseCode();
            if (code == 401) {
                clearSessionOnUnauthorized(prefs);
                running = false;
                stopSelf();
                return;
            }
            if (code < 200 || code >= 300) return;

            BufferedReader reader = new BufferedReader(
                new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
            );
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) sb.append(line);
            reader.close();

            JSONObject json = new JSONObject(sb.toString());
            String m = json.optString("mode", "");
            if (!m.isEmpty()) serverMode = m;

            JSONArray items = json.optJSONArray("items");
            if (items == null) return;
            List<JSONObject> list = new ArrayList<>();
            for (int i = items.length() - 1; i >= 0; i--) {
                JSONObject obj = items.optJSONObject(i);
                if (obj != null) list.add(obj);
            }
            deliverItems(list, false);
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void deliverItems(List<JSONObject> items, boolean fromSse) {
        SharedPreferences prefs = getSharedPreferences(JoisAlertsPlugin.PREFS_NAME, MODE_PRIVATE);
        boolean isSeeded = prefs.getBoolean(JoisAlertsPlugin.KEY_SEEDED, false);
        Set<String> seen = JoisAlertsPlugin.loadSeenFingerprints(prefs);
        List<String> newFingerprints = new ArrayList<>();

        for (JSONObject item : items) {
            String fp = item.optString("fingerprint", item.optString("id", ""));
            if (fp.isEmpty() || seen.contains(fp)) continue;
            seen.add(fp);
            newFingerprints.add(fp);

            if (isSeeded || fromSse) {
                // If WebView is active in foreground, Header.tsx shows the alert;
                // when app is in background, native service fires the system notification!
                if (!appInForeground) {
                    String category = item.optString("category", "announcement");
                    String rawTitle = item.optString("title", "JOIS LMS Update");
                    String title = "chat".equals(category) && !rawTitle.startsWith("Message from ")
                        ? ("Message from " + rawTitle)
                        : rawTitle;
                    String subtitle = item.optString("subtitle", "Tap to view in JOIS LMS");
                    String view = item.optString("view", "Home");
                    String senderId = item.has("senderId") && !item.isNull("senderId") ? item.optString("senderId", null) : null;
                    String senderName = item.has("senderName") && !item.isNull("senderName") ? item.optString("senderName", null) : null;
                    String senderRole = item.has("senderRole") && !item.isNull("senderRole") ? item.optString("senderRole", null) : null;

                    JoisAlertsPlugin.showNativeNotification(
                        getApplicationContext(),
                        fp,
                        title,
                        subtitle,
                        category,
                        view,
                        senderId,
                        senderName,
                        senderRole
                    );
                }
            }
        }

        if (!newFingerprints.isEmpty() || !isSeeded) {
            JoisAlertsPlugin.mergeSeenFingerprints(getApplicationContext(), newFingerprints, true);
        }
    }
}
