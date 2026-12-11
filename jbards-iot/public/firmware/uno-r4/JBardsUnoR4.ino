/*
 * JBards IoT light firmware for the Arduino UNO R4 WiFi.
 *
 * The same no-code setup as the ESP32 firmware, in a smaller size:
 *   - Pins: output (relay/LED), input (button), analog, dimmer (PWM), servo, DHT11/DHT22, DS18B20
 *   - Logic: the project's board rules (when / if / do, waits, timers, "at 07:30"),
 *     running on the board with or without internet
 *   - Modules: LCD 16x2/20x4 (I2C), OLED SSD1306 (I2C), HC-SR04 distance, buzzer
 *
 * Install once with the Arduino IDE (the app fills in the lines below when you download it):
 *   Board: "Arduino UNO R4 WiFi" (Boards Manager: Arduino UNO R4 Boards)
 *   Libraries: ArduinoJson, DHT sensor library, Adafruit Unified Sensor, OneWire, DallasTemperature,
 *              LiquidCrystal I2C, Adafruit SSD1306, Adafruit GFX, Servo
 * After that, change pins and rules in the app (Projects → your project → Hardware / Logic).
 * The board downloads the setup when it syncs, saves it, and restarts once to apply it.
 *
 * Serial Monitor (115200): type   wifi NAME PASSWORD   to change the WiFi,   info   for details,
 *                                 reset   to forget the WiFi and the board's token.
 *
 * One thread: while the board talks to the server (about a second, every 2 s) rules wait for it.
 */
#include <WiFiS3.h>
#include <EEPROM.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <Servo.h>
#include <DHT.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <LiquidCrystal_I2C.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

/* ---------- filled in by the app (Connect hardware → Arduino UNO R4 WiFi → Download sketch) ---------- */
#define JB_APP_ID      "JB-XXXXXXXX"
#define JB_APP_KEY     "jbk_your_project_key"
#define JB_WIFI_SSID   "your-wifi"
#define JB_WIFI_PASS   "your-wifi-password"
#define JB_SERVER      "https://zugvkbauoxvyqzbecmlt.supabase.co"
#define JB_PUBLIC_KEY  "sb_publishable_D4sRyK7EwBfFhiV5xfsTaQ_YrRESLCH"
/* -------------------------------------------------------------------------------------------------------- */

#define JBR4_VERSION "unor4-1.0.0"

constexpr int MAX_V = 64;            // datastreams V0–V63
constexpr int MAX_IO = 16;
constexpr int MAX_RULES = 16;
constexpr int MAX_ACTIONS = 48;
constexpr int MAX_CONDS = 3;
constexpr int MAX_TIMERS = 8;
constexpr int MAX_MODS = 4;
constexpr size_t TEXT_POOL = 768;
constexpr uint32_t SYNC_MS = 2000;

/* ---------- types (all here, before the first function: the Arduino IDE adds function prototypes there) ---------- */
enum class Src : uint8_t { Hw, App, Rule, Timer };
enum class Mode : uint8_t { None, Out, In, Analog, Pwm, Servo, Dht11, Dht22, Ds18b20 };
struct Io {
  Mode mode = Mode::None;
  int pin = -1;
  uint8_t v = 0, v2 = 255;
  bool inv = false;
  uint8_t pull = 0, unit = 0;
  uint32_t everyMs = 5000, nextAt = 0, changedAt = 0;
  int last = -1;
  bool converting = false;
  DHT* dht = nullptr;
  DallasTemperature* ds = nullptr;
  Servo* servo = nullptr;
};
enum class Trig : uint8_t { None, On, Off, Change, Above, Below, Every, Time, Boot, Msg };
enum class Act : uint8_t { Set, Toggle, Pulse, Wait, Cmd };
struct Cond { uint8_t v; uint8_t op; float x; };
struct Action { Act a; uint8_t v; float x; uint32_t ms; uint16_t text = 0xFFFF; uint8_t line = 0, mod = 255; char cmd[8] = ""; };
struct Rule {
  bool on = true; Trig t = Trig::None; uint8_t v = 255; float x = 0;
  uint32_t everyMs = 0, nextAt = 0; int16_t atMin = -1; uint8_t days = 0x7F;
  uint8_t nCond = 0; Cond cond[MAX_CONDS]; uint8_t a0 = 0, nAct = 0;
  uint8_t mod = 255; uint16_t text = 0xFFFF; char name[24] = ""; int32_t lastDay = -1;
};
struct Runner { int8_t rule = -1; uint8_t next = 0; uint32_t at = 0; };
struct Timer { bool used = false; uint8_t v = 0; float x = 0; uint32_t at = 0; };
struct Mod {
  char id[8] = "", type[8] = "", name[20] = "";
  int a = -1, b = -1;               // pins (HC-SR04 trig/echo, buzzer sig)
  uint8_t addr = 0, rows = 2, cols = 16, outV = 255;
  bool big = false, passive = true, ok = false;
  uint32_t everyMs = 1000, nextAt = 0;
  LiquidCrystal_I2C* lcd = nullptr;
  Adafruit_SSD1306* oled = nullptr;
  // buzzer pattern
  int left = 0; uint16_t stepMs = 150, fa = 2000, fb = 0; uint32_t stepAt = 0; bool sounding = false, tog = false;
};

/** strlcpy isn't in every Arduino core's C library. */
size_t jbCopy(char* d, const char* s, size_t n) {
  size_t len = strlen(s);
  if (n) { size_t k = len < n - 1 ? len : n - 1; memcpy(d, s, k); d[k] = 0; }
  return len;
}
#define strlcpy jbCopy

/* ---------- saved settings (EEPROM, 8 KB) ---------- */
constexpr int EE_MAGIC = 0, EE_SSID = 4, EE_PASS = 68, EE_TOKEN = 132, EE_VER = 180, EE_LEN = 212, EE_SETUP = 256;
constexpr size_t MAX_SETUP = 8192 - EE_SETUP;
const uint32_t MAGIC = 0x4A425234;   // "JBR4"

char ssid[64], pass[64], token[48], ioVer[32];

String eeStr(int at, size_t n) {
  String s;
  for (size_t i = 0; i < n; i++) { char c = EEPROM.read(at + i); if (!c) break; s += c; }
  return s;
}
void eePut(int at, const char* s, size_t n) {
  for (size_t i = 0; i < n; i++) { char c = i < strlen(s) ? s[i] : 0; EEPROM.update(at + i, c); if (!c) break; }
}
void loadSettings() {
  uint32_t m = 0;
  EEPROM.get(EE_MAGIC, m);
  if (m != MAGIC) {   // first start: the values from the sketch
    strlcpy(ssid, JB_WIFI_SSID, sizeof ssid);
    strlcpy(pass, JB_WIFI_PASS, sizeof pass);
    token[0] = ioVer[0] = 0;
    return;
  }
  strlcpy(ssid, eeStr(EE_SSID, 63).c_str(), sizeof ssid);
  strlcpy(pass, eeStr(EE_PASS, 63).c_str(), sizeof pass);
  strlcpy(token, eeStr(EE_TOKEN, 47).c_str(), sizeof token);
  strlcpy(ioVer, eeStr(EE_VER, 31).c_str(), sizeof ioVer);
}
void saveSettings() {
  EEPROM.put(EE_MAGIC, MAGIC);
  eePut(EE_SSID, ssid, 64);
  eePut(EE_PASS, pass, 64);
  eePut(EE_TOKEN, token, 48);
  eePut(EE_VER, ioVer, 32);
}

/** ArduinoJson reads the saved setup straight from EEPROM (no big copy in RAM). */
struct EepromReader {
  int pos, end;
  int read() { return pos < end ? EEPROM.read(pos++) : -1; }
  size_t readBytes(char* b, size_t n) { size_t i = 0; while (i < n && pos < end) b[i++] = EEPROM.read(pos++); return i; }
};
struct EepromWriter {
  int pos = EE_SETUP;
  size_t write(uint8_t c) { if (pos >= 8192) return 0; EEPROM.update(pos++, c); return 1; }
  size_t write(const uint8_t* b, size_t n) { size_t i = 0; while (i < n && write(b[i])) i++; return i; }
};

/* ================================================================== */
/*  Values                                                             */
/* ================================================================== */
float val[MAX_V];
bool known[MAX_V];
uint8_t decs[MAX_V];
uint64_t dirty = 0;      // values to send with the next sync
uint64_t listen = 0;     // datastreams the board follows from the app
bool owned[MAX_V];       // the board is the source (inputs, sensors, module readings)

/* ================================================================== */
/*  Pins                                                               */
/* ================================================================== */
Io io[MAX_IO];
int ioCount = 0;
int8_t ioOfV[MAX_V];
int tzMinutes = 0;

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
bool isOutMode(Mode m) { return m == Mode::Out || m == Mode::Pwm || m == Mode::Servo; }

void applyOut(Io& c, float x) {
  switch (c.mode) {
    case Mode::Out: digitalWrite(c.pin, (x >= 0.5f) != c.inv ? HIGH : LOW); break;
    case Mode::Pwm: analogWrite(c.pin, constrain((int)x, 0, 255)); break;
    case Mode::Servo: if (c.servo) c.servo->write(constrain((int)x, 0, 180)); break;
    default: break;
  }
}

/* ================================================================== */
/*  Rules                                                              */
/* ================================================================== */
Rule rules[MAX_RULES];
int ruleCount = 0;
Action actions[MAX_ACTIONS];
int actionCount = 0;
Runner runners[MAX_RULES];
Timer timers[MAX_TIMERS];
char textPool[TEXT_POOL];
size_t textUsed = 0;
int depth = 0;

uint16_t keepText(const char* s) {
  size_t n = strlen(s) + 1;
  if (textUsed + n > TEXT_POOL) { Serial.println(F("[JB] rule texts too long, some were cut")); return 0xFFFF; }
  memcpy(textPool + textUsed, s, n);
  uint16_t at = textUsed;
  textUsed += n;
  return at;
}
const char* textAt(uint16_t at) { return at == 0xFFFF ? "" : textPool + at; }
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
  static const char* ops[] = {">", ">=", "<", "<=", "==", "!="};
  for (uint8_t i = 0; i < 6; i++) if (o && !strcmp(o, ops[i])) return i;
  return 4;
}
bool compare(float a, uint8_t op, float b) {
  switch (op) {
    case 0: return a > b; case 1: return a >= b; case 2: return a < b; case 3: return a <= b;
    case 4: return fabsf(a - b) < 0.0001f; default: return fabsf(a - b) >= 0.0001f;
  }
}

/* ================================================================== */
/*  Modules: LCD, OLED, HC-SR04, buzzer                                */
/* ================================================================== */
Mod mods[MAX_MODS];
int modCount = 0;
bool i2cUp = false;
int modIndex(const char* id) { for (int i = 0; i < modCount; i++) if (!strcmp(mods[i].id, id)) return i; return -1; }

void say(int mi, const char* text);
void setV(uint8_t v, float x, uint8_t dec, Src src);

bool i2cProbe(uint8_t a) { Wire.beginTransmission(a); return Wire.endTransmission() == 0; }
void modBegin(Mod& m) {
  if (!strcmp(m.type, "lcd") || !strcmp(m.type, "oled")) {
    if (!i2cUp) { Wire.begin(); Wire.setClock(100000); i2cUp = true; }
    if (!m.addr) m.addr = i2cProbe(0x27) ? 0x27 : i2cProbe(0x3F) ? 0x3F : 0x3C;
    if (!i2cProbe(m.addr)) { Serial.print(F("[JB] ")); Serial.print(m.name); Serial.println(F(": not found on the I2C bus (SDA A4, SCL A5)")); return; }
    if (m.type[0] == 'l') {
      m.lcd = new LiquidCrystal_I2C(m.addr, m.cols, m.rows);
      m.lcd->init();
      m.lcd->backlight();
    } else {
      m.oled = new Adafruit_SSD1306(128, m.rows * 8 * (m.big ? 2 : 1), &Wire, -1);
      if (!m.oled->begin(SSD1306_SWITCHCAPVCC, m.addr)) { Serial.println(F("[JB] OLED: not enough memory")); delete m.oled; m.oled = nullptr; return; }
      m.oled->clearDisplay();
      m.oled->setTextColor(SSD1306_WHITE);
      m.oled->setTextSize(m.big ? 2 : 1);
      m.oled->display();
    }
  } else if (!strcmp(m.type, "hcsr04")) {
    pinMode(m.a, OUTPUT); digitalWrite(m.a, LOW); pinMode(m.b, INPUT);
  } else if (!strcmp(m.type, "buzzer")) {
    pinMode(m.a, OUTPUT); digitalWrite(m.a, LOW);
  }
  m.ok = true;
}
void sound(Mod& m, uint16_t hz) {
  if (m.passive) { if (hz) tone(m.a, hz); else noTone(m.a); }
  else digitalWrite(m.a, hz ? HIGH : LOW);
}
void modTick(Mod& m, uint32_t now) {
  if (!m.ok) return;
  if (!strcmp(m.type, "hcsr04") && (int32_t)(now - m.nextAt) >= 0) {
    m.nextAt = now + m.everyMs;
    digitalWrite(m.a, HIGH); delayMicroseconds(10); digitalWrite(m.a, LOW);
    unsigned long us = pulseIn(m.b, HIGH, 26000);
    if (us && m.outV < MAX_V) setV(m.outV, roundf(us / 5.8f) / 10, 1, Src::Hw);
  }
  if (!strcmp(m.type, "buzzer") && m.left > 0 && (int32_t)(now - m.stepAt) >= 0) {
    m.stepAt = now + m.stepMs;
    m.left--;
    if (m.fb) { sound(m, m.tog ? m.fb : m.fa); m.tog = !m.tog; if (!m.left) sound(m, 0); return; }
    m.sounding = !m.sounding && m.left > 0;
    sound(m, m.sounding ? m.fa : 0);
  }
}
void modCmd(Mod& m, const char* cmd, float x, uint8_t line, const char* text) {
  if (!m.ok) return;
  if (m.lcd) {
    if (!strcmp(cmd, "show") && line < m.rows) {
      char buf[21];
      snprintf(buf, sizeof buf, "%-*.*s", m.cols, m.cols, text);
      m.lcd->setCursor(0, line);
      m.lcd->print(buf);
    } else if (!strcmp(cmd, "clear")) m.lcd->clear();
    else if (!strcmp(cmd, "light")) { if (x >= 0.5f) m.lcd->backlight(); else m.lcd->noBacklight(); }
  } else if (m.oled) {
    int h = m.big ? 16 : 8;
    if (!strcmp(cmd, "show")) {
      m.oled->fillRect(0, line * h, 128, h, SSD1306_BLACK);
      m.oled->setCursor(0, line * h);
      m.oled->print(text);
      m.oled->display();
    } else if (!strcmp(cmd, "clear")) { m.oled->clearDisplay(); m.oled->display(); }
  } else if (!strcmp(m.type, "buzzer")) {
    m.stepAt = 0; m.tog = false; m.sounding = false; m.fb = 0;
    if (!strcmp(cmd, "beep")) { m.left = constrain((int)x, 1, 20) * 2; m.stepMs = 150; m.fa = 2000; }
    else if (!strcmp(cmd, "alarm")) { m.left = constrain((int)x, 1, 600) * 4; m.stepMs = 250; m.fa = 1000; m.fb = 1600; }
    else if (!strcmp(cmd, "tone")) { m.left = 2; m.stepMs = 500; m.fa = constrain((int)x, 50, 10000); }
    else if (!strcmp(cmd, "stop")) { m.left = 0; sound(m, 0); }
  }
}

/* ================================================================== */
/*  The engine                                                         */
/* ================================================================== */
void report(uint8_t v, float x, uint8_t dec) { decs[v] = dec; dirty |= (1ULL << v); }
void onValueChanged(uint8_t v, bool hadOld, float old, float now);

void setV(uint8_t v, float x, uint8_t dec, Src src) {
  if (v >= MAX_V) return;
  int i = ioOfV[v];
  if (i >= 0 && isOutMode(io[i].mode) && io[i].v == v) {
    if (io[i].mode == Mode::Out) x = x >= 0.5f ? 1 : 0;
    if (src != Src::Hw) applyOut(io[i], x);
  }
  bool hadOld = known[v];
  float old = val[v];
  val[v] = x;
  known[v] = true;
  if (src != Src::App) report(v, x, dec);
  if (!hadOld || fabsf(old - x) > 0.0001f) onValueChanged(v, hadOld, old, x);
}

void fillText(const char* tpl, char* out, size_t n) {
  size_t j = 0;
  for (const char* p = tpl; *p && j + 1 < n;) {
    int v, used = 0;
    if (p[0] == '{' && (p[1] == 'V' || p[1] == 'v') && sscanf(p + 2, "%d}%n", &v, &used) == 1 && used > 0 && v >= 0 && v < MAX_V) {
      char num[24];
      if (!known[v]) strcpy(num, "--");
      else if (fabsf(val[v] - roundf(val[v])) < 0.005f) snprintf(num, sizeof num, "%ld", lroundf(val[v]));
      else {
        dtostrf(val[v], 0, 2, num);
        char* e = num + strlen(num) - 1;
        while (*e == '0') *e-- = 0;
      }
      for (const char* q = num; *q && j + 1 < n; q++) out[j++] = *q;
      p += 2 + used;
    } else out[j++] = *p++;
  }
  out[j] = 0;
}

void runActions(int ri, uint8_t from) {
  Rule& r = rules[ri];
  for (uint8_t i = from; i < r.nAct; i++) {
    const Action& a = actions[r.a0 + i];
    switch (a.a) {
      case Act::Set: setV(a.v, a.x, 2, Src::Rule); break;
      case Act::Toggle: setV(a.v, (known[a.v] && val[a.v] >= 0.5f) ? 0 : 1, 0, Src::Rule); break;
      case Act::Pulse: {
        setV(a.v, a.x, 2, Src::Rule);
        int slot = -1;
        for (int t = 0; t < MAX_TIMERS; t++) if (timers[t].used && timers[t].v == a.v) { slot = t; break; }
        if (slot < 0) for (int t = 0; t < MAX_TIMERS; t++) if (!timers[t].used) { slot = t; break; }
        if (slot >= 0) timers[slot] = { true, a.v, 0, millis() + a.ms };
        break;
      }
      case Act::Cmd: {
        if (a.mod >= modCount) break;
        char text[64];
        fillText(textAt(a.text), text, sizeof text);
        modCmd(mods[a.mod], a.cmd, a.x, a.line, text);
        break;
      }
      case Act::Wait: {
        int k = 0;
        while (k < MAX_RULES && runners[k].rule >= 0) k++;
        if (k < MAX_RULES) runners[k] = { (int8_t)ri, (uint8_t)(i + 1), millis() + a.ms };
        return;
      }
    }
  }
}
void fire(int ri, const char* why) {
  Rule& r = rules[ri];
  for (int i = 0; i < r.nCond; i++) {
    const Cond& c = r.cond[i];
    if (c.v >= MAX_V || !known[c.v] || !compare(val[c.v], c.op, c.x)) return;
  }
  if (depth > 4) { Serial.print(F("[JB] rules trigger each other in a loop: ")); Serial.println(r.name); return; }
  for (int k = 0; k < MAX_RULES; k++) if (runners[k].rule == ri) runners[k].rule = -1;
  Serial.print(F("[JB] rule \"")); Serial.print(r.name); Serial.print(F("\": ")); Serial.println(why);
  depth++;
  runActions(ri, 0);
  depth--;
}
void onValueChanged(uint8_t v, bool hadOld, float old, float now) {
  for (int i = 0; i < ruleCount; i++) {
    Rule& r = rules[i];
    if (!r.on || r.v != v) continue;
    bool go = false;
    switch (r.t) {
      case Trig::On: go = hadOld && old < 0.5f && now >= 0.5f; break;
      case Trig::Off: go = hadOld && old >= 0.5f && now < 0.5f; break;
      case Trig::Change: go = hadOld; break;
      case Trig::Above: go = now > r.x && (!hadOld || old <= r.x); break;
      case Trig::Below: go = now < r.x && (!hadOld || old >= r.x); break;
      default: break;
    }
    if (go) fire(i, "value changed");
  }
}
void say(int mi, const char* text) {
  for (int i = 0; i < ruleCount; i++) {
    Rule& r = rules[i];
    if (!r.on || r.t != Trig::Msg || r.mod != mi) continue;
    const char* want = textAt(r.text);
    if (!*want || strstr(text, want)) fire(i, "module message");
  }
}

time_t clockAt = 0;           // internet time at clockMs (WiFi.getTime())
uint32_t clockMs = 0;
void runTimers() {
  uint32_t now = millis();
  for (int t = 0; t < MAX_TIMERS; t++)
    if (timers[t].used && (int32_t)(now - timers[t].at) >= 0) { timers[t].used = false; setV(timers[t].v, timers[t].x, 0, Src::Timer); }
  for (int k = 0; k < MAX_RULES; k++)
    if (runners[k].rule >= 0 && (int32_t)(now - runners[k].at) >= 0) {
      int ri = runners[k].rule; uint8_t next = runners[k].next;
      runners[k].rule = -1;
      depth++; runActions(ri, next); depth--;
    }
  for (int i = 0; i < ruleCount; i++) {
    Rule& r = rules[i];
    if (r.on && r.t == Trig::Every && (int32_t)(now - r.nextAt) >= 0) { r.nextAt = now + r.everyMs; fire(i, "timer"); }
  }
  // "At 07:30 on Mon–Fri"
  static uint32_t lastCheck = 0;
  if (!clockAt || now - lastCheck < 1000) return;
  lastCheck = now;
  long t = (long)clockAt + (long)((now - clockMs) / 1000) + (long)tzMinutes * 60;
  int minuteOfDay = (t / 60) % 1440;
  int32_t day = t / 86400;
  int wday = (day + 4) % 7;   // 1 Jan 1970 was a Thursday
  for (int i = 0; i < ruleCount; i++) {
    Rule& r = rules[i];
    if (!r.on || r.t != Trig::Time || r.atMin != minuteOfDay || r.lastDay == day || !(r.days & (1 << wday))) continue;
    r.lastDay = day;
    fire(i, "scheduled time");
  }
}

void readSensors() {
  uint32_t now = millis();
  for (int i = 0; i < ioCount; i++) {
    Io& c = io[i];
    switch (c.mode) {
      case Mode::In: {
        int raw = digitalRead(c.pin) == HIGH ? 1 : 0;
        if (c.inv) raw = !raw;
        if (raw != c.last && now - c.changedAt > 30) { c.last = raw; c.changedAt = now; setV(c.v, raw, 0, Src::Hw); }
        break;
      }
      case Mode::Analog:
        if ((int32_t)(now - c.nextAt) >= 0) {
          c.nextAt = now + c.everyMs;
          int raw = analogRead(c.pin);
          float x = c.unit == 1 ? roundf(raw * 1000.0f / 4095) / 10 : c.unit == 2 ? roundf(raw * 5000.0f / 4095) : raw;
          setV(c.v, x, c.unit == 1 ? 1 : 0, Src::Hw);
        }
        break;
      case Mode::Dht11:
      case Mode::Dht22:
        if ((int32_t)(now - c.nextAt) >= 0) {
          c.nextAt = now + c.everyMs;
          float t = c.dht->readTemperature(), h = c.dht->readHumidity();
          if (!isnan(t)) setV(c.v, roundf(t * 10) / 10, 1, Src::Hw);
          if (!isnan(h) && c.v2 < MAX_V) setV(c.v2, roundf(h * 10) / 10, 1, Src::Hw);
        }
        break;
      case Mode::Ds18b20:
        if (!c.converting && (int32_t)(now - c.nextAt) >= 0) { c.ds->requestTemperatures(); c.converting = true; c.nextAt = now + 800; }
        else if (c.converting && (int32_t)(now - c.nextAt) >= 0) {
          float t = c.ds->getTempCByIndex(0);
          c.converting = false;
          c.nextAt = now + c.everyMs;
          if (t > -100) setV(c.v, roundf(t * 100) / 100, 2, Src::Hw);
        }
        break;
      default: break;
    }
  }
}

/* ================================================================== */
/*  Apply the saved setup                                              */
/* ================================================================== */
bool validPin(int p) { return p >= 0 && p <= 19 && p != 0 && p != 1; }   // D0/D1: USB serial

void applySetup() {
  for (int v = 0; v < MAX_V; v++) ioOfV[v] = -1;
  uint16_t len = 0;
  EEPROM.get(EE_LEN, len);
  if (!ioVer[0] || len == 0 || len > MAX_SETUP) return;
  JsonDocument doc;
  EepromReader rd{EE_SETUP, (int)(EE_SETUP + len)};
  if (deserializeJson(doc, rd)) { Serial.println(F("[JB] saved setup is unreadable, ignoring it")); return; }
  tzMinutes = doc["tz"] | 0;

  for (JsonObjectConst p : doc["pins"].as<JsonArrayConst>()) {
    if (ioCount >= MAX_IO) break;
    Io& c = io[ioCount];
    c.mode = parseMode(p["mode"]);
    c.pin = p["gpio"] | -1;
    c.v = p["v"] | 0;
    c.v2 = p["v2"] | 255;
    c.inv = p["inv"] | false;
    const char* pull = p["pull"] | "";
    c.pull = !strcmp(pull, "up") ? 1 : 0;
    const char* unit = p["unit"] | "raw";
    c.unit = !strcmp(unit, "pct") ? 1 : !strcmp(unit, "mv") ? 2 : 0;
    c.everyMs = constrain((int)(p["every"] | 5), 1, 3600) * 1000UL;
    if (c.mode == Mode::None || c.v >= MAX_V || !validPin(c.pin)) { c.mode = Mode::None; continue; }
    switch (c.mode) {
      case Mode::Out: pinMode(c.pin, OUTPUT); digitalWrite(c.pin, c.inv ? HIGH : LOW); break;
      case Mode::In: pinMode(c.pin, c.pull == 1 ? INPUT_PULLUP : INPUT); break;
      case Mode::Analog: break;
      case Mode::Pwm: pinMode(c.pin, OUTPUT); analogWrite(c.pin, 0); break;
      case Mode::Servo: c.servo = new Servo(); c.servo->attach(c.pin); break;
      case Mode::Dht11: case Mode::Dht22:
        c.dht = new DHT(c.pin, c.mode == Mode::Dht11 ? DHT11 : DHT22);
        c.dht->begin();
        c.everyMs = max<uint32_t>(c.everyMs, 2000);
        if (c.v2 < MAX_V) { ioOfV[c.v2] = ioCount; owned[c.v2] = true; }
        break;
      case Mode::Ds18b20:
        c.ds = new DallasTemperature(new OneWire(c.pin));
        c.ds->begin();
        c.ds->setWaitForConversion(false);
        break;
      default: break;
    }
    ioOfV[c.v] = ioCount;
    if (!isOutMode(c.mode)) owned[c.v] = true;
    Serial.print(F("[JB] pin ")); Serial.print(c.pin); Serial.print(F(" -> V")); Serial.println(c.v);
    ioCount++;
  }

  for (JsonObjectConst j : doc["modules"].as<JsonArrayConst>()) {
    const char* type = j["type"] | "";
    if (strcmp(type, "lcd") && strcmp(type, "oled") && strcmp(type, "hcsr04") && strcmp(type, "buzzer")) {
      Serial.print(F("[JB] module \"")); Serial.print(type); Serial.println(F("\" needs an ESP32 board, skipped"));
      continue;
    }
    if (modCount >= MAX_MODS) break;
    Mod& m = mods[modCount];
    strlcpy(m.id, j["id"] | "", sizeof m.id);
    strlcpy(m.type, type, sizeof m.type);
    strlcpy(m.name, (j["name"] | type), sizeof m.name);
    m.addr = j["addr"] | 0;
    m.everyMs = (uint32_t)(constrain(j["every"] | 1.0f, 0.1f, 3600.0f) * 1000);
    if (!strcmp(type, "lcd")) { bool big = !strcmp(j["opt"]["size"] | "16x2", "20x4"); m.rows = big ? 4 : 2; m.cols = big ? 20 : 16; }
    if (!strcmp(type, "oled")) { m.big = j["opt"]["big"] | false; int h = j["opt"]["h"] | 64; m.rows = (h / 8) / (m.big ? 2 : 1); }
    if (!strcmp(type, "hcsr04")) { m.a = j["pins"]["trig"] | -1; m.b = j["pins"]["echo"] | -1; m.outV = j["out"]["cm"] | 255; if (m.outV < MAX_V) owned[m.outV] = true; }
    if (!strcmp(type, "buzzer")) { m.a = j["pins"]["sig"] | -1; m.passive = strcmp(j["opt"]["kind"] | "passive", "active") != 0; }
    if ((m.a >= 0 && !validPin(m.a)) || (m.b >= 0 && !validPin(m.b))) { Serial.println(F("[JB] module pins can't be used, skipped")); continue; }
    modBegin(m);
    modCount++;
  }

  for (JsonObjectConst j : doc["rules"].as<JsonArrayConst>()) {
    if (ruleCount >= MAX_RULES) { Serial.println(F("[JB] the UNO R4 runs the first 16 rules")); break; }
    Rule& r = rules[ruleCount];
    r = Rule();
    r.on = j["on"] | true;
    strlcpy(r.name, j["name"] | "rule", sizeof r.name);
    JsonObjectConst w = j["when"];
    r.t = parseTrig(w["type"]);
    r.v = w["v"] | 255;
    r.x = w["x"] | 0.0f;
    if (r.t == Trig::Msg) { int mi = modIndex(w["m"] | ""); r.mod = mi < 0 ? 255 : mi; r.text = keepText(w["text"] | ""); }
    r.everyMs = (uint32_t)(constrain(w["secs"] | 60.0f, 0.1f, 86400.0f) * 1000.0f);
    r.nextAt = millis() + r.everyMs;
    const char* at = w["at"] | "";
    if (strlen(at) >= 4) r.atMin = atoi(at) * 60 + atoi(strchr(at, ':') ? strchr(at, ':') + 1 : "0");
    if (w["days"].is<JsonArrayConst>()) { r.days = 0; for (JsonVariantConst d : w["days"].as<JsonArrayConst>()) { int x = d.as<int>(); if (x >= 0 && x <= 6) r.days |= 1 << x; } }
    for (JsonObjectConst c : j["if"].as<JsonArrayConst>()) {
      if (r.nCond >= MAX_CONDS) break;
      r.cond[r.nCond++] = { (uint8_t)(c["v"] | 255), parseOp(c["op"]), c["x"] | 0.0f };
    }
    r.a0 = actionCount;
    for (JsonObjectConst a : j["do"].as<JsonArrayConst>()) {
      if (actionCount >= MAX_ACTIONS) break;
      const char* type = a["type"] | "";
      Action& act = actions[actionCount];
      act = Action();
      act.v = a["v"] | 255;
      act.x = a["x"] | 1.0f;
      act.ms = (uint32_t)((a["secs"] | 1.0f) * 1000.0f);
      if (!strcmp(type, "set")) act.a = Act::Set;
      else if (!strcmp(type, "toggle")) act.a = Act::Toggle;
      else if (!strcmp(type, "pulse")) act.a = Act::Pulse;
      else if (!strcmp(type, "wait")) act.a = Act::Wait;
      else if (!strcmp(type, "cmd")) act.a = Act::Cmd;
      else continue;
      if (act.a == Act::Cmd) {
        int mi = modIndex(a["m"] | "");
        if (mi < 0) continue;
        act.mod = mi;
        strlcpy(act.cmd, a["cmd"] | "", sizeof act.cmd);
        act.x = a["x"] | 0.0f;
        act.line = constrain((int)(a["line"] | 1) - 1, 0, 7);
        const char* tx = a["text"] | "";
        if (*tx) act.text = keepText(tx);
      }
      bool usesV = act.a == Act::Set || act.a == Act::Toggle || act.a == Act::Pulse;
      if (usesV && act.v >= MAX_V) continue;
      actionCount++;
      r.nAct++;
    }
    bool needsV = r.t != Trig::Every && r.t != Trig::Time && r.t != Trig::Boot && r.t != Trig::Msg;
    if (r.t == Trig::None || (needsV && r.v >= MAX_V) || (r.t == Trig::Time && r.atMin < 0) || (r.t == Trig::Msg && r.mod == 255) || !r.nAct) {
      actionCount = r.a0;
      continue;
    }
    ruleCount++;
  }

  // Follow the app for outputs and every datastream the rules look at.
  for (int i = 0; i < ioCount; i++) if (isOutMode(io[i].mode)) listen |= 1ULL << io[i].v;
  for (int i = 0; i < ruleCount; i++) {
    if (rules[i].v < MAX_V) listen |= 1ULL << rules[i].v;
    for (int k = 0; k < rules[i].nCond; k++) if (rules[i].cond[k].v < MAX_V) listen |= 1ULL << rules[i].cond[k].v;
  }
  for (int i = 0; i < actionCount; i++) if (actions[i].v < MAX_V) listen |= 1ULL << actions[i].v;
  Serial.print(F("[JB] setup: ")); Serial.print(ioCount); Serial.print(F(" pin(s), ")); Serial.print(modCount);
  Serial.print(F(" module(s), ")); Serial.print(ruleCount); Serial.println(F(" rule(s)"));
}

/* ================================================================== */
/*  Server                                                             */
/* ================================================================== */
WiFiSSLClient net;
char host[80];
String since;
uint32_t lastSync = 0, backoff = 0;
bool online = false;

/** POST /rest/v1/rpc/<fn>. Reads the JSON reply into `out`. Returns the HTTP status (or < 0). */
int rpc(const char* fn, JsonDocument& body, JsonDocument& out) {
  if (!net.connect(host, 443)) return -1;
  String payload;
  serializeJson(body, payload);
  size_t n = payload.length();
  net.print(F("POST /rest/v1/rpc/")); net.print(fn); net.print(F(" HTTP/1.0\r\nHost: ")); net.print(host);
  net.print(F("\r\napikey: ")); net.print(JB_PUBLIC_KEY);
  if (strncmp(JB_PUBLIC_KEY, "sb_", 3)) { net.print(F("\r\nAuthorization: Bearer ")); net.print(JB_PUBLIC_KEY); }
  net.print(F("\r\nContent-Type: application/json\r\nContent-Length: ")); net.print(n);
  net.print(F("\r\nConnection: close\r\n\r\n"));
  net.print(payload);
  net.setTimeout(10000);
  String status = net.readStringUntil('\n');           // HTTP/1.1 200 OK
  int code = status.length() > 12 ? status.substring(9, 12).toInt() : -2;
  while (net.connected() || net.available()) {          // skip the headers
    String h = net.readStringUntil('\n');
    if (h.length() <= 1) break;
  }
  if (code == 200) {
    DeserializationError e = deserializeJson(out, net);
    if (e == DeserializationError::NoMemory) Serial.println(F("[JB] the setup is too big for the UNO R4's memory: remove some rules, texts or modules"));
    if (e) code = -3;
  } else {
    String err = net.readString();
    Serial.print(F("[JB] ")); Serial.print(fn); Serial.print(F(": HTTP ")); Serial.print(code); Serial.print(' '); Serial.println(err.substring(0, 160));
  }
  net.stop();
  return code;
}

bool connectBoard() {
  uint8_t mac[6];
  WiFi.macAddress(mac);
  char hw[18];
  snprintf(hw, sizeof hw, "%02X:%02X:%02X:%02X:%02X:%02X", mac[5], mac[4], mac[3], mac[2], mac[1], mac[0]);
  JsonDocument body, out;
  body["p_app_id"] = JB_APP_ID;
  body["p_app_key"] = JB_APP_KEY;
  body["p_hardware_id"] = hw;
  body["p_name"] = "UNO R4 WiFi";
  int code = rpc("device_connect", body, out);
  if (code != 200 || !out["token"].is<const char*>()) {
    if (code == 401 || code == 403 || code == 400) Serial.println(F("[JB] the App ID / App Key are wrong: download the sketch again from the app"));
    return false;
  }
  strlcpy(token, out["token"], sizeof token);
  saveSettings();
  Serial.println(F("[JB] registered with the project"));
  return true;
}

void applyFromApp(uint8_t v, float x) {
  if (!(listen & (1ULL << v)) || owned[v]) return;
  setV(v, x, 2, Src::App);
}

bool sync() {
  lastSync = millis();
  JsonDocument body;
  body["p_token"] = token;
  JsonObject values = body["p_values"].to<JsonObject>();
  uint64_t sent = dirty;
  for (int v = 0; v < MAX_V; v++) {
    if (!(sent & (1ULL << v))) continue;
    char key[5], num[20];
    snprintf(key, sizeof key, "V%d", v);
    dtostrf(val[v], 0, decs[v], num);
    values[key] = num;
  }
  if (since.length()) body["p_since"] = since; else body["p_since"] = nullptr;
  JsonObject meta = body["p_meta"].to<JsonObject>();
  meta["fw"] = JBR4_VERSION;
  meta["ip"] = WiFi.localIP().toString();
  meta["rssi"] = WiFi.RSSI();
  meta["chip"] = "UNO R4 WiFi";
  meta["io_ver"] = ioVer;
  JsonDocument out;
  int code = rpc("device_sync", body, out);
  if (code == 401 || code == 403) {   // token reset in the app: register again
    token[0] = 0;
    since = "";
    saveSettings();
    return false;
  }
  if (code != 200) { backoff = backoff ? min<uint32_t>(backoff * 2, 60000) : 2000; online = false; return false; }
  backoff = 0;
  dirty &= ~sent;
  since = out["server_time"].as<String>();
  if (!online) { online = true; Serial.println(F("[JB] ONLINE")); }

  if (out["io_ver"].is<const char*>() || out["io_ver"].is<long long>()) {
    String ver = out["io_ver"].as<String>();
    if (ver != ioVer) {
      size_t n = measureJson(out["io"]);
      if (n > MAX_SETUP) { Serial.println(F("[JB] the setup is too big for the UNO R4: remove some rules or texts")); }
      else {
        EepromWriter w;
        serializeJson(out["io"], w);
        uint16_t len = n;
        EEPROM.put(EE_LEN, len);
        strlcpy(ioVer, ver.c_str(), sizeof ioVer);
        saveSettings();
        Serial.println(F("[JB] new setup received, restarting to apply it"));
        delay(300);
        NVIC_SystemReset();
      }
      strlcpy(ioVer, ver.c_str(), sizeof ioVer);   // don't ask again until it changes
    }
  }
  for (JsonPair kv : out["pins"].as<JsonObject>()) {
    const char* k = kv.key().c_str();
    int v = atoi(k[0] == 'V' || k[0] == 'v' ? k + 1 : k);
    if (v < 0 || v >= MAX_V) continue;
    JsonVariantConst x = kv.value();
    applyFromApp(v, x.is<const char*>() ? atof(x.as<const char*>()) : x.as<float>());
  }
  return true;
}

void ensureWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  online = false;
  static uint32_t lastTry = 0;
  if (lastTry && millis() - lastTry < 15000) return;
  lastTry = millis();
  if (!ssid[0] || !strcmp(ssid, "your-wifi")) { Serial.println(F("[JB] no WiFi set: type  wifi NAME PASSWORD  in the Serial Monitor")); return; }
  Serial.print(F("[JB] connecting to WiFi ")); Serial.println(ssid);
  WiFi.begin(ssid, pass);   // waits up to ~10 s
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print(F("[JB] WiFi connected, IP ")); Serial.println(WiFi.localIP());
    for (int i = 0; i < 5 && !clockAt; i++) { unsigned long t = WiFi.getTime(); if (t > 1700000000UL) { clockAt = t; clockMs = millis(); } else delay(500); }
  }
}

/* ---------- Serial Monitor commands ---------- */
void serialCommands() {
  static String line;
  while (Serial.available()) {
    char c = Serial.read();
    if (c != '\n' && c != '\r') { if (line.length() < 140) line += c; continue; }
    line.trim();
    if (line.startsWith("wifi ")) {
      String rest = line.substring(5);
      int sp = rest.indexOf(' ');
      String s = sp < 0 ? rest : rest.substring(0, sp), p = sp < 0 ? "" : rest.substring(sp + 1);
      strlcpy(ssid, s.c_str(), sizeof ssid);
      strlcpy(pass, p.c_str(), sizeof pass);
      saveSettings();
      Serial.println(F("[JB] WiFi saved, reconnecting"));
      WiFi.disconnect();
    } else if (line == "info") {
      Serial.print(F("[JB] ")); Serial.print(JBR4_VERSION); Serial.print(F(" · WiFi ")); Serial.print(ssid);
      Serial.print(online ? F(" · online") : F(" · offline")); Serial.print(F(" · setup ")); Serial.println(ioVer[0] ? ioVer : "none");
    } else if (line == "reset") {
      EEPROM.put(EE_MAGIC, (uint32_t)0);
      Serial.println(F("[JB] forgotten, restarting"));
      delay(200);
      NVIC_SystemReset();
    }
    line = "";
  }
}

void setup() {
  Serial.begin(115200);
  uint32_t t0 = millis();
  while (!Serial && millis() - t0 < 1500) {}
  Serial.print(F("\n[JB] JBards IoT ")); Serial.print(JBR4_VERSION); Serial.println(F(" on UNO R4 WiFi"));
  analogReadResolution(12);
  const char* h = strstr(JB_SERVER, "://");
  strlcpy(host, h ? h + 3 : JB_SERVER, sizeof host);
  if (char* slash = strchr(host, '/')) *slash = 0;
  loadSettings();
  applySetup();
  if (!ioVer[0]) Serial.println(F("[JB] no setup yet: add pins in the app under Projects -> your project -> Hardware"));
  for (int i = 0; i < ruleCount; i++) if (rules[i].on && rules[i].t == Trig::Boot) fire(i, "board started");
}

void loop() {
  serialCommands();
  readSensors();
  runTimers();
  uint32_t now = millis();
  for (int i = 0; i < modCount; i++) modTick(mods[i], now);
  ensureWiFi();
  if (WiFi.status() != WL_CONNECTED) return;
  if (!token[0]) {
    static uint32_t lastReg = 0;
    if (!lastReg || now - lastReg > 10000) { lastReg = now; connectBoard(); }
    return;
  }
  uint32_t wait = backoff ? backoff : (dirty ? 300 : SYNC_MS);
  if (now - lastSync >= wait) sync();
}
