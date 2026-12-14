/*
  JBards IoT over MQTT (no JBards library needed: any MQTT client works).

  Needs: the JBards MQTT broker running (mqtt-bridge/ in the JBards repo) and the
  PubSubClient library (Library Manager: "PubSubClient" by Nick O'Leary).

  Fill in:
    DEVICE_ID    the device's id    (app → device → Info)
    DEVICE_TOKEN the board token    (app → device → Info)
    BROKER       the broker address your server admin gives you

  Topics (this board can only use its own):
    jb/d/DEVICE_ID/up/V0      send a value
    jb/d/DEVICE_ID/up         send several values: {"V0": 23.5, "V1": 1}
    jb/d/DEVICE_ID/down/V1    values set in the app or by automations (kept by the broker)
    jb/d/DEVICE_ID/status     "online" / "offline" (sent for you if the board drops off)
*/
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>

const char* WIFI_SSID    = "your-wifi";
const char* WIFI_PASS    = "your-wifi-password";
const char* DEVICE_ID    = "00000000-0000-0000-0000-000000000000";
const char* DEVICE_TOKEN = "your-board-token";
const char* BROKER       = "mqtt.example.com";
const uint16_t PORT      = 8883;      // 8883 = TLS (recommended), 1883 = plain
const int RELAY_PIN      = 2;          // V1 in the app turns this on and off

WiFiClientSecure net;                  // use WiFiClient for port 1883
PubSubClient mqtt(net);
String base;                           // "jb/d/<id>/"

void onMessage(char* topic, byte* payload, unsigned int len) {
  String t(topic), v;
  for (unsigned int i = 0; i < len; i++) v += (char)payload[i];
  Serial.printf("%s = %s\n", topic, v.c_str());
  if (t == base + "down/V1") digitalWrite(RELAY_PIN, v.toInt() ? HIGH : LOW);
}

void connectMqtt() {
  while (!mqtt.connected()) {
    Serial.print("MQTT… ");
    String will = base + "status";
    if (mqtt.connect(DEVICE_ID, DEVICE_ID, DEVICE_TOKEN, will.c_str(), 1, false, "offline")) {
      Serial.println("connected");
      mqtt.publish(will.c_str(), "online");
      mqtt.subscribe((base + "down/#").c_str(), 1);
    } else {
      Serial.printf("failed (%d), trying again in 5 s\n", mqtt.state());   // 4 or 5 = wrong id or token
      delay(5000);
    }
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(RELAY_PIN, OUTPUT);
  base = String("jb/d/") + DEVICE_ID + "/";
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) { delay(300); Serial.print('.'); }
  Serial.println(" WiFi ok");
  net.setInsecure();                   // simplest; for real products load your broker's CA with net.setCACert(...)
  mqtt.setServer(BROKER, PORT);
  mqtt.setCallback(onMessage);
  mqtt.setBufferSize(512);
}

void loop() {
  if (!mqtt.connected()) connectMqtt();
  mqtt.loop();

  static uint32_t last = 0;
  if (millis() - last > 10000) {       // every 10 s (stay under 120 messages a minute)
    last = millis();
    float temp = temperatureRead();    // the chip's own sensor, as an example
    mqtt.publish((base + "up/V0").c_str(), String(temp, 1).c_str());
    String many = String("{\"V2\":") + WiFi.RSSI() + ",\"V3\":" + (millis() / 1000) + "}";
    mqtt.publish((base + "up").c_str(), many.c_str());
  }
}
