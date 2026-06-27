package com.deepwork;

import android.app.ActivityManager;
import android.app.admin.DevicePolicyManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.net.VpnService;
import android.os.Build;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import java.util.HashSet;
import java.util.Set;

public class VpnModule extends ReactContextBaseJavaModule {

    private static final int VPN_REQUEST_CODE = 100;
    private static final String PREFS_NAME = "DeepWorkSession";
    private final ReactApplicationContext reactContext;
    private BroadcastReceiver blockReceiver;

    public VpnModule(ReactApplicationContext context) {
        super(context);
        this.reactContext = context;
        registerBlockReceiver();
    }

    @Override
    public String getName() { return "VpnModule"; }

    @ReactMethod
    public void startVpn(ReadableArray domains, Promise promise) {
        Intent vpnIntent = VpnService.prepare(reactContext);
        if (vpnIntent != null) {
            promise.reject("VPN_PERMISSION_NEEDED", "VPN permission required");
            return;
        }

        Set<String> domainSet = new HashSet<>();
        for (int i = 0; i < domains.size(); i++) {
            domainSet.add(domains.getString(i));
        }
        DeepWorkVpnService.blockedDomains = domainSet;
        DeepWorkVpnService.sessionActive = true;

        Intent serviceIntent = new Intent(reactContext, DeepWorkVpnService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            reactContext.startForegroundService(serviceIntent);
        } else {
            reactContext.startService(serviceIntent);
        }
        promise.resolve("VPN_STARTED");
    }

    @ReactMethod
    public void stopVpn(Promise promise) {
        DeepWorkVpnService.sessionActive = false;
        Intent stopIntent = new Intent(reactContext, DeepWorkVpnService.class);
        stopIntent.setAction("STOP");
        reactContext.startService(stopIntent);
        promise.resolve("VPN_STOPPED");
    }

    @ReactMethod
    public void isVpnRunning(Promise promise) {
        promise.resolve(DeepWorkVpnService.sessionActive);
    }

    // Pushes the current remaining time into the foreground notification.
    @ReactMethod
    public void updateTimer(int remainingSeconds, Promise promise) {
        DeepWorkVpnService.remainingSeconds = remainingSeconds;
        Intent tickIntent = new Intent(reactContext, DeepWorkVpnService.class);
        tickIntent.setAction("TICK");
        tickIntent.putExtra("remaining", remainingSeconds);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            reactContext.startForegroundService(tickIntent);
        } else {
            reactContext.startService(tickIntent);
        }
        promise.resolve(null);
    }

    @ReactMethod
    public void checkVpnPermission(Promise promise) {
        Intent vpnIntent = VpnService.prepare(reactContext);
        promise.resolve(vpnIntent == null);
    }

    // Saves session state to SharedPreferences so BootReceiver can restore it after reboot.
    @ReactMethod
    public void saveSessionState(ReadableArray domains, int remainingSeconds, String goal, Promise promise) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < domains.size(); i++) {
            if (sb.length() > 0) sb.append(",");
            sb.append(domains.getString(i));
        }
        SharedPreferences prefs = reactContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit()
            .putBoolean("sessionActive", true)
            .putInt("remainingSeconds", remainingSeconds)
            .putString("blockedDomains", sb.toString())
            .putString("goal", goal)
            .apply();
        promise.resolve(null);
    }

    @ReactMethod
    public void clearSessionState(Promise promise) {
        SharedPreferences prefs = reactContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().clear().apply();
        promise.resolve(null);
    }

    // Returns remaining seconds if a session was persisted (e.g. after reboot).
    @ReactMethod
    public void getPersistedSession(Promise promise) {
        SharedPreferences prefs = reactContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean active = prefs.getBoolean("sessionActive", false);
        int remaining = prefs.getInt("remainingSeconds", 0);
        String domains = prefs.getString("blockedDomains", "");
        String goal = prefs.getString("goal", "");

        WritableMap map = Arguments.createMap();
        map.putBoolean("active", active && remaining > 0);
        map.putInt("remainingSeconds", remaining);
        map.putString("blockedDomains", domains);
        map.putString("goal", goal);
        promise.resolve(map);
    }

    // Launches the Device Admin enable flow. User must confirm in system UI.
    @ReactMethod
    public void requestDeviceAdmin(Promise promise) {
        try {
            ComponentName admin = new ComponentName(reactContext, DeepWorkAdminReceiver.class);
            DevicePolicyManager dpm = (DevicePolicyManager) reactContext.getSystemService(Context.DEVICE_POLICY_SERVICE);
            if (dpm.isAdminActive(admin)) {
                promise.resolve(true);
                return;
            }
            Intent intent = new Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN);
            intent.putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, admin);
            intent.putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                "DeepWork needs Device Admin to prevent uninstall during a focus session.");
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            reactContext.startActivity(intent);
            promise.resolve(false); // Result delivered asynchronously by the system
        } catch (Exception e) {
            promise.reject("ERROR", e.getMessage());
        }
    }

    @ReactMethod
    public void isDeviceAdminActive(Promise promise) {
        ComponentName admin = new ComponentName(reactContext, DeepWorkAdminReceiver.class);
        DevicePolicyManager dpm = (DevicePolicyManager) reactContext.getSystemService(Context.DEVICE_POLICY_SERVICE);
        promise.resolve(dpm.isAdminActive(admin));
    }

    private void registerBlockReceiver() {
        blockReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                String domain = intent.getStringExtra("domain");
                if (domain != null && reactContext.hasActiveCatalystInstance()) {
                    WritableMap params = Arguments.createMap();
                    params.putString("domain", domain);
                    reactContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                        .emit("DomainBlocked", params);
                }
            }
        };
        IntentFilter filter = new IntentFilter("com.deepwork.DOMAIN_BLOCKED");
        reactContext.registerReceiver(blockReceiver, filter);
    }

    @Override
    public void invalidate() {
        if (blockReceiver != null) {
            try { reactContext.unregisterReceiver(blockReceiver); } catch (Exception e) { /* ignore */ }
        }
    }
}
