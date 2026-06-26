# DeepWork — Android App (React Native)

## Requirements
- Node.js 18+
- Android Studio (https://developer.android.com/studio)
- Java 17 (bundled with Android Studio)
- Android SDK API 33+
- A physical Android device or emulator (API 26+)

## Setup

```bash
cd deepwork-android
npm install

# Connect your Android device via USB with USB debugging enabled, then:
npm run android
```

## Build release APK

```bash
cd android
./gradlew assembleRelease
# APK at: android/app/build/outputs/apk/release/app-release.apk
```

## How the locking works (Android)

### 1. VPN-based system-wide blocking
Uses Android's `VpnService` API — the same approach used by Freedom, 1.1.1.1, and NextDNS.

When a session starts:
- A local VPN tunnel captures **all device traffic**
- DNS queries (UDP port 53) are intercepted and parsed
- Blocked domains get an NXDOMAIN response — they simply don't resolve
- This works across **all apps** — Chrome, YouTube app, Instagram app, everything

### 2. Uninstall protection (Device Admin)
On first launch, the app requests Device Admin status.

Effect: Android **prevents uninstall** until Device Admin is explicitly revoked.

To remove the app, the user must:
1. Go to Settings → Security → Device Admin Apps
2. Deactivate DeepWork
3. Only then can they uninstall

This is the same mechanism used by enterprise MDM software. During a session, the deactivation screen shows a warning that a session is active.

### 3. Persistent foreground service
The VPN runs as a foreground service with an **ongoing notification** (cannot be dismissed).
Android will not kill foreground services in normal operation.

`onDestroy()` detects if a session is active and immediately restarts the service.

### 4. Boot recovery
`BootReceiver` catches `BOOT_COMPLETED` and restarts the VPN if a session was active when the phone was turned off.

### 5. No stop button
There is no "End session early" button in the UI. The session completes when the timer hits zero.

## Permissions explained
| Permission | Why |
|---|---|
| `BIND_VPN_SERVICE` | Required to create the VPN tunnel |
| `FOREGROUND_SERVICE` | Keep VPN alive in background |
| `RECEIVE_BOOT_COMPLETED` | Resume session after reboot |
| `BIND_DEVICE_ADMIN` | Uninstall protection |
| `POST_NOTIFICATIONS` | Show ongoing "session active" notification |
| `INTERNET` | AI goal analysis API calls |

## Notes
- The VPN intercepts DNS queries only, not HTTPS traffic content — no privacy concerns
- Works on Android 8.0 (Oreo) and above
- Does not require root
