package com.deepwork;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.core.app.NotificationCompat;

/**
 * Receives an exact alarm scheduled by CalendarModule and auto-starts the
 * VPN focus session without the user having to open the app.
 */
public class SessionAlarmReceiver extends BroadcastReceiver {

    private static final String CHANNEL_ID = "deepwork_calendar";
    private static final int NOTIF_ID = 2001;

    @Override
    public void onReceive(Context context, Intent intent) {
        String eventId = intent.getStringExtra("eventId");
        String eventTitle = intent.getStringExtra("eventTitle");
        if (eventId == null) return;

        SharedPreferences calPrefs = context.getSharedPreferences(CalendarModule.PREFS, Context.MODE_PRIVATE);
        String domainsStr = calPrefs.getString("ev_" + eventId + "_domains", "");
        int durationSecs = calPrefs.getInt("ev_" + eventId + "_duration", 3600);
        String title = eventTitle != null ? eventTitle : calPrefs.getString("ev_" + eventId + "_title", "Focus session");

        if (domainsStr.isEmpty()) {
            showTapToStartNotification(context, title);
            return;
        }

        // Load domains into VPN service static state
        DeepWorkVpnService.blockedDomains.clear();
        for (String d : domainsStr.split(",")) {
            String trimmed = d.trim();
            if (!trimmed.isEmpty()) DeepWorkVpnService.blockedDomains.add(trimmed);
        }
        DeepWorkVpnService.sessionActive = true;
        DeepWorkVpnService.sessionGoal = title;

        // Persist for BootReceiver recovery
        context.getSharedPreferences("DeepWorkSession", Context.MODE_PRIVATE).edit()
            .putBoolean("sessionActive", true)
            .putInt("remainingSeconds", durationSecs)
            .putString("blockedDomains", domainsStr)
            .putString("goal", title)
            .apply();

        // Start VPN service — it will run its own internal timer
        Intent svcIntent = new Intent(context, DeepWorkVpnService.class);
        svcIntent.putExtra("sessionDuration", durationSecs);
        svcIntent.putExtra("sessionGoal", title);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(svcIntent);
        } else {
            context.startService(svcIntent);
        }

        // Tap-to-open notification so user knows session started
        showSessionStartedNotification(context, title, durationSecs);
    }

    private void showSessionStartedNotification(Context context, String title, int durationSecs) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        createChannel(nm);

        Intent open = new Intent(context, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(context, 0, open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        int mins = durationSecs / 60;
        nm.notify(NOTIF_ID, new NotificationCompat.Builder(context, CHANNEL_ID)
            .setContentTitle("🎯 " + title)
            .setContentText("Focus session started — " + mins + " min · tap to open DeepWork")
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build());
    }

    // Shown when no block list was pre-cached — asks user to open app manually.
    private void showTapToStartNotification(Context context, String title) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        createChannel(nm);

        Intent open = new Intent(context, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(context, 0, open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        nm.notify(NOTIF_ID, new NotificationCompat.Builder(context, CHANNEL_ID)
            .setContentTitle("⏰ " + title + " is starting")
            .setContentText("Tap to open DeepWork and start your focus session")
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build());
    }

    private void createChannel(NotificationManager nm) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID, "DeepWork Calendar", NotificationManager.IMPORTANCE_HIGH);
            nm.createNotificationChannel(ch);
        }
    }
}
