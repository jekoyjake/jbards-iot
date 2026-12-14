/*
 * JBards IoT — Universal firmware
 *
 * One build per chip family, installed from the web app
 * (Projects → your project → Connect hardware → Install firmware). Nobody writes code:
 *   - WiFi and project: the phone setup page (scan the QR code)
 *   - pins and sensors: Projects → your project → Hardware
 *   - on-board logic:   Projects → your project → Logic
 * The board downloads the setup while it syncs, saves it, and restarts to apply it.
 *
 * Works on every Wi-Fi ESP32: ESP32, ESP32-S2, ESP32-S3, ESP32-C3, ESP32-C5, ESP32-C6.
 *
 * Two tasks:
 *   - the engine task owns the pins and runs the rules every 2 ms. It never waits for the
 *     network, so buttons, sensors and rules keep working with no WiFi or internet.
 *   - loop() talks to the server (jb.run). App writes go to the engine through `inbox`,
 *     values the engine wants to report come back through `outbox`.
 *
 * Setup format (templates.io_config):
 *   { "led": 2, "button": 0, "tz": 480,
 *     "pins": [ { "gpio": 26, "mode": "out", "v": 0, "inv": false },
 *               { "gpio": 4,  "mode": "in",  "v": 1, "pull": "up", "inv": true },
 *               { "gpio": 34, "mode": "analog", "v": 2, "unit": "pct", "every": 5 },
 *               { "gpio": 25, "mode": "pwm", "v": 3 },
 *               { "gpio": 13, "mode": "servo", "v": 4 },
 *               { "gpio": 27, "mode": "dht22", "v": 5, "v2": 6, "every": 10 },
 *               { "gpio": 14, "mode": "ds18b20", "v": 7, "every": 10 } ],
 *     "rules": [ { "name": "Button lights lamp", "on": true,
 *                  "when": { "type": "on", "v": 1 },              // on | off | change | above | below | every | time | boot
 *                  "if":   [ { "v": 5, "op": ">", "x": 30 } ],    // optional, all must be true
 *                  "do":   [ { "type": "set", "v": 0, "x": 1 },   // set | toggle | pulse | wait
 *                            { "type": "wait", "secs": 5 },
 *                            { "type": "set", "v": 0, "x": 0 },
 *                            { "type": "cmd", "m": "m1", "cmd": "show", "line": 1, "text": "Temp {V5} C" },   // {V5} = current value of V5
 *                            { "type": "cmd", "m": "m2", "cmd": "sms", "to": "+639171234567", "text": "Door open!" } ] },
 *                { "when": { "type": "msg", "m": "m2", "text": "PUMP ON" }, "do": [ … ] } ],       // a module says something
 *     "i2c": { "sda": 21, "scl": 22, "khz": 100 }, "spi": { "sck": 18, "miso": 19, "mosi": 23 },
 *     "modules": [ { "id": "m1", "type": "oled", "addr": 60, "opt": { "chip": "ssd1306" } },
 *                  { "id": "m2", "type": "gsm", "pins": { "rx": 16, "tx": 17 }, "baud": 9600, "con": 20 },
 *                  { "id": "m3", "type": "bme280", "addr": 118, "every": 10, "out": { "temp": 9, "hum": 10 } } ] }
 * Every module type and its settings: JBUModules.h (and the app's modules-catalog.ts).
 */
#include <JBardsIoT.h>
#include <Preferences.h>
#include <driver/gpio.h>
#include <time.h>
#include <DHT.h>
#include "JBUModules.h"

// The OneWire library doesn't support these chips yet: no DS18B20 there.
#if defined(CONFIG_IDF_TARGET_ESP32C5) || defined(CONFIG_IDF_TARGET_ESP32C6) || defined(CONFIG_IDF_TARGET_ESP32C61) || defined(CONFIG_IDF_TARGET_ESP32H2)
#define JBU_DS18B20 0
#else
#define JBU_DS18B20 1
#include <OneWire.h>
#include <DallasTemperature.h>
#endif

#define JBU_VERSION "universal-1.7.0"

// BOOT button of the usual dev boards (hold 5 s to open the setup page again).
#if defined(CONFIG_IDF_TARGET_ESP32C3) || defined(CONFIG_IDF_TARGET_ESP32C6) || defined(CONFIG_IDF_TARGET_ESP32C61) || defined(CONFIG_IDF_TARGET_ESP32H2)
constexpr int DEFAULT_BOOT_PIN = 9;
#elif defined(CONFIG_IDF_TARGET_ESP32C5)
constexpr int DEFAULT_BOOT_PIN = 28;
#else
constexpr int DEFAULT_BOOT_PIN = 0;
#endif

constexpr int MAX_IO = 24;
constexpr size_t MAX_SETUP_BYTES = 7900;   // matches the server's limit on io_config
constexpr int MAX_RULES = 32;
constexpr int MAX_ACTIONS = 128;
constexpr int MAX_CONDS = 3;
constexpr int MAX_RUNNERS = MAX_RULES;     // one per rule (a rule restarts instead of stacking), so every rule can wait at once
constexpr int MAX_TIMERS = 16;             // pending "pulse" switch-offs
constexpr size_t TEXT_POOL = 3072;         // texts of all rules (SMS, display lines, commands)

/* ================================================================== */
/*  Pins                                                               */
/* ================================================================== */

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
String ioVer;                    // version of the setup in use, "" = none received yet
int tzMinutes = 0;               // the project's timezone (minutes east of UTC), for "at time" rules
int8_t ioOfV[JB_MAX_PINS];       // datastream → index in io[] (-1 = no pin)

/* ================================================================== */
/*  Rules                                                              */
/* ================================================================== */

enum class Trig : uint8_t { None, On, Off, Change, Above, Below, Every, Time, Boot, Msg };
enum class Act : uint8_t { Set, Toggle, Pulse, Wait, Cmd };
enum class Src : uint8_t { Hw, App, Rule, Timer };

struct Cond { uint8_t v; uint8_t op; float x; };   // op: 0 >  1 >=  2 <  3 <=  4 ==  5 !=
struct Action {
  Act a; uint8_t v; float x; uint32_t ms;
  uint16_t text = 0xFFFF, to = 0xFFFF;   // offsets in textPool
  uint8_t line = 0, mod = 255;            // Cmd: module index
  int16_t reg = -1;
  char cmd[10] = "";
};
struct Rule {
  bool on = true;
  Trig t = Trig::None;
  uint8_t v = 255;
  float x = 0;
  uint32_t everyMs = 0;
  int16_t atMin = -1;           // minute of the day
  uint8_t days = 0x7F;          // bit 0 = Sunday
  uint8_t nCond = 0;
  Cond cond[MAX_CONDS];
  uint8_t a0 = 0, nAct = 0;     // actions[a0 .. a0+nAct)
  uint8_t mod = 255;            // Msg: module index
  uint16_t text = 0xFFFF;       // Msg: text it must contain
  char name[32] = "";
  // runtime
  uint32_t nextAt = 0;
  int32_t lastDay = -1;
};
struct Runner { int8_t rule = -1; uint8_t next = 0; uint32_t at = 0; };
struct Timer { bool used = false; uint8_t v = 0; float x = 0; uint32_t at = 0; };

Rule rules[MAX_RULES];
int ruleCount = 0;
Action actions[MAX_ACTIONS];
int actionCount = 0;
Runner runners[MAX_RUNNERS];
Timer timers[MAX_TIMERS];
char textPool[TEXT_POOL];
size_t textUsed = 0;

/* ---------- modules ---------- */
Module* mods[MAX_MODULES];
int modCount = 0;
bool modOwned[JB_MAX_PINS];      // datastreams a module writes (the board is the source)

/** Module → engine: readings, texts, "says". */
struct ModEvt { uint8_t kind, v, mi, dec; float x; char text[160]; };   // kind: 0 reading, 1 text, 2 says
enum : uint8_t { EvReading, EvText, EvSay };
QueueHandle_t evq;
/** Engine → loop(): text values for the server (console lines, card IDs, locations). */
struct TextOut { uint8_t v; char text[160]; };
QueueHandle_t textq;
char* strVal[JB_MAX_PINS];       // last text of a datastream, for {Vn} in texts (engine task)

void modReading(uint8_t v, float x, uint8_t dec) {
  if (v >= JB_MAX_PINS || isnan(x) || isinf(x)) return;
  ModEvt e{};
  e.kind = EvReading; e.v = v; e.x = x; e.dec = dec;
  xQueueSend(evq, &e, pdMS_TO_TICKS(20));
}
void modText(uint8_t v, const char* s) {
  if (v >= JB_MAX_PINS) return;
  ModEvt e{};
  e.kind = EvText; e.v = v;
  strlcpy(e.text, s, sizeof e.text);
  xQueueSend(evq, &e, pdMS_TO_TICKS(20));
}
void modEvent(uint8_t mi, const char* text) {
  ModEvt e{};
  e.kind = EvSay; e.mi = mi;
  strlcpy(e.text, text, sizeof e.text);
  xQueueSend(evq, &e, pdMS_TO_TICKS(20));
}
int moduleIndex(const char* id) {
  for (int i = 0; i < modCount; i++) if (id && !strcmp(mods[i]->id, id)) return i;
  return -1;
}

/* ---------- contacts: this device's phone numbers for the project's names (Devices -> Settings) ---------- */
constexpr int MAX_CONTACTS = 8;
struct Contact { char name[20]; char num[20]; };
Contact contacts[MAX_CONTACTS];
int nContacts = 0;
String ctVer;                    // version of the contacts we have ("" = none yet)
portMUX_TYPE ctMux = portMUX_INITIALIZER_UNLOCKED;

/** Last 9 digits: "+639171234567" and "09171234567" are the same phone. */
static void phoneKey(const char* n, char* out) {
  char d[24];
  int k = 0;
  for (const char* p = n; *p && k < 23; p++) if (isdigit((unsigned char)*p)) d[k++] = *p;
  d[k] = 0;
  strlcpy(out, k > 9 ? d + k - 9 : d, 10);
}
bool contactNumber(const char* name, char* out, size_t cap) {
  bool found = false;
  portENTER_CRITICAL(&ctMux);
  for (int i = 0; i < nContacts; i++) if (!strcasecmp(contacts[i].name, name) && contacts[i].num[0]) { strlcpy(out, contacts[i].num, cap); found = true; break; }
  portEXIT_CRITICAL(&ctMux);
  return found;
}
bool isContact(const char* number) {
  char a[10], b[10];
  phoneKey(number, a);
  if (strlen(a) < 7) return false;
  bool found = false;
  portENTER_CRITICAL(&ctMux);
  for (int i = 0; i < nContacts && !found; i++) { phoneKey(contacts[i].num, b); found = !strcmp(a, b); }
  portEXIT_CRITICAL(&ctMux);
  return found;
}
int contactCount() { return nContacts; }

/** { "Owner": "+639171234567", … } → the contacts in use. */
void applyContacts(JsonObjectConst j, bool quiet) {
  Contact tmp[MAX_CONTACTS];
  int n = 0;
  String names;
  for (JsonPairConst kv : j) {
    if (n >= MAX_CONTACTS) break;
    const char* num = kv.value() | "";
    if (!*num) continue;
    strlcpy(tmp[n].name, kv.key().c_str(), sizeof tmp[n].name);
    strlcpy(tmp[n].num, num, sizeof tmp[n].num);
    names += (n ? ", " : "") + String(tmp[n].name);
    n++;
  }
  portENTER_CRITICAL(&ctMux);
  memcpy(contacts, tmp, sizeof tmp);
  nContacts = n;
  portEXIT_CRITICAL(&ctMux);
  if (!quiet) Serial.printf("[JBU] contacts: %s\n", n ? names.c_str() : "none set for this device");
}
void loadContacts() {
  Preferences p;
  if (!p.begin("jbu", true)) return;
  String json = p.getString("ct", "{}");
  ctVer = p.getString("ctver", "");
  p.end();
  JsonDocument doc;
  if (!deserializeJson(doc, json)) applyContacts(doc.as<JsonObjectConst>(), true);
}
void saveContacts(JsonObjectConst j, const String& ver) {
  String json;
  serializeJson(j, json);
  Preferences p;
  if (!p.begin("jbu", false)) return;
  p.putString("ct", json);
  p.putString("ctver", ver);
  p.end();
}

/** Keep a rule's text; returns its offset in textPool (0xFFFF when it doesn't fit). */
uint16_t keepText(const char* t) {
  size_t n = strlen(t) + 1;
  if (textUsed + n > TEXT_POOL) { Serial.println("[JBU] rule texts are too long all together: some were left out"); return 0xFFFF; }
  memcpy(textPool + textUsed, t, n);
  uint16_t at = textUsed;
  textUsed += n;
  return at;
}
const char* textAt(uint16_t at) { return at == 0xFFFF ? "" : textPool + at; }

// Current value of every datastream, as the engine knows it. Owned by the engine task.
float val[JB_MAX_PINS];
bool known[JB_MAX_PINS];
uint8_t depth = 0;               // rule → action → rule… nesting guard

uint32_t setAt[JB_MAX_PINS];     // millis() of each datastream's last value

bool engineValue(uint8_t v, float& x) {   // for the SD logger (another task: a float read is atomic)
  if (v >= JB_MAX_PINS || !known[v]) return false;
  x = val[v];
  return true;
}
/** A value no older than maxAgeMs (the drive module's distance sensors). */
bool engineFresh(uint8_t v, float& x, uint32_t maxAgeMs) {
  if (v >= JB_MAX_PINS || !known[v] || millis() - setAt[v] > maxAgeMs) return false;
  x = val[v];
  return true;
}

/* ---------- mailboxes between the engine task and loop() (latest value per datastream wins) ---------- */

portMUX_TYPE boxMux = portMUX_INITIALIZER_UNLOCKED;
float inVal[JB_MAX_PINS];  uint64_t inDirty = 0;                       // app → engine
float outVal[JB_MAX_PINS]; uint8_t outDec[JB_MAX_PINS]; uint64_t outDirty = 0;   // engine → server
volatile bool resendInputs = false;
static_assert(JB_MAX_PINS <= 64, "the mailboxes use one 64-bit mask");

void postToEngine(uint8_t v, float x) {
  portENTER_CRITICAL(&boxMux);
  inVal[v] = x; inDirty |= (1ULL << v);
  portEXIT_CRITICAL(&boxMux);
}
void report(uint8_t v, float x, uint8_t dec) {
  portENTER_CRITICAL(&boxMux);
  outVal[v] = x; outDec[v] = dec; outDirty |= (1ULL << v);
  portEXIT_CRITICAL(&boxMux);
}

/* ================================================================== */
/*  Helpers                                                            */
/* ================================================================== */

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
bool isOutput(uint8_t v) { return v < JB_MAX_PINS && ioOfV[v] >= 0 && needsOutput(io[ioOfV[v]].mode); }
bool isDeviceOwned(uint8_t v) {   // inputs and sensors: the board is the source of truth
  if (v >= JB_MAX_PINS) return false;
  for (int i = 0; i < ioCount; i++) if (!needsOutput(io[i].mode) && (io[i].v == v || io[i].v2 == v)) return true;
  return modOwned[v];
}

Trig parseTrig(const char* t) {
  if (!t) return Trig::None;
  if (!strcmp(t, "on")) return Trig::On;
  if (!strcmp(t, "off")) return Trig::Off;
  if (!strcmp(t, "change")) return Trig::Change;
  if (!strcmp(t, "above")) return Trig::Above;
  if (!strcmp(t, "below")) return Trig::Below;
  if (!strcmp(t, "every")) return Trig::Every;
  if (!strcmp(t, "time")) return Trig::Time;
  if (!strcmp(t, "boot")) return Trig::Boot;
  if (!strcmp(t, "msg")) return Trig::Msg;
  return Trig::None;
}
uint8_t parseOp(const char* o) {
  if (!o) return 4;
  if (!strcmp(o, ">")) return 0;
  if (!strcmp(o, ">=")) return 1;
  if (!strcmp(o, "<")) return 2;
  if (!strcmp(o, "<=")) return 3;
  if (!strcmp(o, "!=")) return 5;
  return 4;
}
bool compare(float a, uint8_t op, float b) {
  switch (op) {
    case 0: return a > b;
    case 1: return a >= b;
    case 2: return a < b;
    case 3: return a <= b;
    case 5: return fabsf(a - b) > 0.0001f;
    default: return fabsf(a - b) <= 0.0001f;
  }
}
float parseVal(const String& s) {
  if (s.equalsIgnoreCase("true") || s.equalsIgnoreCase("on")) return 1;
  if (s.equalsIgnoreCase("false") || s.equalsIgnoreCase("off")) return 0;
  return s.toFloat();
}

void servoWrite(int gpio, int angle) {
  angle = constrain(angle, 0, 180);
  uint32_t us = map(angle, 0, 180, 500, 2500);   // pulse width
  ledcWrite(gpio, us * 16384UL / 20000UL);        // 50 Hz, 14-bit
}

/* ================================================================== */
/*  Setup storage (NVS blob: room for pins + rules)                    */
/* ================================================================== */

void loadSetup(String& json) {
  json = "{}";
  Preferences p;
  if (!p.begin("jbu", true)) return;
  size_t n = p.getBytesLength("cfgb");
  if (n > 0 && n <= MAX_SETUP_BYTES) {
    char* buf = (char*)malloc(n + 1);
    if (buf) {
      p.getBytes("cfgb", buf, n);
      buf[n] = 0;
      json = buf;
      free(buf);
    }
  } else if (p.isKey("cfg")) {
    json = p.getString("cfg", "{}");   // saved by firmware 1.0
  }
  ioVer = p.getString("ver", "");
  p.end();
}

bool saveSetup(const String& json, const String& ver) {
  Preferences p;
  if (!p.begin("jbu", false)) return false;
  bool ok = p.putBytes("cfgb", json.c_str(), json.length()) == json.length() && p.putString("ver", ver) == ver.length();
  if (ok && p.isKey("cfg")) p.remove("cfg");
  p.end();
  return ok;
}

/* ================================================================== */
/*  Applying values (engine task only)                                 */
/* ================================================================== */

const char* srcName(Src s) {
  switch (s) {
    case Src::App: return "app";
    case Src::Rule: return "rule";
    case Src::Timer: return "timer";
    default: return "pin";
  }
}

// Drive an output pin.
void applyOut(Io& c, float x, Src src) {
  switch (c.mode) {
    case Mode::Out: {
      bool on = x >= 0.5f;
      int want = (on != c.inv) ? HIGH : LOW;
      digitalWrite(c.gpio, want);
      delayMicroseconds(50);
      int got = gpio_get_level((gpio_num_t)c.gpio);   // the pin's real level, read back from the chip
      Serial.printf("[JBU] %s: V%d = %d  ->  GPIO %d %s (pin set %s = %s, reads back %s)\n", srcName(src), c.v, on ? 1 : 0, c.gpio,
                    on ? "ON" : "OFF", want ? "HIGH" : "LOW", want ? "3.3V" : "0V", got ? "HIGH" : "LOW");
      if (got != want) Serial.printf("[JBU] WARNING: GPIO %d didn't change. Something on the wire is holding it (short to GND/3.3V, or a wrong pin)\n", c.gpio);
      break;
    }
    case Mode::Pwm: {
      int duty = constrain((int)lroundf(x), 0, 255);
      analogWrite(c.gpio, duty);
      Serial.printf("[JBU] %s: V%d = %d  ->  GPIO %d dimmer %d/255\n", srcName(src), c.v, duty, c.gpio, duty);
      break;
    }
    case Mode::Servo: {
      int angle = constrain((int)lroundf(x), 0, 180);
      servoWrite(c.gpio, angle);
      Serial.printf("[JBU] %s: V%d = %d  ->  GPIO %d servo %d deg\n", srcName(src), c.v, angle, c.gpio, angle);
      break;
    }
    default: break;
  }
}

void onValueChanged(uint8_t v, bool hadOld, float old, float now);

/** A datastream changed: modules that follow it (inputs) or send it to other boards (links). */
void notifyModules(uint8_t v, float x, Src src) {
  for (int i = 0; i < modCount; i++) {
    Module* m = mods[i];
    ModCmd c{};
    c.x = x;
    if (src != Src::App) {   // app writes reach the module straight from loop(), with the exact text
      for (int k = 0; k < m->nIn; k++) {
        if (m->ins[k].v != v) continue;
        strcpy(c.cmd, "in");
        strlcpy(c.to, m->ins[k].k, sizeof c.to);
        snprintf(c.text, sizeof c.text, "%g", x);
        m->post(c);
      }
    }
    if (m->sharesValues()) {
      for (int k = 0; k < m->nShare; k++) {
        if (m->share[k] != v) continue;
        strcpy(c.cmd, "share");
        c.reg = v;
        m->post(c);
      }
    }
  }
}

// The one way a datastream changes on the board: drive the pin, tell the server, run the rules.
void setV(uint8_t v, float x, uint8_t dec, Src src) {
  if (v >= JB_MAX_PINS) return;
  if (isOutput(v)) {
    Io& c = io[ioOfV[v]];
    if (c.mode == Mode::Out) x = x >= 0.5f ? 1 : 0;
    if (src != Src::Hw) applyOut(c, x, src);
  }
  bool hadOld = known[v];
  float old = val[v];
  val[v] = x;
  setAt[v] = millis();
  known[v] = true;
  if (src != Src::App) report(v, x, dec);   // app values are already on the server
  if (!hadOld || fabsf(old - x) > 0.0001f) {
    if (modCount) notifyModules(v, x, src);
    onValueChanged(v, hadOld, old, x);
  }
}

/* ================================================================== */
/*  Rule engine (engine task only)                                     */
/* ================================================================== */

/**
 * "Temp {V2} C" -> "Temp 24.5 C": puts the current values in a rule's text ("--" when not known yet).
 * hex: for byte-level modules, {V2} becomes one hex byte ("1A").
 */
void fillText(const char* tpl, char* out, size_t n, bool hex = false) {
  size_t j = 0;
  for (const char* p = tpl; *p && j + 1 < n; ) {
    int v, used = 0;
    if (p[0] == '{' && (p[1] == 'V' || p[1] == 'v') && sscanf(p + 2, "%d}%n", &v, &used) == 1 && used > 0 && v >= 0 && v < JB_MAX_PINS) {
      char num[48];
      if (hex) snprintf(num, sizeof num, "%02X", known[v] ? (unsigned)(lroundf(val[v]) & 0xFF) : 0);
      else if (!known[v]) strlcpy(num, strVal[v] ? strVal[v] : "--", sizeof num);
      else if (fabsf(val[v] - roundf(val[v])) < 0.005f) snprintf(num, sizeof num, "%ld", lroundf(val[v]));
      else {
        snprintf(num, sizeof num, "%.2f", val[v]);
        char* e = num + strlen(num) - 1;
        while (*e == '0') *e-- = 0;     // 24.50 -> 24.5
      }
      for (const char* q = num; *q && j + 1 < n; q++) out[j++] = *q;
      p += 2 + used;
    } else {
      out[j++] = *p++;
    }
  }
  out[j] = 0;
}

bool conditionsHold(const Rule& r) {
  for (int i = 0; i < r.nCond; i++) {
    const Cond& c = r.cond[i];
    if (c.v >= JB_MAX_PINS || !known[c.v] || !compare(val[c.v], c.op, c.x)) return false;
  }
  return true;
}

void runActions(int ri, uint8_t from) {
  Rule& r = rules[ri];
  for (uint8_t i = from; i < r.nAct; i++) {
    const Action& a = actions[r.a0 + i];
    switch (a.a) {
      case Act::Set:
        setV(a.v, a.x, 2, Src::Rule);
        break;
      case Act::Toggle:
        setV(a.v, (known[a.v] && val[a.v] >= 0.5f) ? 0 : 1, 0, Src::Rule);
        break;
      case Act::Pulse: {
        setV(a.v, a.x, 2, Src::Rule);
        int slot = -1;
        for (int t = 0; t < MAX_TIMERS; t++) if (timers[t].used && timers[t].v == a.v) { slot = t; break; }   // press again = restart the countdown
        if (slot < 0) for (int t = 0; t < MAX_TIMERS; t++) if (!timers[t].used) { slot = t; break; }
        if (slot >= 0) timers[slot] = { true, a.v, 0, millis() + a.ms };
        break;
      }
      case Act::Cmd: {
        if (a.mod >= modCount) break;
        Module* m = mods[a.mod];
        ModCmd c{};
        strlcpy(c.cmd, a.cmd, sizeof c.cmd);
        c.x = a.x;
        c.reg = a.reg;
        c.line = a.line;
        fillText(textAt(a.text), c.text, sizeof c.text, m->hexText());
        const char* list = textAt(a.to);
        if (strchr(list, ',')) {   // several people: one command each
          if (!m->ok) break;
          for (const char* p = list; *p; ) {
            const char* e = strchr(p, ',');
            size_t n = e ? (size_t)(e - p) : strlen(p);
            if (n) {
              strlcpy(c.to, p, min(n + 1, sizeof c.to));
              if (!m->post(c)) Serial.printf("[JBU] rule \"%s\": %s is busy, %s to %s skipped\n", r.name, m->name, a.cmd, c.to);
              else Serial.printf("[JBU] rule \"%s\": %s %s to %s\n", r.name, m->name, a.cmd, c.to);
            }
            p += n + (e ? 1 : 0);
          }
          break;
        }
        strlcpy(c.to, list, sizeof c.to);
        if (!m->ok) Serial.printf("[JBU] rule \"%s\": %s isn't working (see above), \"%s\" skipped\n", r.name, m->name, a.cmd);
        else if (!m->post(c)) Serial.printf("[JBU] rule \"%s\": %s is busy, \"%s\" skipped\n", r.name, m->name, a.cmd);
        else if (c.text[0]) Serial.printf("[JBU] rule \"%s\": %s %s \"%s\"\n", r.name, m->name, a.cmd, c.text);
        else Serial.printf("[JBU] rule \"%s\": %s %s\n", r.name, m->name, a.cmd);
        break;
      }
      case Act::Wait: {
        int k = 0;
        while (k < MAX_RUNNERS && runners[k].rule >= 0) k++;
        if (k < MAX_RUNNERS) runners[k] = { (int8_t)ri, (uint8_t)(i + 1), millis() + a.ms };
        else Serial.printf("[JBU] rule \"%s\": too many waits at once, the rest of this rule was skipped\n", r.name);
        return;   // the rest runs when the wait is over
      }
    }
  }
}

void fire(int ri, const char* why) {
  Rule& r = rules[ri];
  if (!conditionsHold(r)) return;
  if (depth > 4) { Serial.printf("[JBU] rule \"%s\" skipped: rules are triggering each other in a loop\n", r.name); return; }
  for (int k = 0; k < MAX_RUNNERS; k++) if (runners[k].rule == ri) runners[k].rule = -1;   // restart, don't stack up
  Serial.printf("[JBU] rule \"%s\": %s\n", r.name, why);
  depth++;
  runActions(ri, 0);
  depth--;
}

/** A module said something: "When <module> says … (contains)". */
void onModuleSaid(uint8_t mi, const char* text) {
  char why[96];
  for (int i = 0; i < ruleCount; i++) {
    Rule& r = rules[i];
    if (!r.on || r.t != Trig::Msg || r.mod != mi || !containsNoCase(text, textAt(r.text))) continue;
    snprintf(why, sizeof why, "%s says \"%.50s\"", mods[mi]->name, text);
    fire(i, why);
  }
}

void onValueChanged(uint8_t v, bool hadOld, float old, float now) {
  char why[48];
  for (int i = 0; i < ruleCount; i++) {
    Rule& r = rules[i];
    if (!r.on || r.v != v) continue;
    bool go = false;
    switch (r.t) {
      case Trig::On:     go = hadOld && old < 0.5f && now >= 0.5f; break;
      case Trig::Off:    go = hadOld && old >= 0.5f && now < 0.5f; break;
      case Trig::Change: go = hadOld; break;
      case Trig::Above:  go = now > r.x && (!hadOld || old <= r.x); break;
      case Trig::Below:  go = now < r.x && (!hadOld || old >= r.x); break;
      default: break;
    }
    if (!go) continue;
    snprintf(why, sizeof(why), "V%d changed to %g", v, now);
    fire(i, why);
  }
}

void runTimers() {
  uint32_t now = millis();
  for (int t = 0; t < MAX_TIMERS; t++) {
    if (timers[t].used && (int32_t)(now - timers[t].at) >= 0) {
      timers[t].used = false;
      setV(timers[t].v, timers[t].x, 0, Src::Timer);
    }
  }
  for (int k = 0; k < MAX_RUNNERS; k++) {
    if (runners[k].rule >= 0 && (int32_t)(now - runners[k].at) >= 0) {
      int ri = runners[k].rule;
      uint8_t next = runners[k].next;
      runners[k].rule = -1;
      depth++;
      runActions(ri, next);
      depth--;
    }
  }
  for (int i = 0; i < ruleCount; i++) {
    Rule& r = rules[i];
    if (r.on && r.t == Trig::Every && (int32_t)(now - r.nextAt) >= 0) {
      r.nextAt = now + r.everyMs;
      fire(i, "timer");
    }
  }
}

// "At 07:30 on Mon–Fri": checked once a second; needs the clock, set from the internet while online.
void runClockRules() {
  static uint32_t lastCheck = 0;
  if (millis() - lastCheck < 1000) return;
  lastCheck = millis();
  time_t t = time(nullptr);
  if (t < 1700000000) return;   // clock not set yet
  t += (time_t)tzMinutes * 60;
  struct tm tmv;
  gmtime_r(&t, &tmv);
  int minuteOfDay = tmv.tm_hour * 60 + tmv.tm_min;
  int32_t day = (int32_t)(t / 86400);
  for (int i = 0; i < ruleCount; i++) {
    Rule& r = rules[i];
    if (!r.on || r.t != Trig::Time || r.atMin != minuteOfDay || r.lastDay == day) continue;
    if (!(r.days & (1 << tmv.tm_wday))) continue;
    r.lastDay = day;
    fire(i, "scheduled time");
  }
}

void loadRules(JsonArrayConst list) {
  for (JsonObjectConst j : list) {
    if (ruleCount >= MAX_RULES) { Serial.printf("[JBU] only the first %d rules are used\n", MAX_RULES); break; }
    Rule& r = rules[ruleCount];
    r = Rule();
    r.on = j["on"] | true;
    strlcpy(r.name, j["name"] | "rule", sizeof(r.name));
    JsonObjectConst w = j["when"];
    r.t = parseTrig(w["type"]);
    r.v = w["v"] | 255;
    r.x = w["x"] | 0.0f;
    if (r.t == Trig::Msg) {
      int mi = moduleIndex(w["m"] | "");
      r.mod = mi < 0 ? 255 : mi;
      r.text = keepText(w["text"] | "");
    }
    r.everyMs = (uint32_t)(constrain(w["secs"] | 60.0f, 0.1f, 86400.0f) * 1000.0f);
    r.nextAt = millis() + r.everyMs;
    const char* at = w["at"] | "";
    if (strlen(at) >= 4) r.atMin = atoi(at) * 60 + atoi(strchr(at, ':') ? strchr(at, ':') + 1 : "0");
    if (w["days"].is<JsonArrayConst>()) {
      r.days = 0;
      for (JsonVariantConst dv : w["days"].as<JsonArrayConst>()) {
        int d = dv.as<int>();
        if (d >= 0 && d <= 6) r.days |= (1 << d);
      }
    }
    for (JsonObjectConst c : j["if"].as<JsonArrayConst>()) {
      if (r.nCond >= MAX_CONDS) break;
      r.cond[r.nCond++] = { (uint8_t)(c["v"] | 255), parseOp(c["op"]), c["x"] | 0.0f };
    }
    r.a0 = actionCount;
    for (JsonObjectConst a : j["do"].as<JsonArrayConst>()) {
      if (actionCount >= MAX_ACTIONS) break;
      const char* type = a["type"] | "";
      Action& act = actions[actionCount];
      act.v = a["v"] | 255;
      act.x = a["x"] | 1.0f;
      act.ms = (uint32_t)((a["secs"] | 1.0f) * 1000.0f);
      if (!strcmp(type, "set")) act.a = Act::Set;
      else if (!strcmp(type, "toggle")) act.a = Act::Toggle;
      else if (!strcmp(type, "pulse")) act.a = Act::Pulse;
      else if (!strcmp(type, "wait")) act.a = Act::Wait;
      else if (!strcmp(type, "cmd")) act.a = Act::Cmd;
      else continue;
      act.text = act.to = 0xFFFF;
      act.line = constrain((int)(a["line"] | 1) - 1, 0, 7);
      if (act.a == Act::Cmd) {
        int mi = moduleIndex(a["m"] | "");
        if (mi < 0) { Serial.printf("[JBU] rule \"%s\": a block uses a module that isn't set up, skipped\n", r.name); continue; }
        act.mod = mi;
        strlcpy(act.cmd, a["cmd"] | "", sizeof act.cmd);
        act.x = a["x"] | 0.0f;
        act.reg = a["reg"].isNull() ? -1 : (int)(a["reg"] | 0);
        const char* tx = a["text"] | "";
        const char* to = a["to"] | "";
        if (*tx) act.text = keepText(tx);   // "to" may list several people, comma separated
        if (*to) act.to = keepText(to);
        if (!act.cmd[0]) continue;
      }
      bool usesV = act.a == Act::Set || act.a == Act::Toggle || act.a == Act::Pulse;
      if (usesV && act.v >= JB_MAX_PINS) continue;
      actionCount++;
      r.nAct++;
    }
    bool needsV = r.t != Trig::Every && r.t != Trig::Time && r.t != Trig::Boot && r.t != Trig::Msg;
    if (r.t == Trig::None || (needsV && r.v >= JB_MAX_PINS) || (r.t == Trig::Time && r.atMin < 0) || (r.t == Trig::Msg && r.mod == 255) || r.nAct == 0) {
      Serial.printf("[JBU] rule \"%s\" is incomplete, skipping it\n", r.name);
      actionCount = r.a0;
      continue;
    }
    ruleCount++;
  }
}

/* ================================================================== */
/*  Apply the setup (before the engine task starts)                    */
/* ================================================================== */

/** App writes to V`v`: to the engine (numbers), and as text to modules that follow it or use it as their console. */
uint32_t syncReplies = 0;   // syncs answered since the restart (the first one brings the stored values)
void listenToApp(uint8_t v, bool toEngine) {
  jb.onWrite(v, [v, toEngine](const JBParam& p) {
    if (toEngine) postToEngine(v, parseVal(p.raw()));
    for (int i = 0; i < modCount; i++) {
      Module* m = mods[i];
      ModCmd c{};
      strlcpy(c.text, p.raw().c_str(), sizeof c.text);
      c.x = parseVal(p.raw());
      if (m->conV == v && c.text[0]) { strcpy(c.cmd, "con"); m->post(c); }
      for (int k = 0; k < m->nIn; k++) {
        if (m->ins[k].v != v) continue;
        strcpy(c.cmd, "in");
        strlcpy(c.to, m->ins[k].k, sizeof c.to);
        c.reg = syncReplies <= 1 ? 1 : 0;
        m->post(c);
      }
    }
  });
}

/** Creates the modules (Hardware tab → Modules). They start in their tasks after setup(). */
void loadModules(JsonDocument& doc) {
  busSda = doc["i2c"]["sda"] | -1;
  busScl = doc["i2c"]["scl"] | -1;
  busI2cHz = constrain((int)(doc["i2c"]["khz"] | 100), 10, 1000) * 1000UL;
  busSck = doc["spi"]["sck"] | -1;
  busMiso = doc["spi"]["miso"] | -1;
  busMosi = doc["spi"]["mosi"] | -1;
  if ((busSda >= 0 || busScl >= 0) && (!pinOk(busSda, true) || !pinOk(busScl, true) || busSda == busScl)) {
    Serial.printf("[JBU] I2C SDA GPIO %d / SCL GPIO %d can't be used on %s\n", busSda, busScl, ESP.getChipModel());
    busSda = busScl = -1;
  }
  if (busSck >= 0 && (!pinOk(busSck, true) || !pinOk(busMiso, false) || !pinOk(busMosi, true))) {
    Serial.printf("[JBU] SPI pins can't be used on %s\n", ESP.getChipModel());
    busSck = busMiso = busMosi = -1;
  }
  for (JsonObjectConst j : doc["modules"].as<JsonArrayConst>()) {
    if (modCount >= MAX_MODULES) { Serial.printf("[JBU] only the first %d modules are used\n", MAX_MODULES); break; }
    const char* type = j["type"] | "";
    Module* m = makeModule(type);
    if (!m) { Serial.printf("[JBU] module \"%s\" isn't known by this firmware: update it (Connect hardware -> Install firmware)\n", type); continue; }
    strlcpy(m->id, j["id"] | "", sizeof m->id);
    const char* name = j["name"] | "";
    strlcpy(m->name, *name ? name : type, sizeof m->name);
    m->index = modCount;
    m->everyMs = (uint32_t)(constrain(j["every"] | 5.0f, 0.05f, 86400.0f) * 1000);
    m->nextAt = millis() + 2000 + modCount * 137;   // first readings spread out
    int con = j["con"] | -1;
    m->conV = con >= 0 && con < JB_MAX_PINS ? con : -1;
    for (JsonPairConst kv : j["out"].as<JsonObjectConst>()) {
      int v = kv.value() | -1;
      if (v < 0 || v >= JB_MAX_PINS || m->nOut >= 10) continue;
      strlcpy(m->outs[m->nOut].k, kv.key().c_str(), sizeof m->outs[0].k);
      m->outs[m->nOut++].v = v;
      modOwned[v] = true;
    }
    for (JsonPairConst kv : j["in"].as<JsonObjectConst>()) {
      int v = kv.value() | -1;
      if (v < 0 || v >= JB_MAX_PINS || m->nIn >= 4) continue;
      strlcpy(m->ins[m->nIn].k, kv.key().c_str(), sizeof m->ins[0].k);
      m->ins[m->nIn++].v = v;
    }
    for (JsonVariantConst x : j["share"].as<JsonArrayConst>()) {
      int v = x | -1;
      if (v >= 0 && v < JB_MAX_PINS && m->nShare < 16) m->share[m->nShare++] = v;
    }
    for (JsonObjectConst r : j["recv"].as<JsonArrayConst>()) {
      int from = r["from"] | -1, to = r["to"] | -1;
      if (from < 0 || from >= 256 || to < 0 || to >= JB_MAX_PINS || m->nRecv >= 12) continue;
      m->recv[m->nRecv++] = { (uint8_t)from, (uint8_t)to };
      modOwned[to] = true;
    }
    for (JsonObjectConst pl : j["polls"].as<JsonArrayConst>()) { int v = pl["v"] | -1; if (v >= 0 && v < JB_MAX_PINS) modOwned[v] = true; }
    for (JsonObjectConst l : j["listens"].as<JsonArrayConst>()) { int v = l["v"] | -1; if (v >= 0 && v < JB_MAX_PINS) modOwned[v] = true; }
    if (!m->configure(j)) { Serial.printf("[JBU] module %s skipped\n", m->name); delete m; continue; }
    m->q = xQueueCreate(6, sizeof(ModCmd));
    mods[modCount++] = m;
    Serial.printf("[JBU] module %s (%s) added\n", m->name, type);
  }
}

/** I2C, SPI and pin modules share this task (the only one that uses the I2C / SPI buses). */
void moduleTask(void*) {
  busesBegin();
  for (int i = 0; i < modCount; i++) if (!mods[i]->ownTask()) mods[i]->begin();
  for (;;) {
    uint32_t now = millis();
    for (int i = 0; i < modCount; i++) {
      Module* m = mods[i];
      if (m->ownTask()) continue;
      m->drain();
      m->tick(now);
    }
    vTaskDelay(pdMS_TO_TICKS(2));
  }
}
/** Serial modules: one task each (they wait for replies). */
void uartTask(void* arg) {
  Module* m = (Module*)arg;
  m->begin();
  for (;;) {
    m->drain();
    m->tick(millis());
    vTaskDelay(pdMS_TO_TICKS(5));
  }
}
void startModules() {
  if (!modCount) return;
  bool shared = false;
  for (int i = 0; i < modCount; i++) {
    if (!mods[i]->ownTask()) { shared = true; continue; }
    char name[16];
    snprintf(name, sizeof name, "jbu-%s", mods[i]->id);
    xTaskCreate(uartTask, name, mods[i]->stackSize(), mods[i], 1, nullptr);
  }
  if (shared) xTaskCreate(moduleTask, "jbu-mod", 8192, nullptr, 1, nullptr);
}

void applySetup(const String& json) {
  for (int v = 0; v < JB_MAX_PINS; v++) ioOfV[v] = -1;
  JsonDocument doc;
  if (deserializeJson(doc, json)) { Serial.println("[JBU] saved setup is unreadable, ignoring it"); return; }

  jb.setSetupButton(doc["button"] | DEFAULT_BOOT_PIN);
  int led = doc["led"] | -1;
  if (led >= 0 && GPIO_IS_VALID_OUTPUT_GPIO(led)) jb.setStatusLed(led, !(doc["led_inv"] | false));
  tzMinutes = doc["tz"] | 0;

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
        break;
      case Mode::In:
        pinMode(c.gpio, c.pull == 1 ? INPUT_PULLUP : c.pull == 2 ? INPUT_PULLDOWN : INPUT);
        break;
      case Mode::Analog:
        pinMode(c.gpio, INPUT);
        break;
      case Mode::Pwm:
        analogWrite(c.gpio, 0);
        break;
      case Mode::Servo:
        ledcAttach(c.gpio, 50, 14);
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
    ioOfV[c.v] = ioCount;
    if (c.v2 < JB_MAX_PINS) ioOfV[c.v2] = ioCount;
    Serial.printf("[JBU] GPIO %d → %s on V%d\n", c.gpio, (const char*)(p["mode"] | "?"), c.v);
    ioCount++;
  }

  loadModules(doc);
  int btn = doc["button"] | DEFAULT_BOOT_PIN;
  if (cameraPin(btn)) {   // ESP32-CAM: IO0 is the camera clock
    jb.setSetupButton(-1);
    Serial.printf("[JBU] no setup button: GPIO %d is used by the camera (the setup hotspot still opens when the WiFi fails)\n", btn);
  }

  loadRules(doc["rules"].as<JsonArrayConst>());
  if (ruleCount) Serial.printf("[JBU] %d rule(s) loaded: they run on this board, with or without internet\n", ruleCount);

  // Listen to the app for outputs, and for any other datastream the rules use (e.g. an "Auto mode" switch).
  bool used[JB_MAX_PINS] = {false};
  for (int i = 0; i < ioCount; i++) if (needsOutput(io[i].mode)) used[io[i].v] = true;
  for (int i = 0; i < modCount; i++) {
    for (int k = 0; k < mods[i]->nIn; k++) used[mods[i]->ins[k].v] = true;
    for (int k = 0; k < mods[i]->nShare; k++) used[mods[i]->share[k]] = true;
  }
  for (int i = 0; i < ruleCount; i++) {
    if (rules[i].v < JB_MAX_PINS) used[rules[i].v] = true;
    for (int k = 0; k < rules[i].nCond; k++) if (rules[i].cond[k].v < JB_MAX_PINS) used[rules[i].cond[k].v] = true;
  }
  for (int i = 0; i < actionCount; i++) {
    const Action& a = actions[i];
    if ((a.a == Act::Set || a.a == Act::Toggle || a.a == Act::Pulse) && a.v < JB_MAX_PINS) used[a.v] = true;
    for (const char* p = strstr(textAt(a.text), "{V"); p; p = strstr(p + 2, "{V")) {   // values used in texts
      int v = atoi(p + 2);
      if (v >= 0 && v < JB_MAX_PINS) used[v] = true;
    }
  }
  bool console[JB_MAX_PINS] = {false};
  for (int i = 0; i < modCount; i++) if (mods[i]->conV >= 0) console[mods[i]->conV] = true;
  for (int v = 0; v < JB_MAX_PINS; v++) {
    if (used[v] && !isDeviceOwned(v)) listenToApp(v, true);
    else if (console[v]) listenToApp(v, false);
  }
}

/* ================================================================== */
/*  Read inputs and sensors (engine task only)                         */
/* ================================================================== */

void pollIo() {
  uint32_t now = millis();
  for (int i = 0; i < ioCount; i++) {
    Io& c = io[i];
    switch (c.mode) {
      case Mode::In: {
        int raw = digitalRead(c.gpio);
        if (raw != c.raw) { c.raw = raw; c.changedAt = now; }                       // debounce: 30 ms stable
        else if (now - c.changedAt > 30 && (c.inv ? !raw : raw) != c.last) {
          c.last = c.inv ? !raw : raw;
          Serial.printf("[JBU] GPIO %d reads %s  ->  V%d = %d\n", c.gpio, raw ? "HIGH" : "LOW", c.v, c.last);
          setV(c.v, c.last, 0, Src::Hw);
        }
        break;
      }
      case Mode::Analog:
        if ((int32_t)(now - c.nextAt) >= 0) {
          c.nextAt = now + c.everyMs;
          if (c.unit == 2) {
            long mv = analogReadMilliVolts(c.gpio);
            Serial.printf("[JBU] GPIO %d analog %ld mV  ->  V%d\n", c.gpio, mv, c.v);
            setV(c.v, mv, 0, Src::Hw);
          } else {
            int r = analogRead(c.gpio);
            Serial.printf("[JBU] GPIO %d analog %d/4095  ->  V%d\n", c.gpio, r, c.v);
            if (c.unit == 1) setV(c.v, roundf(r * 1000.0f / 4095.0f) / 10.0f, 1, Src::Hw);
            else setV(c.v, r, 0, Src::Hw);
          }
        }
        break;
      case Mode::Dht11:
      case Mode::Dht22:
        if ((int32_t)(now - c.nextAt) >= 0) {
          c.nextAt = now + c.everyMs;
          float t = c.dht->readTemperature(), h = c.dht->readHumidity();
          if (!isnan(t) || !isnan(h)) Serial.printf("[JBU] GPIO %d DHT: %.1f C -> V%d, %.1f %% -> V%d\n", c.gpio, t, c.v, h, c.v2);
          else Serial.printf("[JBU] no reading from the DHT on GPIO %d\n", c.gpio);
          if (!isnan(t)) setV(c.v, roundf(t * 10) / 10, 1, Src::Hw);
          if (!isnan(h) && c.v2 < JB_MAX_PINS) setV(c.v2, roundf(h * 10) / 10, 1, Src::Hw);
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
          if (t != DEVICE_DISCONNECTED_C) {
            Serial.printf("[JBU] GPIO %d DS18B20: %.2f C -> V%d\n", c.gpio, t, c.v);
            setV(c.v, roundf(t * 100) / 100, 2, Src::Hw);
          } else {
            Serial.printf("[JBU] no DS18B20 found on GPIO %d\n", c.gpio);
          }
        }
        break;
#endif
      default: break;
    }
  }
}

/* ================================================================== */
/*  Engine task                                                        */
/* ================================================================== */

void engineTask(void*) {
  for (int i = 0; i < ruleCount; i++) if (rules[i].on && rules[i].t == Trig::Boot) fire(i, "board started");
  for (;;) {
    // App writes that arrived through loop().
    uint64_t dirty;
    float in[JB_MAX_PINS];
    portENTER_CRITICAL(&boxMux);
    dirty = inDirty;
    inDirty = 0;
    for (int v = 0; v < JB_MAX_PINS; v++) if (dirty & (1ULL << v)) in[v] = inVal[v];
    portEXIT_CRITICAL(&boxMux);
    for (int v = 0; v < JB_MAX_PINS; v++) if (dirty & (1ULL << v)) setV(v, in[v], 2, Src::App);

    if (resendInputs) {   // back online: make sure the server has the current input states
      resendInputs = false;
      for (int i = 0; i < ioCount; i++) if (io[i].mode == Mode::In && known[io[i].v]) report(io[i].v, val[io[i].v], 0);
    }

    ModEvt e;
    for (int n = 0; n < 16 && xQueueReceive(evq, &e, 0) == pdTRUE; n++) {
      if (e.kind == EvReading) setV(e.v, e.x, e.dec, Src::Hw);
      else if (e.kind == EvText) {
        if (!strVal[e.v]) strVal[e.v] = (char*)calloc(1, 48);
        if (strVal[e.v]) strlcpy(strVal[e.v], e.text, 48);
        TextOut t{e.v};
        strlcpy(t.text, e.text, sizeof t.text);
        xQueueSend(textq, &t, 0);
      } else if (e.mi < modCount) {
        Module* m = mods[e.mi];
        Serial.printf("[JBU] %s says: %s\n", m->name, e.text);
        if (m->conV >= 0) { TextOut t{(uint8_t)m->conV}; strlcpy(t.text, e.text, sizeof t.text); xQueueSend(textq, &t, 0); }
        onModuleSaid(e.mi, e.text);
      }
    }

    pollIo();
    runTimers();
    runClockRules();
    vTaskDelay(pdMS_TO_TICKS(2));
  }
}

/** loop(): text values (console lines, card IDs, locations). Lines for the same datastream are joined. */
void drainTexts() {
  static String pending[JB_MAX_PINS];
  uint64_t seen = 0;
  TextOut t;
  while (xQueueReceive(textq, &t, 0) == pdTRUE) {
    if (seen & (1ULL << t.v)) { pending[t.v] += "\n"; pending[t.v] += t.text; }
    else { pending[t.v] = t.text; seen |= 1ULL << t.v; }
  }
  for (int v = 0; v < JB_MAX_PINS; v++) if (seen & (1ULL << v)) { jb.virtualWrite(v, pending[v]); pending[v] = String(); }
}

// loop(): hand the values the engine produced to the library, which sends them with the next sync.
void drainReports() {
  uint64_t dirty;
  float x[JB_MAX_PINS];
  uint8_t dec[JB_MAX_PINS];
  portENTER_CRITICAL(&boxMux);
  dirty = outDirty;
  outDirty = 0;
  for (int v = 0; v < JB_MAX_PINS; v++) if (dirty & (1ULL << v)) { x[v] = outVal[v]; dec[v] = outDec[v]; }
  portEXIT_CRITICAL(&boxMux);
  for (int v = 0; v < JB_MAX_PINS; v++) {
    if (!(dirty & (1ULL << v))) continue;
    if (dec[v] == 0 || fabsf(x[v] - roundf(x[v])) < 0.0001f) jb.virtualWrite(v, (long)lroundf(x[v]));
    else jb.virtualWrite(v, x[v], dec[v]);
  }
}

/* ================================================================== */
/*  Main                                                               */
/* ================================================================== */

/** WiFi strength in words, for the log: a weak signal is the usual cause of dropped syncs. */
const char* signalText() {
  static char buf[80];
  int r = WiFi.RSSI();
  const char* q = r >= -60 ? "good" : r >= -70 ? "OK" : r >= -80 ? "weak, move the board closer to the router"
                                                 : "very weak, move the board closer to the router";
  snprintf(buf, sizeof buf, "%d dBm (%s)", r, q);
  return buf;
}

/** The drive module stops when this is false (driving by hand from the app). */
bool netOnline() { return jb.connected(); }

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.printf("\n[JBU] JBards IoT %s on %s\n", JBU_VERSION, ESP.getChipModel());

  analogReadResolution(12);
  evq = xQueueCreate(24, sizeof(ModEvt));
  textq = xQueueCreate(16, sizeof(TextOut));
  loadContacts();
  String json;
  loadSetup(json);
  applySetup(json);

  jb.setFirmwareVersion(JBU_VERSION);
  jb.onSetupMode([](const char* ap) { Serial.printf("[JBU] setup: join WiFi \"%s\" and scan the QR code\n", ap); });
  jb.onDisconnect([] {
    Serial.printf("[JBU] OFFLINE: lost the server, retrying (pins and rules keep working). WiFi signal: %s\n", signalText());
  });
  jb.onConnect([] {
    static bool clockStarted = false;
    if (!clockStarted) { configTime(0, 0, "pool.ntp.org", "time.google.com"); clockStarted = true; }
    Serial.printf("[JBU] ONLINE: syncing with the server, %d pin(s), %d module(s), %d rule(s). WiFi signal: %s\n", ioCount, modCount, ruleCount, signalText());
    resendInputs = true;
  });

  // Ask for the project's setup with every sync; apply it when it changes.
  // SMS queue (Pro): a board with a GSM module asks for waiting texts and reports what it sent.
  static uint8_t smsReported = 0;
  jb.onSyncRequest([](JsonObject meta) {
    meta["io_ver"] = ioVer;
    meta["ct_ver"] = ctVer;
    if (gsmMod && gsmMod->canSend()) meta["sms"] = "1";
    portENTER_CRITICAL(&smsMux);
    smsReported = smsDoneN;
    SmsDone copy[8];
    memcpy(copy, smsDone, sizeof copy);
    portEXIT_CRITICAL(&smsMux);
    if (smsReported) {
      JsonArray done = meta["sms_done"].to<JsonArray>();
      for (int i = 0; i < smsReported; i++) {
        JsonObject o = done.add<JsonObject>();
        o["id"] = copy[i].id;
        o["ok"] = copy[i].ok;
        if (copy[i].err[0]) o["err"] = copy[i].err;
      }
    }
  });
  jb.onSyncReply([](JsonObjectConst r) {
    syncReplies++;
    if (smsReported) {   // the server has the results: forget them
      portENTER_CRITICAL(&smsMux);
      uint8_t n = min(smsReported, smsDoneN);
      memmove(smsDone, smsDone + n, (smsDoneN - n) * sizeof smsDone[0]);
      smsDoneN -= n;
      portEXIT_CRITICAL(&smsMux);
      smsReported = 0;
    }
    if (r["sms"].is<JsonArrayConst>()) {
      for (JsonObjectConst t : r["sms"].as<JsonArrayConst>()) {
        uint32_t id = t["id"] | 0;
        if (!id) continue;
        ModCmd c{};
        strlcpy(c.cmd, "sms", sizeof c.cmd);
        strlcpy(c.to, t["to"] | "", sizeof c.to);
        strlcpy(c.text, t["text"] | "", sizeof c.text);
        c.qid = id;
        if (!gsmMod || !gsmMod->post(c)) smsReport(id, false, "GSM module busy");
        else Serial.printf("[JBU] server SMS #%lu to %s queued on %s\n", (unsigned long)id, c.to, gsmMod->name);
      }
    }
    if (r["contacts"].is<JsonObjectConst>() && r["ct_ver"].is<const char*>()) {   // numbers changed in the app: no restart needed
      ctVer = r["ct_ver"].as<String>();
      saveContacts(r["contacts"], ctVer);
      applyContacts(r["contacts"], false);
    }
    if (!r["io_ver"].is<const char*>() && !r["io_ver"].is<long long>()) return;
    String ver = r["io_ver"].as<String>();
    if (ver == ioVer) return;
    String cfg;
    serializeJson(r["io"], cfg);
    if (cfg.length() > MAX_SETUP_BYTES || !saveSetup(cfg, ver)) {
      Serial.println("[JBU] the new setup is too large to store; keeping the old one");
      ioVer = ver;   // don't ask again until it changes
      return;
    }
    Serial.println("[JBU] new setup received, restarting to apply it");
    delay(300);
    ESP.restart();
  });

  if (ioCount == 0 && modCount == 0) Serial.println("[JBU] no pins set up yet: add them in the app under Projects -> your project -> Hardware");

  // Pins and rules run from here on, whatever the network does (even while the setup page is open).
  xTaskCreate(engineTask, "jbu-engine", 8192, nullptr, 2, nullptr);
  startModules();

  jb.begin();
}

void loop() {
  drainReports();
  drainTexts();
  jb.run();
  delay(1);
}
