package com.deepwork;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.VpnService;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.ByteBuffer;
import java.util.HashSet;
import java.util.Set;

/**
 * DeepWorkVpnService
 *
 * Uses Android VpnService API to intercept ALL network traffic and block
 * requests to domains on the block list. Works system-wide across all apps.
 *
 * Strategy: Route all traffic through a local TUN interface. Parse DNS queries
 * (UDP port 53) and return NXDOMAIN for blocked domains, effectively making
 * them unreachable on the entire device.
 */
public class DeepWorkVpnService extends VpnService {

    private static final String TAG = "DeepWorkVPN";
    private static final String CHANNEL_ID = "deepwork_vpn";
    private static final int NOTIF_ID = 1001;

    // Shared with React Native module and alarm receiver
    public static Set<String> blockedDomains = new HashSet<>();
    public static boolean sessionActive = false;
    public static int remainingSeconds = 0;
    public static String sessionGoal = "";

    private ParcelFileDescriptor vpnInterface;
    private Thread vpnThread;
    private volatile boolean running = false;

    // Internal countdown — only active when session started from calendar alarm (no JS timer)
    private Handler timerHandler;
    private Runnable timerRunnable;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && "STOP".equals(intent.getAction())) {
            stopVpn();
            return START_NOT_STICKY;
        }
        if (intent != null && "TICK".equals(intent.getAction())) {
            remainingSeconds = intent.getIntExtra("remaining", remainingSeconds);
            refreshNotification();
            return START_STICKY;
        }

        // Started from calendar alarm — carry session params and run internal timer
        int sessionDuration = intent != null ? intent.getIntExtra("sessionDuration", 0) : 0;
        String goal = intent != null ? intent.getStringExtra("sessionGoal") : null;
        if (goal != null) sessionGoal = goal;
        if (sessionDuration > 0) remainingSeconds = sessionDuration;

        startForeground(NOTIF_ID, buildNotification());
        startVpn();

        if (sessionDuration > 0) startInternalTimer();
        return START_STICKY;
    }

    private void startInternalTimer() {
        timerHandler = new Handler(Looper.getMainLooper());
        timerRunnable = new Runnable() {
            @Override
            public void run() {
                if (!running || !sessionActive) return;
                if (remainingSeconds > 0) {
                    remainingSeconds--;
                    // Update notification every minute
                    if (remainingSeconds % 60 == 0) refreshNotification();
                    // Persist every 30s for boot recovery
                    if (remainingSeconds % 30 == 0) persistRemaining();
                    timerHandler.postDelayed(this, 1000);
                } else {
                    stopVpn();
                }
            }
        };
        timerHandler.postDelayed(timerRunnable, 1000);
    }

    private void persistRemaining() {
        getSharedPreferences("DeepWorkSession", MODE_PRIVATE).edit()
            .putInt("remainingSeconds", remainingSeconds)
            .apply();
    }

    void refreshNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(NOTIF_ID, buildNotification());
    }

    private void startVpn() {
        try {
            Builder builder = new Builder();
            builder.setSession("DeepWork Focus");

            // Route all IPv4 traffic through our VPN
            builder.addAddress("10.0.0.2", 32);
            builder.addRoute("0.0.0.0", 0);
            builder.addDnsServer("10.0.0.1"); // Our fake DNS

            // Allow the app itself to bypass VPN (needed for API calls)
            builder.addAllowedApplication(getPackageName());

            builder.setBlocking(true);
            vpnInterface = builder.establish();

            if (vpnInterface == null) {
                Log.e(TAG, "Failed to establish VPN interface");
                return;
            }

            running = true;
            vpnThread = new Thread(this::runVpnLoop, "DeepWorkVPN");
            vpnThread.start();

            Log.d(TAG, "VPN started, blocking " + blockedDomains.size() + " domains");
        } catch (Exception e) {
            Log.e(TAG, "Error starting VPN", e);
        }
    }

    private void runVpnLoop() {
        FileInputStream in = new FileInputStream(vpnInterface.getFileDescriptor());
        FileOutputStream out = new FileOutputStream(vpnInterface.getFileDescriptor());

        ByteBuffer packet = ByteBuffer.allocate(32767);

        while (running) {
            try {
                packet.clear();
                int length = in.read(packet.array());
                if (length <= 0) continue;

                packet.limit(length);

                // Check if this is a DNS query (UDP, dest port 53)
                if (isDnsQuery(packet)) {
                    String queriedDomain = extractDomain(packet);
                    if (queriedDomain != null && isBlocked(queriedDomain)) {
                        // Return NXDOMAIN — domain doesn't exist
                        byte[] nxdomain = buildNxDomainResponse(packet.array(), length);
                        if (nxdomain != null) {
                            out.write(nxdomain);
                            Log.d(TAG, "Blocked DNS: " + queriedDomain);
                            notifyBlocked(queriedDomain);
                            continue;
                        }
                    }
                }

                // Pass through non-blocked traffic
                out.write(packet.array(), 0, length);

            } catch (Exception e) {
                if (running) Log.e(TAG, "VPN loop error", e);
            }
        }
    }

    private boolean isDnsQuery(ByteBuffer packet) {
        if (packet.limit() < 28) return false;
        byte protocol = packet.get(9); // IP protocol field
        if (protocol != 17) return false; // UDP = 17

        // Check destination port = 53
        int ipHeaderLen = (packet.get(0) & 0x0F) * 4;
        int destPort = ((packet.get(ipHeaderLen + 2) & 0xFF) << 8) | (packet.get(ipHeaderLen + 3) & 0xFF);
        return destPort == 53;
    }

    private String extractDomain(ByteBuffer packet) {
        try {
            int ipHeaderLen = (packet.get(0) & 0x0F) * 4;
            int udpHeaderEnd = ipHeaderLen + 8;
            int dnsOffset = udpHeaderEnd + 12; // Skip DNS header

            StringBuilder domain = new StringBuilder();
            int pos = dnsOffset;
            byte[] data = packet.array();

            while (pos < packet.limit()) {
                int labelLen = data[pos] & 0xFF;
                if (labelLen == 0) break;
                if (domain.length() > 0) domain.append('.');
                pos++;
                for (int i = 0; i < labelLen && pos < packet.limit(); i++, pos++) {
                    domain.append((char) data[pos]);
                }
            }
            return domain.length() > 0 ? domain.toString().toLowerCase() : null;
        } catch (Exception e) {
            return null;
        }
    }

    private boolean isBlocked(String domain) {
        for (String blocked : blockedDomains) {
            if (domain.equals(blocked) || domain.endsWith("." + blocked)) return true;
        }
        return false;
    }

    private byte[] buildNxDomainResponse(byte[] query, int length) {
        // Build a minimal DNS NXDOMAIN response by flipping the QR bit
        // and setting RCODE=3 (NXDOMAIN) in the DNS header
        try {
            byte[] response = new byte[length];
            System.arraycopy(query, 0, response, 0, length);

            int ipHeaderLen = (query[0] & 0x0F) * 4;
            int udpStart = ipHeaderLen;
            int dnsStart = udpStart + 8;

            // Swap source/dest IP
            for (int i = 0; i < 4; i++) {
                byte tmp = response[12 + i];
                response[12 + i] = response[16 + i];
                response[16 + i] = tmp;
            }

            // Swap source/dest UDP port
            byte p0 = response[udpStart], p1 = response[udpStart + 1];
            response[udpStart] = response[udpStart + 2];
            response[udpStart + 1] = response[udpStart + 3];
            response[udpStart + 2] = p0;
            response[udpStart + 3] = p1;

            // Set DNS QR=1 (response), RCODE=3 (NXDOMAIN)
            response[dnsStart + 2] = (byte) 0x81; // QR + Opcode + AA + TC + RD
            response[dnsStart + 3] = (byte) 0x83; // RA + RCODE=3

            // Recalculate IP checksum
            recalcIpChecksum(response, ipHeaderLen);

            return response;
        } catch (Exception e) {
            return null;
        }
    }

    private void recalcIpChecksum(byte[] packet, int headerLen) {
        packet[10] = 0; packet[11] = 0;
        int sum = 0;
        for (int i = 0; i < headerLen; i += 2) {
            sum += ((packet[i] & 0xFF) << 8) | (packet[i + 1] & 0xFF);
        }
        while ((sum >> 16) != 0) sum = (sum & 0xFFFF) + (sum >> 16);
        sum = ~sum & 0xFFFF;
        packet[10] = (byte) (sum >> 8);
        packet[11] = (byte) (sum & 0xFF);
    }

    private void notifyBlocked(String domain) {
        // Send broadcast to React Native
        Intent i = new Intent("com.deepwork.DOMAIN_BLOCKED");
        i.putExtra("domain", domain);
        sendBroadcast(i);
    }

    private void stopVpn() {
        running = false;
        sessionActive = false;
        if (timerHandler != null && timerRunnable != null) timerHandler.removeCallbacks(timerRunnable);
        if (vpnThread != null) vpnThread.interrupt();
        try { if (vpnInterface != null) vpnInterface.close(); } catch (Exception e) { /* ignore */ }
        getSharedPreferences("DeepWorkSession", MODE_PRIVATE).edit().clear().apply();
        stopForeground(true);
        stopSelf();
    }

    private Notification buildNotification() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "DeepWork Session", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("Focus session is active");
            getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }

        Intent openApp = new Intent(this, MainActivity.class);
        PendingIntent pending = PendingIntent.getActivity(this, 0, openApp,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        String timeText = remainingSeconds > 0
            ? formatTime(remainingSeconds) + " remaining — stay focused"
            : "Distractions are blocked. Stay focused.";
        String notifTitle = (sessionGoal != null && !sessionGoal.isEmpty())
            ? "🔒 " + sessionGoal
            : "🔒 DeepWork — Session Active";

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(notifTitle)
            .setContentText(timeText)
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setContentIntent(pending)
            .setOngoing(true)
            .build();
    }

    private String formatTime(int secs) {
        int h = secs / 3600;
        int m = (secs % 3600) / 60;
        int s = secs % 60;
        if (h > 0) return String.format("%d:%02d:%02d", h, m, s);
        return String.format("%02d:%02d", m, s);
    }

    @Override
    public void onDestroy() {
        // If session is still active, restart the service
        // This makes it resistant to being killed
        if (sessionActive) {
            Intent restart = new Intent(this, DeepWorkVpnService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(restart);
            } else {
                startService(restart);
            }
        }
        super.onDestroy();
    }
}
