package com.deepwork;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

/**
 * Restarts the VPN service after a device reboot if a session was active.
 * This ensures blocking survives phone restarts.
 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;

        SharedPreferences prefs = context.getSharedPreferences("DeepWorkSession", Context.MODE_PRIVATE);
        boolean sessionWasActive = prefs.getBoolean("sessionActive", false);
        int remainingSecs = prefs.getInt("remainingSeconds", 0);

        if (sessionWasActive && remainingSecs > 0) {
            // Restore blocked domains
            String domainsStr = prefs.getString("blockedDomains", "");
            if (!domainsStr.isEmpty()) {
                for (String d : domainsStr.split(",")) {
                    DeepWorkVpnService.blockedDomains.add(d.trim());
                }
            }
            DeepWorkVpnService.sessionActive = true;
            DeepWorkVpnService.remainingSeconds = remainingSecs;

            Intent serviceIntent = new Intent(context, DeepWorkVpnService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(serviceIntent);
            } else {
                context.startService(serviceIntent);
            }
        }
    }
}
