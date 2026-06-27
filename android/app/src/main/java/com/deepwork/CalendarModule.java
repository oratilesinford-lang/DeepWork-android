package com.deepwork;

import android.Manifest;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.provider.CalendarContract;

import androidx.core.content.ContextCompat;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;

public class CalendarModule extends ReactContextBaseJavaModule {

    static final String PREFS = "DeepWorkCalendar";
    private final ReactApplicationContext reactContext;

    public CalendarModule(ReactApplicationContext context) {
        super(context);
        this.reactContext = context;
    }

    @Override
    public String getName() { return "CalendarModule"; }

    @ReactMethod
    public void hasPermission(Promise promise) {
        promise.resolve(ContextCompat.checkSelfPermission(reactContext, Manifest.permission.READ_CALENDAR)
            == PackageManager.PERMISSION_GRANTED);
    }

    // Returns events starting from now up to hoursAhead hours in the future.
    @ReactMethod
    public void getUpcomingEvents(int hoursAhead, Promise promise) {
        if (ContextCompat.checkSelfPermission(reactContext, Manifest.permission.READ_CALENDAR)
                != PackageManager.PERMISSION_GRANTED) {
            promise.reject("NO_PERMISSION", "Calendar permission not granted");
            return;
        }

        long now = System.currentTimeMillis();
        long windowEnd = now + ((long) hoursAhead * 3_600_000L);

        String[] projection = {
            CalendarContract.Events._ID,
            CalendarContract.Events.TITLE,
            CalendarContract.Events.DTSTART,
            CalendarContract.Events.DTEND,
            CalendarContract.Events.DESCRIPTION,
            CalendarContract.Events.CALENDAR_DISPLAY_NAME,
        };

        // Include events that have already started (up to 5 min ago) so we don't miss them.
        String selection = CalendarContract.Events.DTSTART + " >= ? AND "
            + CalendarContract.Events.DTSTART + " <= ? AND "
            + CalendarContract.Events.DELETED + " = 0";
        String[] args = { String.valueOf(now - 300_000L), String.valueOf(windowEnd) };

        try (Cursor c = reactContext.getContentResolver().query(
                CalendarContract.Events.CONTENT_URI, projection, selection, args,
                CalendarContract.Events.DTSTART + " ASC")) {

            WritableArray result = Arguments.createArray();
            if (c != null) {
                while (c.moveToNext()) {
                    WritableMap ev = Arguments.createMap();
                    ev.putString("id", c.getString(0));
                    ev.putString("title", c.getString(1) != null ? c.getString(1) : "Untitled");
                    ev.putDouble("startMs", c.getDouble(2));
                    ev.putDouble("endMs", c.getDouble(3));
                    ev.putString("description", c.getString(4) != null ? c.getString(4) : "");
                    ev.putString("calendar", c.getString(5) != null ? c.getString(5) : "");
                    result.pushMap(ev);
                }
            }
            promise.resolve(result);
        } catch (Exception e) {
            promise.reject("ERROR", e.getMessage());
        }
    }

    // Saves the pre-analyzed block list for an event and schedules an exact alarm
    // so the session auto-starts even if the app is closed.
    @ReactMethod
    public void scheduleSessionAlarm(String eventId, String eventTitle,
                                     double startMs, double endMs,
                                     String domainsStr, Promise promise) {
        try {
            int durationSecs = (int) ((endMs - startMs) / 1000.0);

            SharedPreferences prefs = reactContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            prefs.edit()
                .putString("ev_" + eventId + "_title", eventTitle)
                .putString("ev_" + eventId + "_domains", domainsStr)
                .putInt("ev_" + eventId + "_duration", durationSecs)
                .apply();

            Intent intent = new Intent(reactContext, SessionAlarmReceiver.class);
            intent.putExtra("eventId", eventId);
            intent.putExtra("eventTitle", eventTitle);

            PendingIntent pi = PendingIntent.getBroadcast(reactContext,
                Math.abs(eventId.hashCode()), intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

            AlarmManager am = (AlarmManager) reactContext.getSystemService(Context.ALARM_SERVICE);
            if (am != null) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, (long) startMs, pi);
            }
            promise.resolve(true);
        } catch (Exception e) {
            promise.reject("ERROR", e.getMessage());
        }
    }

    @ReactMethod
    public void cancelSessionAlarm(String eventId, Promise promise) {
        try {
            Intent intent = new Intent(reactContext, SessionAlarmReceiver.class);
            PendingIntent pi = PendingIntent.getBroadcast(reactContext,
                Math.abs(eventId.hashCode()), intent,
                PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
            if (pi != null) {
                AlarmManager am = (AlarmManager) reactContext.getSystemService(Context.ALARM_SERVICE);
                if (am != null) am.cancel(pi);
                pi.cancel();
            }
            promise.resolve(true);
        } catch (Exception e) {
            promise.reject("ERROR", e.getMessage());
        }
    }
}
