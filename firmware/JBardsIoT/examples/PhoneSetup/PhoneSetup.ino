/*
 * JBards IoT — Phone setup (no WiFi or keys in the code)
 *
 * Flash this once. Then, on your phone:
 *   1. Join the WiFi called "JBards-XXXX" (it appears when the board is new).
 *   2. The setup page opens by itself (or visit http://192.168.4.1).
 *   3. Pick your home WiFi, type its password, paste your project's Setup code
 *      (JBards IoT → Projects → your project → Connect hardware → Copy setup code).
 *   4. Tap Connect. The board checks everything and shows "All set!".
 *
 * The same .bin works for every board and every customer: nothing secret is
 * compiled in. Hold the BOOT button for 5 seconds to erase the settings and
 * open the setup page again (new router, new owner…).
 */
#include <JBardsIoT.h>

constexpr int RELAY_PIN = 26;
#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

JBardsIoT jb;   // empty: WiFi + Setup code come from the phone

void setup() {
  Serial.begin(115200);
  pinMode(RELAY_PIN, OUTPUT);

  jb.setStatusLed(LED_BUILTIN);         // fast blink = setup mode, slow = connecting, on = online
  jb.setSetupButton(0);                 // BOOT button: hold 5 s to reset WiFi + Setup code
  // jb.setSetupPassword("12345678");   // optional: protect the setup hotspot
  jb.onSetupMode([](const char* ap) { Serial.printf("Join WiFi \"%s\" with your phone\n", ap); });

  jb.onWrite(V0, [](const JBParam& p) { digitalWrite(RELAY_PIN, p.asBool()); });
  jb.onWrite(V9, [](const JBParam& p) { if (p.asBool()) jb.startSetup(); });   // optional: "Change WiFi" switch in the app

  jb.setFirmwareVersion("1.0.0");
  jb.begin();
}

void loop() {
  jb.run();

  static uint32_t last = 0;
  if (millis() - last > 5000) {
    last = millis();
    jb.virtualWrite(V1, WiFi.RSSI());   // signal strength, handy for a Value widget
  }
}
