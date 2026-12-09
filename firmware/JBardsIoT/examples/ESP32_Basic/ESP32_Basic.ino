/*
 * JBards IoT — Smart Greenhouse example (ESP32)
 *
 * Copy App ID + App Key from JBards IoT → Projects → your project → Connect hardware.
 * Flash the same sketch on as many boards as you like: each one adds itself.
 *
 * Datastreams (project "Smart Greenhouse"):
 *   V0 Temperature (°C)   device → app
 *   V1 Humidity (%)       device → app
 *   V2 Soil moisture (%)  device → app
 *   V3 Water pump         app → device (relay on GPIO 26)
 *   V4 Grow light 0-255   app → device (PWM on GPIO 25)
 *   V6 Console            both directions (terminal widget)
 *   V8 Light colour       app → device (#RRGGBB)
 */
#define JB_APP_ID   "JB-XXXXXXXX"
#define JB_APP_KEY  "jbk_your_app_key"

#include <JBardsIoT.h>

const char* WIFI_SSID = "your-wifi";
const char* WIFI_PASS = "your-password";

constexpr int PUMP_PIN = 26;
constexpr int LIGHT_PIN = 25;
constexpr int SOIL_ADC = 34;

JBardsIoT jb(JB_APP_ID, JB_APP_KEY);

void setup() {
  Serial.begin(115200);
  pinMode(PUMP_PIN, OUTPUT);
  ledcAttach(LIGHT_PIN, 5000, 8);   // ESP32 core 3.x

  jb.onWrite(V3, [](const JBParam& p) {
    digitalWrite(PUMP_PIN, p.asBool() ? HIGH : LOW);
    jb.virtualWrite(V6, String("pump ") + (p.asBool() ? "on" : "off"));
  });
  jb.onWrite(V4, [](const JBParam& p) { ledcWrite(LIGHT_PIN, constrain(p.asInt(), 0, 255)); });
  jb.onWrite(V8, [](const JBParam& p) {
    uint8_t r, g, b; p.asRGB(r, g, b);
    Serial.printf("colour -> %u,%u,%u\n", r, g, b);   // drive a WS2812 here
  });
  jb.onWrite(V6, [](const JBParam& p) {               // terminal commands
    String cmd = p.raw(); cmd.trim();
    if (cmd == "status") jb.virtualWrite(V6, "< heap " + String(ESP.getFreeHeap()) + " B, rssi " + String(WiFi.RSSI()));
    else if (cmd == "reboot") { jb.virtualWrite(V6, "< rebooting"); delay(500); ESP.restart(); }
    else if (!cmd.startsWith("<")) jb.virtualWrite(V6, "< unknown: " + cmd);
  });
  jb.onConnect([] { Serial.println("cloud connected"); });

  jb.setFirmwareVersion("2.4.1");
  jb.setDeviceName("Greenhouse");   // optional: name shown in the app on first connect
  jb.begin(WIFI_SSID, WIFI_PASS);
  jb.writeLocation(7, 14.5995, 120.9842);
}

void loop() {
  jb.run();

  static uint32_t last = 0;
  if (millis() - last >= 2000) {
    last = millis();
    float temperature = temperatureRead();                    // replace with DHT22/SHT31 reading
    float humidity = 60.0 + (esp_random() % 100) / 20.0;      // replace with sensor
    float soil = map(analogRead(SOIL_ADC), 4095, 1200, 0, 100);
    jb.virtualWrite(V0, temperature, 1);
    jb.virtualWrite(V1, humidity, 0);
    jb.virtualWrite(V2, constrain(soil, 0.0f, 100.0f), 0);
  }
}
