# JBardsIoT — Arduino library for JBards IoT

Connect ESP32 / ESP8266 boards to JBards IoT. Boards register themselves with a
project's **App ID + App Key**, and can be set up entirely from a phone.

## Phone setup (built-in setup portal)

```cpp
#include <JBardsIoT.h>
JBardsIoT jb;                  // nothing secret in the code

void setup() { jb.begin(); }   // opens the "JBards-XXXX" hotspot when needed
void loop()  { jb.run(); }
```

1. Power the board. It creates a WiFi hotspot called **JBards-XXXX**.
2. Join it with a phone. The setup page opens by itself (or go to `http://192.168.4.1`).
3. Pick your WiFi, type the password, and paste the project's **Setup code**
   (JBards IoT → Projects → your project → Connect hardware → Copy setup code).
4. Tap **Connect**. The board joins your WiFi, checks the Setup code with the
   server, and only then saves everything. You see "All set!" or a plain-language error.

### What the setup portal does

| Feature | Details |
|---|---|
| Opens by itself on phones | DNS catch-all + redirects for Android, iOS and Windows connectivity checks |
| WiFi scan | Strongest first, signal bars, lock icon, duplicates merged, "Other network" for hidden SSIDs |
| One-field keys | `JB-XXXXXXXX:jbk_…` Setup code, or App ID and App Key separately |
| Test before save | Tries the WiFi password and the Setup code first; nothing is saved if either fails |
| Clear errors | Network not found / 2.4 GHz only, wrong password, wrong Setup code, no internet |
| Board name | Optional name shown in the app when the board first registers |
| Remembers everything | WiFi, keys and device token in flash (NVS on ESP32, EEPROM on ESP8266) |
| Skips re-registering | The device token is cached, so a normal boot goes straight to syncing |
| Self-healing | Saved WiFi down for 3 min → setup page reopens while it keeps retrying the old WiFi |
| Factory reset | Hold the BOOT button (GPIO 0) for 5 s → erase settings and restart into setup |
| Status LED | Fast blink = setup mode, slow blink = connecting, steady = online |
| Timeouts | Unused setup page restarts the board after 10 min (or goes back to retrying a known WiFi) |
| From the app | `jb.startSetup()` can be bound to a virtual pin, e.g. a "Change WiFi" switch |

### Options (call before `begin()`)

```cpp
jb.setStatusLed(2);                 // LED pin, -1 = off (default off)
jb.setSetupButton(0);               // reset button, -1 = off (default GPIO 0)
jb.setSetupPassword("12345678");    // protect the hotspot (8+ chars, default open)
jb.setSetupTimeout(10 * 60000);     // 0 = wait forever
jb.setSetupFallback(3 * 60000);     // 0 = never reopen setup automatically
jb.onSetupMode([](const char* ap) { /* show ap on a display */ });
jb.resetSettings();                 // erase WiFi + keys + token
```

## Keys in the code (developer mode)

```cpp
JBardsIoT jb("JB-1A2B3C4D", "jbk_...");
void setup() { jb.begin("wifi-name", "wifi-password"); }   // or jb.begin() to ask only for WiFi on the phone
```

## Server

`src/JBardsConfig.h` holds the JBards IoT server address and public key. It is set
once by whoever runs the platform; end users never change it.

Requires **ArduinoJson 7** (Library Manager).
