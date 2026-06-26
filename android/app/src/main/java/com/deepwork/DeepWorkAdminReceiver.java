package com.deepwork;

import android.app.admin.DeviceAdminReceiver;
import android.content.Context;
import android.content.Intent;
import android.widget.Toast;

/**
 * DeepWorkAdminReceiver
 *
 * By registering as a Device Admin, Android requires the user to explicitly
 * revoke Device Admin status BEFORE they can uninstall the app.
 * This adds real friction — you can't just hit "Uninstall" during a session.
 *
 * Combined with the session check in onDisableRequested, we warn the user
 * that a session is active when they try to remove admin rights.
 */
public class DeepWorkAdminReceiver extends DeviceAdminReceiver {

    @Override
    public CharSequence onDisableRequested(Context context, Intent intent) {
        if (DeepWorkVpnService.sessionActive) {
            return "⚠️ A focus session is currently active. Disabling Device Admin will end your session — you committed to finishing it.";
        }
        return "Removing Device Admin will allow DeepWork to be uninstalled.";
    }

    @Override
    public void onDisabled(Context context, Intent intent) {
        Toast.makeText(context, "DeepWork Device Admin removed.", Toast.LENGTH_SHORT).show();
    }

    @Override
    public void onEnabled(Context context, Intent intent) {
        Toast.makeText(context, "DeepWork is now protected from uninstall.", Toast.LENGTH_SHORT).show();
    }
}
