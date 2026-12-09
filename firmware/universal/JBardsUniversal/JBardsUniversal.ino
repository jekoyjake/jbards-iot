/*
 * JBards IoT — Universal firmware
 *
 * One build per chip family, installed from the web app
 * (Projects → your project → Connect hardware → Install firmware). Nobody writes code:
 *   - WiFi and project: the phone setup page (scan the QR code)
 *   - pins and sensors: Projects → your project → Hardware. The board downloads the
 *     setup while it syncs, saves it, and restarts to apply it (a few seconds).
 *
 * Works on every Wi-Fi ESP32: ESP32, ESP32-S2, ESP32-S3, ESP32-C3, ESP32-C5, ESP32-C6, ESP32-C61.
 *
 * Setup format (templates.io_config):
 *   { "led": 2, "button": 0,
 *     "pins": [ { "gpio": 26, "mode": "out", "v": 0, "inv": false },
 *               { "gpio": 4,  "mode": "in",  "v": 1, "pull": "up", "inv": true },
 *               { "gpio": 34, "mode": "analog", "v": 2, "unit": "pct", "every": 5 },
 *               { "gpio": 25, "mode": "pwm", "v": 3 },
 *               { "gpio": 13, "mode": "servo", "v": 4 },
 *               { "gpio": 27, "mode": "dht22", "v": 5, "v2": 6, "every": 10 },
 *               { "gpio": 14, "mode": "ds18b20", "v": 7, "every": 10 } ] }
 */
#include <JBardsIoT.h>
#include <Preferences.h>
#include <driver/gpio.h>
#include <DHT.h>

// The OneWire library doesn't support these chips yet: no DS18B20 there.
#if defined(CONFIG_IDF_TARGET_ESP32C5) || defined(CONFIG_IDF_TARGET_ESP32C6) || defined(CONFIG_IDF_TARGET_ESP32C61) || defined(CONFIG_IDF_TARGET_ESP32H2)
#define JBU_DS18B20 0
#else
#define JBU_DS18B20 1
#include <OneWire.h>
#include <DallasTemperature.h>
#endif

#define JBU_VERSION "universal-1.0.0"

// BOOT button of the usual dev boards (hold 5 s to open the setup page again).
#if defined(CONFIG_IDF_TARGET_ESP32C3) || defined(CONFIG_IDF_TARGET_ESP32C6) || defined(CONFIG_IDF_TARGET_ESP32C61) || defined(CONFIG_IDF_TARGET_ESP32H2)
constexpr int DEFAULT_BOOT_PIN = 9;
#elif defined(CONFIG_IDF_TARGET_ESP32C5)
constexpr int DEFAULT_BOOT_PIN = 28;
#else
constexpr int DEFAULT_BOOT_PIN = 0;
#endif

constexpr int MAX_IO = 24;
constexpr size_t MAX_SETUP_BYTES = 3800;   // NVS string limit is ~4000

enum class Mode : uint8_t { None, Out, In, Analog, Pwm, Servo, Dht11, Dht22, Ds18b20 };

struct Io {
  Mode mode = Mode::None;
  int gpio = -1;
  uint8_t v = 0, v2 = 255;      // datastreams; v2 = DHT humidity (255 = none)
  bool inv = false;             // out: on = LOW · in: LOW reads as 1
  uint8_t pull = 0;             // in: 0 none, 1 up, 2 down
  uint8_t unit = 0;             // analog: 0 raw (0–4095), 1 percent, 2 millivolts
  uint32_t everyMs = 5000;      // sensors: time between readings
  // runtime
  int last = -1, raw = -1;
  uint32_t changedAt = 0, nextAt = 0;
  bool converting = false;
  DHT* dht = nullptr;
#if JBU_DS18B20
  DallasTemperature* ds = nullptr;
#endif
};

JBardsIoT jb;
Io io[MAX_IO];
int ioCount = 0;
String ioVer;   // version of the setup in use, "" = none received yet

/* ---------------- helpers ---------------- */

Mode parseMode(const char* m) {
  if (!m) return Mode::None;
  if (!strcmp(m, "out")) return Mode::Out;
  if (!strcmp(m, "in")) return Mode::In;
  if (!strcmp(m, "analog")) return Mode::Analog;
  if (!strcmp(m, "pwm")) return Mode::Pwm;
  if (!strcmp(m, "servo")) return Mode::Servo;
  if (!strcmp(m, "dht11")) return Mode::Dht11;
  if (!strcmp(m, "dht22")) return Mode::Dht22;
  if (!strcmp(m, "ds18b20")) return Mode::Ds18b20;
  return Mode::None;
}

bool needsOutput(Mode m) { return m == Mode::Out || m == Mode::Pwm || m == Mode::Servo; }

void servoWrite(int gpio, int angle) {
  angle = constrain(angle, 0, 180);
  uint32_t us = map(angle, 0, 180, 500, 2500);   // pulse width
  ledcWrite(gpio, us * 16384UL / 20000UL);        // 50 Hz, 14-bit
}

/* ---------------- setup storage ---------------- */

void loadSetup(String& json) {
  Preferences p;
  if (p.begin("jbu", true)) {
    json = p.getString("cfg", "{}");
    ioVer = p.getString("ver", "");
    p.end();
  } else {
    json = "{}";
  }
}

bool saveSetup(const String& json, const String& ver) {
  Preferences p;
  if (!p.begin("jbu", false)) return false;
  bool ok = p.putString("cfg", json) == json.length() && p.putString("ver", ver) == ver.length();
  p.end();
  return ok;
}

/* ---------------- apply the setup ---------------- */

void applySetup(const String& json) {
  JsonDocument doc;
  if (deserializeJson(doc, json)) { Serial.println("[JBU] saved setup is unreadable, ignoring it"); return; }

  jb.setSetupButton(doc["button"] | DEFAULT_BOOT_PIN);
  int led = doc["led"] | -1;
  if (led >= 0 && GPIO_IS_VALID_OUTPUT_GPIO(led)) jb.setStatusLed(led, !(doc["led_inv"] | false));

  for (JsonObjectConst p : doc["pins"].as<JsonArrayConst>()) {
    if (ioCount >= MAX_IO) break;
    Io& c = io[ioCount];
    c.mode = parseMode(p["mode"]);
    c.gpio = p["gpio"] | -1;
    c.v = p["v"] | 0;
    c.v2 = p["v2"] | 255;
    c.inv = p["inv"] | false;
    const char* pull = p["pull"] | "";
    c.pull = !strcmp(pull, "up") ? 1 : !strcmp(pull, "down") ? 2 : 0;
    const char* unit = p["unit"] | "raw";
    c.unit = !strcmp(unit, "pct") ? 1 : !strcmp(unit, "mv") ? 2 : 0;
    c.everyMs = constrain((int)(p["every"] | 5), 1, 3600) * 1000UL;

    if (c.mode == Mode::None || c.v >= JB_MAX_PINS || !GPIO_IS_VALID_GPIO(c.gpio) ||
        (needsOutput(c.mode) && !GPIO_IS_VALID_OUTPUT_GPIO(c.gpio))) {
      Serial.printf("[JBU] skipping GPIO %d: not usable for this on %s\n", c.gpio, ESP.getChipModel());
      c.mode = Mode::None;
      continue;
    }

    switch (c.mode) {
      case Mode::Out:
        pinMode(c.gpio, OUTPUT);
        digitalWrite(c.gpio, c.inv ? HIGH : LOW);   // start off
        jb.onWrite(c.v, [&c](const JBParam& v) {
          bool on = v.asBool();
          digitalWrite(c.gpio, (on != c.inv) ? HIGH : LOW);
          Serial.printf("[JBU] app/automation: V%d = %s  ->  GPIO %d %s (pin %s)\n", c.v, v.asString(), c.gpio, on ? "ON" : "OFF", ((on != c.inv) ? "HIGH" : "LOW"));
        });
        break;
      case Mode::In:
        pinMode(c.gpio, c.pull == 1 ? INPUT_PULLUP : c.pull == 2 ? INPUT_PULLDOWN : INPUT);
        break;
      case Mode::Analog:
        pinMode(c.gpio, INPUT);
        break;
      case Mode::Pwm:
        analogWrite(c.gpio, 0);
        jb.onWrite(c.v, [&c](const JBParam& v) {
          int duty = constrain(v.asInt(), 0, 255);
          analogWrite(c.gpio, duty);
          Serial.printf("[JBU] app/automation: V%d = %s  ->  GPIO %d dimmer %d/255\n", c.v, v.asString(), c.gpio, duty);
        });
        break;
      case Mode::Servo:
        ledcAttach(c.gpio, 50, 14);
        jb.onWrite(c.v, [&c](const JBParam& v) {
          servoWrite(c.gpio, v.asInt());
          Serial.printf("[JBU] app/automation: V%d = %s  ->  GPIO %d servo %d deg\n", c.v, v.asString(), c.gpio, constrain(v.asInt(), 0, 180));
        });
        break;
      case Mode::Dht11:
      case Mode::Dht22:
        c.dht = new DHT(c.gpio, c.mode == Mode::Dht11 ? DHT11 : DHT22);
        c.dht->begin();
        c.everyMs = max<uint32_t>(c.everyMs, 2000);   // DHT sensors need 2 s between reads
        break;
      case Mode::Ds18b20:
#if JBU_DS18B20
        c.ds = new DallasTemperature(new OneWire(c.gpio));
        c.ds->begin();
        c.ds->setWaitForConversion(false);
        break;
#else
        Serial.printf("[JBU] DS18B20 isn't supported on %s yet, skipping GPIO %d\n", ESP.getChipModel(), c.gpio);
        c.mode = Mode::None;
        continue;
#endif
      default: break;
    }
    Serial.printf("[JBU] GPIO %d → %s on V%d\n", c.gpio, (const char*)(p["mode"] | "?"), c.v);
    ioCount++;
  }
}

/* ---------------- read inputs and sensors ---------------- */

void sendInput(Io& c) {
  int raw = digitalRead(c.gpio);
  int val = c.inv ? !raw : raw;
  c.last = val;
  jb.virtualWrite(c.v, val);
  Serial.printf("[JBU] GPIO %d reads %s  ->  V%d = %d (sent with the next sync)\n", c.gpio, raw ? "HIGH" : "LOW", c.v, val);
}

void pollIo() {
  uint32_t now = millis();
  for (int i = 0; i < ioCount; i++) {
    Io& c = io[i];
    switch (c.mode) {
      case Mode::In: {
        int raw = digitalRead(c.gpio);
        if (raw != c.raw) { c.raw = raw; c.changedAt = now; }                       // debounce: 30 ms stable
        else if (now - c.changedAt > 30 && (c.inv ? !raw : raw) != c.last) sendInput(c);
        break;
      }
      case Mode::Analog:
        if ((int32_t)(now - c.nextAt) >= 0) {
          c.nextAt = now + c.everyMs;
          if (c.unit == 2) {
            long mv = analogReadMilliVolts(c.gpio);
            jb.virtualWrite(c.v, mv);
            Serial.printf("[JBU] GPIO %d analog %ld mV  ->  V%d\n", c.gpio, mv, c.v);
          } else {
            int r = analogRead(c.gpio);
            if (c.unit == 1) jb.virtualWrite(c.v, r * 100.0f / 4095.0f, 1); else jb.virtualWrite(c.v, r);
            Serial.printf("[JBU] GPIO %d analog %d/4095  ->  V%d\n", c.gpio, r, c.v);
          }
        }
        break;
      case Mode::Dht11:
      case Mode::Dht22:
        if ((int32_t)(now - c.nextAt) >= 0) {
          c.nextAt = now + c.everyMs;
          float t = c.dht->readTemperature(), h = c.dht->readHumidity();
          if (!isnan(t)) jb.virtualWrite(c.v, t, 1);
          if (!isnan(h) && c.v2 < JB_MAX_PINS) jb.virtualWrite(c.v2, h, 1);
          if (!isnan(t) || !isnan(h)) Serial.printf("[JBU] GPIO %d DHT: %.1f C -> V%d, %.1f %% -> V%d\n", c.gpio, t, c.v, h, c.v2);
          if (isnan(t) && isnan(h)) Serial.printf("[JBU] no reading from the DHT on GPIO %d\n", c.gpio);
        }
        break;
#if JBU_DS18B20
      case Mode::Ds18b20:
        if (!c.converting && (int32_t)(now - c.nextAt) >= 0) {   // start a reading (non-blocking)
          c.ds->requestTemperatures();
          c.converting = true;
          c.changedAt = now;
        } else if (c.converting && now - c.changedAt >= 800) {     // 12-bit conversion takes 750 ms
          c.converting = false;
          c.nextAt = c.changedAt + c.everyMs;
          float t = c.ds->getTempCByIndex(0);
          if (t != DEVICE_DISCONNECTED_C) { jb.virtualWrite(c.v, t, 2); Serial.printf("[JBU] GPIO %d DS18B20: %.2f C -> V%d\n", c.gpio, t, c.v); }
          else Serial.printf("[JBU] no DS18B20 found on GPIO %d\n", c.gpio);
        }
        break;
#endif
      default: break;
    }
  }
}

/* ---------------- main ---------------- */

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.printf("\n[JBU] JBards IoT %s on %s\n", JBU_VERSION, ESP.getChipModel());

  analogReadResolution(12);
  String json;
  loadSetup(json);
  applySetup(json);

  jb.setFirmwareVersion(JBU_VERSION);
  jb.onSetupMode([](const char* ap) { Serial.printf("[JBU] setup: join WiFi \"%s\" and scan the QR code\n", ap); });
  jb.onDisconnect([] { Serial.println("[JBU] OFFLINE: lost the server, retrying (outputs keep their state)"); });
  jb.onConnect([] {   // report every input's current state when (re)connected
    Serial.printf("[JBU] ONLINE: syncing with the server, %d pin(s) set up\n", ioCount);
    for (int i = 0; i < ioCount; i++) if (io[i].mode == Mode::In) sendInput(io[i]);
  });

  // Ask for the project's pin setup with every sync; apply it when it changes.
  jb.onSyncRequest([](JsonObject meta) { meta["io_ver"] = ioVer; });
  jb.onSyncReply([](JsonObjectConst r) {
    if (!r["io_ver"].is<const char*>() && !r["io_ver"].is<long long>()) return;
    String ver = r["io_ver"].as<String>();
    if (ver == ioVer) return;
    String cfg;
    serializeJson(r["io"], cfg);
    if (cfg.length() > MAX_SETUP_BYTES || !saveSetup(cfg, ver)) {
      Serial.println("[JBU] the new pin setup is too large to store; keeping the old one");
      ioVer = ver;   // don't ask again until it changes
      return;
    }
    Serial.println("[JBU] new pin setup received, restarting to apply it");
    delay(300);
    ESP.restart();
  });

  if (ioCount == 0) Serial.println("[JBU] no pins set up yet: add them in the app under Projects -> your project -> Hardware");
  jb.begin();
}

void loop() {
  jb.run();
  pollIo();
}
