package com.joischools.lms;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.SharedPreferences;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public class JoisAlertJobService extends JobService {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @Override
    public boolean onStartJob(JobParameters params) {
        executor.execute(() -> {
            try {
                pollNotifications();
            } catch (Exception ignored) {
            } finally {
                jobFinished(params, false);
            }
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }

    private void pollNotifications() {
        SharedPreferences prefs = getSharedPreferences(JoisAlertsPlugin.PREFS_NAME, MODE_PRIVATE);
        boolean enabled = prefs.getBoolean(JoisAlertsPlugin.KEY_ENABLED, false);
        String apiBaseUrl = prefs.getString(JoisAlertsPlugin.KEY_API_BASE_URL, "");
        String authToken = prefs.getString(JoisAlertsPlugin.KEY_AUTH_TOKEN, "");

        if (!enabled || apiBaseUrl.isEmpty() || authToken.isEmpty()) {
            return;
        }

        HttpURLConnection conn = null;
        try {
            URL url = new URL(apiBaseUrl + "/api/notifications/feed?limit=25");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("Authorization", "Bearer " + authToken);
            conn.setRequestProperty("Accept", "application/json");

            int code = conn.getResponseCode();
            if (code == 401) {
                prefs.edit().putBoolean(JoisAlertsPlugin.KEY_ENABLED, false).remove(JoisAlertsPlugin.KEY_AUTH_TOKEN).apply();
                JoisAlertsPlugin.cancelBackgroundJob(getApplicationContext());
                return;
            }
            if (code < 200 || code >= 300) {
                return;
            }

            BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line);
            }
            reader.close();

            JSONObject json = new JSONObject(sb.toString());
            JSONArray items = json.optJSONArray("items");
            if (items == null || items.length() == 0) {
                prefs.edit().putBoolean(JoisAlertsPlugin.KEY_SEEDED, true).apply();
                return;
            }

            boolean isSeeded = prefs.getBoolean(JoisAlertsPlugin.KEY_SEEDED, false);
            Set<String> seen = JoisAlertsPlugin.loadSeenFingerprints(prefs);
            List<String> newFingerprints = new ArrayList<>();

            for (int i = items.length() - 1; i >= 0; i--) {
                JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                String fp = item.optString("fingerprint", item.optString("id", ""));
                if (fp.isEmpty() || seen.contains(fp)) continue;
                newFingerprints.add(fp);

                if (isSeeded) {
                    String category = item.optString("category", "announcement");
                    String rawTitle = item.optString("title", "JOIS LMS Update");
                    String title = "chat".equals(category) ? ("Message from " + rawTitle) : rawTitle;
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

            if (!newFingerprints.isEmpty() || !isSeeded) {
                JoisAlertsPlugin.mergeSeenFingerprints(getApplicationContext(), newFingerprints, true);
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}
