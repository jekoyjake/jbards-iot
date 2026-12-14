/*
 * JBards IoT universal firmware: module framework.
 *
 * Every add-on module (Hardware tab → Modules) is a Module object:
 *   - configure(): reads its settings from the setup JSON (setup(), before any task starts)
 *   - begin() / tick(): run in a module task. I2C, SPI, pin and radio modules share one task
 *     ("jbu-mod", the only task that touches the I2C and SPI buses); each serial (UART) module
 *     gets its own task, so a slow module (an SMS that takes 10 s) never holds up the others.
 *   - command(): Logic blocks ("Show text", "Send SMS"…), console lines, followed datastreams,
 *     all delivered through the module's queue, so they run in the module's own task.
 * Modules talk back through modReading() / modText() / modEvent(), which are thread-safe.
 */
#pragma once
#include <Arduino.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <SPI.h>

constexpr int MAX_MODULES = 12;

/* Implemented in JBardsUniversal.ino (thread-safe). */
void modReading(uint8_t v, float x, uint8_t dec);   // a number for datastream V`v` (rules see it)
void modText(uint8_t v, const char* s);              // text for a string / location datastream
void modEvent(uint8_t mi, const char* text);         // the module "says" something (Logic trigger, console)
bool engineValue(uint8_t v, float& x);               // current value of a datastream (for SD logging)
bool contactNumber(const char* name, char* out, size_t cap);   // "Owner" → "+639171234567" (this device's contacts)
bool isContact(const char* number);                  // is this phone number one of the device's contacts?
int contactCount();

/** Something for a module to do: a Logic block, a console line ("con"), a followed datastream ("in"), a shared value ("share"). */
struct ModCmd {
  char cmd[10];
  float x;
  int16_t reg;
  uint8_t line;
  char to[24];
  char text[200];
  uint32_t qid;      // server SMS queue: the text's id (0 = not from the queue)
};

/* ---------- shared buses (set from the setup, used by the jbu-mod task only) ---------- */
int busSda = -1, busScl = -1, busSck = -1, busMiso = -1, busMosi = -1;
uint32_t busI2cHz = 100000;
bool i2cUp = false, spiUp = false;

void busesBegin() {
  if (busSda >= 0 && busScl >= 0 && !i2cUp) {
    i2cUp = Wire.begin(busSda, busScl, busI2cHz);
    Wire.setTimeOut(50);
    Serial.printf("[JBU] I2C bus on SDA GPIO %d, SCL GPIO %d (%lu kHz)%s\n", busSda, busScl, (unsigned long)(busI2cHz / 1000), i2cUp ? "" : ": FAILED");
  }
  if (busSck >= 0 && busMiso >= 0 && busMosi >= 0 && !spiUp) {
    SPI.begin(busSck, busMiso, busMosi, -1);
    spiUp = true;
    Serial.printf("[JBU] SPI bus on SCK GPIO %d, MISO GPIO %d, MOSI GPIO %d\n", busSck, busMiso, busMosi);
  }
}

bool i2cProbe(uint8_t a) { Wire.beginTransmission(a); return Wire.endTransmission() == 0; }
/** Write `n` bytes to register `reg` (reg < 0: no register byte). */
bool i2cWrite(uint8_t a, int reg, const uint8_t* d, size_t n) {
  Wire.beginTransmission(a);
  if (reg >= 0) Wire.write((uint8_t)reg);
  if (n) Wire.write(d, n);
  return Wire.endTransmission() == 0;
}
bool i2cWrite8(uint8_t a, uint8_t reg, uint8_t v) { return i2cWrite(a, reg, &v, 1); }
/** Read `n` bytes, starting at register `reg` (reg < 0: just read). */
bool i2cRead(uint8_t a, int reg, uint8_t* d, size_t n) {
  if (reg >= 0) {
    Wire.beginTransmission(a);
    Wire.write((uint8_t)reg);
    if (Wire.endTransmission(false) != 0) return false;
  }
  if (Wire.requestFrom((int)a, (int)n) != (int)n) return false;
  for (size_t i = 0; i < n; i++) d[i] = Wire.read();
  return true;
}

/** One SPI exchange with CS low: sends `tx`, fills `rx` (either may be null). */
void spiXfer(int cs, uint32_t hz, uint8_t mode, const uint8_t* tx, uint8_t* rx, size_t n) {
  static const uint8_t modes[4] = {SPI_MODE0, SPI_MODE1, SPI_MODE2, SPI_MODE3};
  SPI.beginTransaction(SPISettings(hz, MSBFIRST, modes[mode & 3]));
  digitalWrite(cs, LOW);
  for (size_t i = 0; i < n; i++) {
    uint8_t r = SPI.transfer(tx ? tx[i] : 0);
    if (rx) rx[i] = r;
  }
  digitalWrite(cs, HIGH);
  SPI.endTransaction();
}

/* ---------- small helpers ---------- */
/** "FF 01 86" / "ff0186" → bytes. Returns the count, or -1 if it isn't hex. */
int parseHex(const char* s, uint8_t* out, int max) {
  int n = 0, hi = -1;
  for (; *s; s++) {
    char c = *s;
    if (c == ' ' || c == ',' || c == ':' || c == '\t') { if (hi >= 0) return -1; continue; }
    if (c == '0' && (s[1] == 'x' || s[1] == 'X') && hi < 0) { s++; continue; }
    int v = isdigit((unsigned char)c) ? c - '0' : (c >= 'a' && c <= 'f') ? c - 'a' + 10 : (c >= 'A' && c <= 'F') ? c - 'A' + 10 : -1;
    if (v < 0) return -1;
    if (hi < 0) hi = v;
    else { if (n >= max) return n; out[n++] = (hi << 4) | v; hi = -1; }
  }
  return hi >= 0 ? -1 : n;
}
void toHex(const uint8_t* b, size_t n, char* out, size_t cap) {
  size_t j = 0;
  for (size_t i = 0; i < n && j + 3 < cap; i++) j += snprintf(out + j, cap - j, i ? " %02X" : "%02X", b[i]);
  out[j] = 0;
}
/** Modbus RTU CRC16 (poly 0xA001, init 0xFFFF), sent low byte first. */
uint16_t crc16Modbus(const uint8_t* d, size_t n) {
  uint16_t c = 0xFFFF;
  for (size_t i = 0; i < n; i++) {
    c ^= d[i];
    for (int b = 0; b < 8; b++) c = (c & 1) ? (c >> 1) ^ 0xA001 : c >> 1;
  }
  return c;
}
/** Case-insensitive "contains". */
bool containsNoCase(const char* hay, const char* needle) {
  if (!*needle) return true;
  for (; *hay; hay++) {
    const char *h = hay, *n = needle;
    while (*h && *n && tolower((unsigned char)*h) == tolower((unsigned char)*n)) { h++; n++; }
    if (!*n) return true;
  }
  return false;
}
/**
 * Number at the {n} spot of `pattern` in `text` ("+CSQ: {n}," in "+CSQ: 18,0" → 18).
 * No pattern: the first number in the text. Returns false when it isn't there.
 */
bool findNumber(const char* text, const char* pattern, float& out) {
  auto numStart = [](const char* p) { return isdigit((unsigned char)*p) || ((*p == '-' || *p == '+' || *p == '.') && isdigit((unsigned char)p[1])); };
  const char* from = text;
  if (pattern && *pattern) {
    const char* brace = strstr(pattern, "{n}");
    if (!brace) {                                  // no {n}: just "does it say this?"
      if (!containsNoCase(text, pattern)) return false;
      out = 1;
      return true;
    }
    char prefix[64];
    size_t pl = min((size_t)(brace - pattern), sizeof(prefix) - 1);
    memcpy(prefix, pattern, pl);
    prefix[pl] = 0;
    if (pl) {
      const char* at = strstr(text, prefix);
      if (!at) return false;
      from = at + pl;
      while (*from == ' ') from++;
      if (!numStart(from)) return false;           // the number must be right at {n}
      out = strtof(from, nullptr);
      return true;
    }
  }
  while (*from && !numStart(from)) from++;         // first number in the text
  if (!*from) return false;
  out = strtof(from, nullptr);
  return true;
}

/** How to read a number out of bytes. */
struct BinParse {
  uint8_t at = 0, type = 3;   // type: 0 u8, 1 s8, 2 u16, 3 s16, 4 u32, 5 s32, 6 f32
  bool le = false;            // low byte (or for Modbus: low word) first
  uint8_t shift = 0;
  uint32_t mask = 0;
  float scale = 1, add = 0;
  uint8_t dec = 2;
};
uint8_t parseType(const char* t) {
  static const char* names[] = {"u8", "s8", "u16", "s16", "u32", "s32", "f32"};
  for (int i = 0; i < 7; i++) if (t && !strcmp(t, names[i])) return i;
  return 2;
}
uint8_t typeBytes(uint8_t t) { return t < 2 ? 1 : t < 4 ? 2 : 4; }
void readBinParse(JsonObjectConst j, BinParse& p) {
  p.at = j["at"] | 0;
  p.type = parseType(j["type"] | "u16");
  p.le = j["le"] | false;
  p.shift = j["shift"] | 0;
  p.mask = j["mask"] | 0;
  p.scale = j["scale"] | 1.0f;
  p.add = j["add"] | 0.0f;
  p.dec = j["dec"] | 2;
}
/** bytes → number. `words` = Modbus (le swaps 16-bit words, bytes stay big-endian). */
bool binValue(const uint8_t* b, size_t n, const BinParse& p, float& out, bool words = false) {
  uint8_t sz = typeBytes(p.type);
  if (p.at + sz > n) return false;
  uint8_t t[4];
  memcpy(t, b + p.at, sz);
  uint32_t u = 0;
  if (words && sz == 4 && p.le) { uint8_t s[4] = {t[2], t[3], t[0], t[1]}; memcpy(t, s, 4); }
  if (!words && p.le) for (int i = sz - 1; i >= 0; i--) u = (u << 8) | t[i];
  else for (int i = 0; i < sz; i++) u = (u << 8) | t[i];
  float v;
  if (p.type == 6) {
    float f;
    memcpy(&f, &u, 4);
    v = f;
  } else if (p.type == 1 || p.type == 3 || p.type == 5) {   // signed: sign-extend, then shift keeps the sign
    int32_t s = p.type == 1 ? (int8_t)u : p.type == 3 ? (int16_t)u : (int32_t)u;
    if (p.shift) s >>= p.shift;
    if (p.mask) s &= (int32_t)p.mask;
    v = s;
  } else {
    if (p.shift) u >>= p.shift;
    if (p.mask) u &= p.mask;
    v = u;
  }
  out = v * p.scale + p.add;
  return true;
}

/* ================================================================== */
/*  Module                                                             */
/* ================================================================== */

class Module {
 public:
  char id[8] = "";
  char name[24] = "";
  uint8_t index = 0;
  uint32_t everyMs = 5000, nextAt = 0;
  int conV = -1;                                  // console datastream
  struct Bind { char k[8]; uint8_t v; };
  Bind outs[10]; uint8_t nOut = 0;                // reading → datastream
  Bind ins[4];   uint8_t nIn = 0;                 // input → datastream it follows
  uint8_t share[16]; uint8_t nShare = 0;          // link: datastreams sent · SD: datastreams logged
  struct Recv { uint8_t from, to; };
  Recv recv[12]; uint8_t nRecv = 0;               // link: remote V → local V
  QueueHandle_t q = nullptr;
  bool ok = false;
  /** In onInput(): the value came with the first sync after a restart (the stored one, not a new write). */
  bool inputIsOld = false;

  virtual ~Module() {}
  /** Settings from the setup JSON. false = this module can't run (the reason was logged). */
  virtual bool configure(JsonObjectConst j) { return true; }
  virtual void begin() {}
  virtual void tick(uint32_t now) {}
  virtual void command(const ModCmd& c) {}
  virtual void onInput(const char* key, const char* value) {}
  virtual void onShare(uint8_t v, float x) {}
  /** Console line from a Terminal widget. Default: the same as a "send" block. */
  virtual void console(const char* line) {
    ModCmd c{};
    strlcpy(c.cmd, "send", sizeof c.cmd);
    strlcpy(c.text, line, sizeof c.text);
    command(c);
  }
  /** Serial modules run in a task of their own (they wait for replies). */
  virtual bool ownTask() const { return false; }
  /** Stack of the module's own task (bytes). */
  virtual uint32_t stackSize() const { return 6144; }
  /** Sends the datastreams in `share` to other boards when they change (radio links). */
  virtual bool sharesValues() const { return false; }
  /** {V2} in this module's commands becomes a hex byte ("1A") instead of "26". */
  virtual bool hexText() const { return false; }

  void dispatch(const ModCmd& c) {
    if (!strcmp(c.cmd, "con")) console(c.text);
    else if (!strcmp(c.cmd, "in")) { inputIsOld = c.reg == 1; onInput(c.to, c.text); inputIsOld = false; }
    else if (!strcmp(c.cmd, "share")) onShare((uint8_t)c.reg, c.x);
    else command(c);
  }
  void drain() {
    ModCmd c;
    while (q && xQueueReceive(q, &c, 0) == pdTRUE) dispatch(c);
  }
  bool post(const ModCmd& c) { return q && xQueueSend(q, &c, 0) == pdTRUE; }
  bool due(uint32_t now) {
    if ((int32_t)(now - nextAt) < 0) return false;
    nextAt = now + everyMs;
    return true;
  }
  int outV(const char* k) const {
    for (int i = 0; i < nOut; i++) if (!strcmp(outs[i].k, k)) return outs[i].v;
    return -1;
  }
  bool wants(const char* k) const { return outV(k) >= 0; }
  void pub(const char* k, float x, uint8_t dec) { int v = outV(k); if (v >= 0) modReading(v, x, dec); }
  void pubText(const char* k, const char* s) { int v = outV(k); if (v >= 0) modText(v, s); }
  /** The module says something: Logic "When a module says…", console, Serial Monitor. */
  void say(const char* fmt, ...) {
    char buf[160];
    va_list ap; va_start(ap, fmt); vsnprintf(buf, sizeof buf, fmt, ap); va_end(ap);
    modEvent(index, buf);
  }
  /** A reply for the console only (and the Serial Monitor). */
  void reply(const char* fmt, ...) {
    char buf[160];
    va_list ap; va_start(ap, fmt); vsnprintf(buf, sizeof buf, fmt, ap); va_end(ap);
    Serial.printf("[JBU] %s: %s\n", name, buf);
    if (conV >= 0) modText(conV, buf);
  }
  void log(const char* fmt, ...) {
    char buf[200];
    va_list ap; va_start(ap, fmt); vsnprintf(buf, sizeof buf, fmt, ap); va_end(ap);
    Serial.printf("[JBU] %s: %s\n", name, buf);
  }
};

/** Reads a GPIO from the module's "pins" object (-1 = not set). */
int modPin(JsonObjectConst j, const char* key) { return j["pins"][key] | -1; }
bool pinOk(int g, bool drives) { return g >= 0 && (drives ? GPIO_IS_VALID_OUTPUT_GPIO(g) : GPIO_IS_VALID_GPIO(g)); }

/* ---------- serial ports for modules: UART1, then UART2 where the chip has it ---------- */
#if defined(SOC_UART_HP_NUM)
constexpr int MOD_UARTS = SOC_UART_HP_NUM - 1;
#else
constexpr int MOD_UARTS = SOC_UART_NUM - 1;
#endif
int uartsUsed = 0;
HardwareSerial* takeUart() {
  if (uartsUsed >= MOD_UARTS) return nullptr;
  return new HardwareSerial(1 + uartsUsed++);
}
uint32_t serialFrame(const char* f) {
  if (!f || !strcmp(f, "8N1")) return SERIAL_8N1;
  if (!strcmp(f, "8E1")) return SERIAL_8E1;
  if (!strcmp(f, "8O1")) return SERIAL_8O1;
  if (!strcmp(f, "8N2")) return SERIAL_8N2;
  if (!strcmp(f, "7E1")) return SERIAL_7E1;
  if (!strcmp(f, "7O1")) return SERIAL_7O1;
  return SERIAL_8N1;
}

/** Base for serial modules: a port, pins, speed, and line reading. */
class UartModule : public Module {
 public:
  HardwareSerial* port = nullptr;
  int rx = -1, tx = -1, de = -1;
  uint32_t baud = 9600, frame = SERIAL_8N1;
  bool ownTask() const override { return true; }

  bool configureUart(JsonObjectConst j, bool needRx = true, bool needTx = true) {
    rx = modPin(j, "rx");
    tx = modPin(j, "tx");
    baud = j["baud"] | 9600;
    if ((needRx && !pinOk(rx, false)) || (needTx && !pinOk(tx, true)) || (rx >= 0 && rx == tx)) {
      log("pins RX GPIO %d / TX GPIO %d can't be used", rx, tx);
      return false;
    }
    port = takeUart();
    if (!port) { log("no free serial port on this chip"); return false; }
    return true;
  }
  void beginUart() {
    port->setRxBufferSize(1024);
    port->begin(baud, frame, rx, tx);
    if (de >= 0) {
      port->setPins(rx, tx, -1, de);
      port->setMode(UART_MODE_RS485_HALF_DUPLEX);
    }
  }
  /** Reads one line (without the line ending) if a whole one has arrived within `ms`. */
  bool readLine(char* buf, size_t cap, uint32_t ms) {
    uint32_t t0 = millis();
    while (millis() - t0 < ms) {
      while (port->available()) {
        char c = port->read();
        if (c == '\r' || c == '\n') {
          if (lineLen == 0) continue;
          size_t n = min(lineLen, cap - 1);
          memcpy(buf, lineBuf, n);
          buf[n] = 0;
          lineLen = 0;
          return true;
        }
        if (lineLen < sizeof(lineBuf) - 1) lineBuf[lineLen++] = c;
      }
      if (ms) vTaskDelay(pdMS_TO_TICKS(5));
    }
    return false;
  }
  /** Reads exactly `n` bytes within `ms`. */
  size_t readBytes(uint8_t* b, size_t n, uint32_t ms) {
    size_t got = 0;
    uint32_t t0 = millis();
    while (got < n && millis() - t0 < ms) {
      while (port->available() && got < n) b[got++] = port->read();
      if (got < n) vTaskDelay(pdMS_TO_TICKS(2));
    }
    return got;
  }
  void flushIn() { while (port->available()) port->read(); lineLen = 0; }

 private:
  char lineBuf[256];
  size_t lineLen = 0;
};
