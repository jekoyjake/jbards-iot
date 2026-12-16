/* JBards IoT universal firmware: I2C sensors, pin sensors and pin outputs. */
#pragma once
#include "JBUCore.h"
#include <Preferences.h>
#include <Adafruit_NeoPixel.h>
#include <esp_timer.h>
#include <sys/time.h>

/* ================================================================== */
/*  I2C sensors                                                        */
/* ================================================================== */

/** Base for I2C modules: address, "not found" reporting, retry. */
class I2cModule : public Module {
 public:
  uint8_t addr = 0;
  uint32_t retryAt = 0;
  bool configure(JsonObjectConst j) override { addr = j["addr"] | 0; return true; }
  /** Finds the chip at `addr` (or the first of `alts` when addr is 0). */
  bool find(std::initializer_list<uint8_t> alts) {
    if (!addr) for (uint8_t a : alts) if (i2cProbe(a)) { addr = a; break; }
    if (addr && i2cProbe(addr)) return true;
    log("not found on the I2C bus%s. Check SDA/SCL wiring and power", addr ? "" : " (no address answered)");
    return false;
  }
  /** Not found at start: try again every 10 s (loose wire fixed, sensor plugged in later). */
  bool alive(uint32_t now) {
    if (ok) return true;
    if ((int32_t)(now - retryAt) < 0) return false;
    retryAt = now + 10000;
    begin();
    return ok;
  }
};

/* ---------------- BME280 / BMP280 ---------------- */
class Bme280Module : public I2cModule {
  bool hasHum = false;
  uint16_t T1, P1; int16_t T2, T3, P2, P3, P4, P5, P6, P7, P8, P9;
  uint8_t H1, H3; int16_t H2, H4, H5; int8_t H6;
  uint16_t u16(const uint8_t* b) { return b[0] | (b[1] << 8); }
 public:
  void begin() override {
    if (!find({0x76, 0x77})) return;
    uint8_t id = 0, c[26], h[7];
    i2cRead(addr, 0xD0, &id, 1);
    if (id != 0x60 && id != 0x58) { log("chip at 0x%02X is not a BME280/BMP280 (id 0x%02X)", addr, id); return; }
    hasHum = id == 0x60;
    i2cWrite8(addr, 0xE0, 0xB6);   // soft reset
    delay(5);
    if (!i2cRead(addr, 0x88, c, 26)) return;
    T1 = u16(c); T2 = u16(c + 2); T3 = u16(c + 4);
    P1 = u16(c + 6); P2 = u16(c + 8); P3 = u16(c + 10); P4 = u16(c + 12); P5 = u16(c + 14);
    P6 = u16(c + 16); P7 = u16(c + 18); P8 = u16(c + 20); P9 = u16(c + 22);
    H1 = c[25];
    if (hasHum && i2cRead(addr, 0xE1, h, 7)) {
      H2 = u16(h); H3 = h[2];
      H4 = (int16_t)((int8_t)h[3] * 16) | (h[4] & 0x0F);
      H5 = (int16_t)((int8_t)h[5] * 16) | (h[4] >> 4);
      H6 = (int8_t)h[6];
      i2cWrite8(addr, 0xF2, 0x01);             // humidity x1
    }
    i2cWrite8(addr, 0xF5, 0xA0);               // 1 s standby, no filter
    i2cWrite8(addr, 0xF4, 0x27);               // temp x1, pressure x1, normal mode
    ok = true;
    log("%s ready at 0x%02X", hasHum ? "BME280" : "BMP280", addr);
  }
  void tick(uint32_t now) override {
    if (!due(now) || !alive(now)) return;
    uint8_t d[8];
    if (!i2cRead(addr, 0xF7, d, 8)) { log("no reading"); return; }
    int32_t adcP = (d[0] << 12) | (d[1] << 4) | (d[2] >> 4), adcT = (d[3] << 12) | (d[4] << 4) | (d[5] >> 4), adcH = (d[6] << 8) | d[7];
    // Bosch datasheet compensation (fixed point).
    int32_t v1 = ((((adcT >> 3) - ((int32_t)T1 << 1))) * T2) >> 11;
    int32_t v2 = (((((adcT >> 4) - (int32_t)T1) * ((adcT >> 4) - (int32_t)T1)) >> 12) * T3) >> 14;
    int32_t tFine = v1 + v2;
    float t = ((tFine * 5 + 128) >> 8) / 100.0f;
    int64_t a = (int64_t)tFine - 128000, b = a * a * P6;
    b += (a * P5) << 17;
    b += (int64_t)P4 << 35;
    a = ((a * a * P3) >> 8) + ((a * P2) << 12);
    a = (((((int64_t)1) << 47) + a) * P1) >> 33;
    float p = NAN;
    if (a != 0) {
      int64_t pr = 1048576 - adcP;
      pr = (((pr << 31) - b) * 3125) / a;
      a = ((int64_t)P9 * (pr >> 13) * (pr >> 13)) >> 25;
      b = ((int64_t)P8 * pr) >> 19;
      pr = ((pr + a + b) >> 8) + ((int64_t)P7 << 4);
      p = pr / 25600.0f;
    }
    pub("temp", roundf(t * 10) / 10, 1);
    if (!isnan(p)) pub("pres", roundf(p * 10) / 10, 1);
    if (hasHum) {
      int32_t x = tFine - 76800;
      x = (((((adcH << 14) - ((int32_t)H4 << 20) - ((int32_t)H5 * x)) + 16384) >> 15) *
           (((((((x * H6) >> 10) * (((x * H3) >> 11) + 32768)) >> 10) + 2097152) * H2 + 8192) >> 14));
      x = x - (((((x >> 15) * (x >> 15)) >> 7) * H1) >> 4);
      x = constrain(x, 0, 419430400);
      pub("hum", roundf((x >> 12) / 102.4f) / 10, 1);
    }
  }
};

/* ---------------- AHT10 / AHT20 ---------------- */
class Aht20Module : public I2cModule {
  uint32_t readAt = 0;
 public:
  void begin() override {
    if (!find({0x38})) return;
    delay(40);
    uint8_t st = 0;
    i2cRead(addr, -1, &st, 1);
    if (!(st & 0x08)) { const uint8_t init[] = {0x08, 0x00}; i2cWrite(addr, 0xBE, init, 2); delay(10); }
    ok = true;
    log("AHT ready at 0x%02X", addr);
  }
  void tick(uint32_t now) override {
    if (readAt && (int32_t)(now - readAt) >= 0) {   // measurement takes 80 ms
      readAt = 0;
      uint8_t d[6];
      if (!i2cRead(addr, -1, d, 6) || (d[0] & 0x80)) { log("no reading"); return; }
      uint32_t h = ((uint32_t)d[1] << 12) | (d[2] << 4) | (d[3] >> 4), t = ((uint32_t)(d[3] & 0x0F) << 16) | (d[4] << 8) | d[5];
      pub("temp", roundf((t * 200.0f / 1048576.0f - 50) * 10) / 10, 1);
      pub("hum", roundf(h * 1000.0f / 1048576.0f) / 10, 1);
      return;
    }
    if (!due(now) || !alive(now)) return;
    const uint8_t go[] = {0x33, 0x00};
    if (i2cWrite(addr, 0xAC, go, 2)) readAt = now + 85;
  }
};

/* ---------------- SHT30 / SHT31 ---------------- */
class Sht31Module : public I2cModule {
  uint32_t readAt = 0;
  static uint8_t crc8(const uint8_t* d) {
    uint8_t c = 0xFF;
    for (int i = 0; i < 2; i++) { c ^= d[i]; for (int b = 0; b < 8; b++) c = (c & 0x80) ? (c << 1) ^ 0x31 : c << 1; }
    return c;
  }
 public:
  void begin() override {
    if (!find({0x44, 0x45})) return;
    const uint8_t rst = 0xA2;
    i2cWrite(addr, 0x30, &rst, 1);
    delay(2);
    ok = true;
    log("SHT3x ready at 0x%02X", addr);
  }
  void tick(uint32_t now) override {
    if (readAt && (int32_t)(now - readAt) >= 0) {
      readAt = 0;
      uint8_t d[6];
      if (!i2cRead(addr, -1, d, 6) || crc8(d) != d[2] || crc8(d + 3) != d[5]) { log("no reading"); return; }
      pub("temp", roundf((-45 + 175.0f * ((d[0] << 8) | d[1]) / 65535.0f) * 10) / 10, 1);
      pub("hum", roundf(1000.0f * ((d[3] << 8) | d[4]) / 65535.0f) / 10, 1);
      return;
    }
    if (!due(now) || !alive(now)) return;
    const uint8_t go = 0x00;                 // 0x2400: single shot, high repeatability
    if (i2cWrite(addr, 0x24, &go, 1)) readAt = now + 20;
  }
};

/* ---------------- BH1750 ---------------- */
class Bh1750Module : public I2cModule {
 public:
  void begin() override {
    if (!find({0x23, 0x5C})) return;
    i2cWrite(addr, 0x01, nullptr, 0);   // power on
    i2cWrite(addr, 0x10, nullptr, 0);   // continuous, 1 lx resolution
    ok = true;
    log("BH1750 ready at 0x%02X", addr);
  }
  void tick(uint32_t now) override {
    if (!due(now) || !alive(now)) return;
    uint8_t d[2];
    if (i2cRead(addr, -1, d, 2)) pub("lux", roundf(((d[0] << 8) | d[1]) / 1.2f), 0);
    else log("no reading");
  }
};

/* ---------------- MPU6050 ---------------- */
class Mpu6050Module : public I2cModule {
  uint32_t sampleAt = 0;
  float shake = 0;
  float ax, ay, az, gx, gy, gz;
  bool sample() {
    uint8_t d[14];
    if (!i2cRead(addr, 0x3B, d, 14)) return false;
    auto s = [&](int i) { return (int16_t)((d[i] << 8) | d[i + 1]); };
    ax = s(0) / 16384.0f; ay = s(2) / 16384.0f; az = s(4) / 16384.0f;
    gx = s(8) / 131.0f; gy = s(10) / 131.0f; gz = s(12) / 131.0f;
    shake = max(shake, fabsf(sqrtf(ax * ax + ay * ay + az * az) - 1));
    return true;
  }
 public:
  void begin() override {
    if (!find({0x68, 0x69})) return;
    i2cWrite8(addr, 0x6B, 0x00);   // wake up
    i2cWrite8(addr, 0x1A, 0x03);   // 44 Hz low-pass
    i2cWrite8(addr, 0x1B, 0x00);   // ±250 °/s
    i2cWrite8(addr, 0x1C, 0x00);   // ±2 g
    ok = true;
    log("MPU6050 ready at 0x%02X", addr);
  }
  void tick(uint32_t now) override {
    if (ok && (int32_t)(now - sampleAt) >= 0) { sampleAt = now + 20; sample(); }   // 50 Hz, for "shake"
    if (!due(now) || !alive(now) || !sample()) return;
    float r2 = 180 / PI;
    pub("pitch", roundf(atan2f(-ax, sqrtf(ay * ay + az * az)) * r2 * 10) / 10, 1);
    pub("roll", roundf(atan2f(ay, az) * r2 * 10) / 10, 1);
    pub("ax", ax, 2); pub("ay", ay, 2); pub("az", az, 2);
    pub("gx", gx, 1); pub("gy", gy, 1); pub("gz", gz, 1);
    pub("shake", shake, 2);
    shake = 0;
  }
};

/* ---------------- DS3231 real-time clock ---------------- */
static uint8_t bcd2(uint8_t b) { return (b >> 4) * 10 + (b & 15); }
static uint8_t tobcd(int v) { return ((v / 10) << 4) | (v % 10); }
class Ds3231Module : public I2cModule {
  uint32_t syncAt = 0;
  bool readClock(time_t& t) {
    uint8_t d[7];
    if (!i2cRead(addr, 0x00, d, 7)) return false;
    struct tm tmv = {};
    tmv.tm_sec = bcd2(d[0] & 0x7F); tmv.tm_min = bcd2(d[1] & 0x7F);
    tmv.tm_hour = (d[2] & 0x40) ? bcd2(d[2] & 0x1F) % 12 + ((d[2] & 0x20) ? 12 : 0) : bcd2(d[2] & 0x3F);
    tmv.tm_mday = bcd2(d[4]); tmv.tm_mon = bcd2(d[5] & 0x1F) - 1; tmv.tm_year = bcd2(d[6]) + 100;
    t = mktime(&tmv);           // the board's TZ is UTC: the RTC keeps UTC
    return tmv.tm_year > 120;
  }
 public:
  void begin() override {
    if (!find({0x68})) return;
    ok = true;
    time_t t;
    if (time(nullptr) < 1700000000 && readClock(t) && t > 1700000000) {
      struct timeval tv = {t, 0};
      settimeofday(&tv, nullptr);
      log("clock set from the DS3231 (no internet needed for \"at a time\" rules)");
    } else log("DS3231 ready at 0x%02X", addr);
  }
  void tick(uint32_t now) override {
    if (!alive(now)) return;
    if ((int32_t)(now - syncAt) >= 0) {   // keep the RTC right while the internet clock is known
      syncAt = now + 3600000UL;
      time_t sys = time(nullptr), rtc;
      if (sys > 1700000000 && (!readClock(rtc) || labs((long)(rtc - sys)) > 2)) {
        struct tm g;
        gmtime_r(&sys, &g);
        uint8_t d[7] = {tobcd(g.tm_sec), tobcd(g.tm_min), tobcd(g.tm_hour), (uint8_t)(g.tm_wday + 1), tobcd(g.tm_mday), tobcd(g.tm_mon + 1), tobcd(g.tm_year - 100)};
        if (i2cWrite(addr, 0x00, d, 7)) log("clock saved to the DS3231");
      } else if (sys < 1700000000 && readClock(rtc) && rtc > 1700000000) {
        struct timeval tv = {rtc, 0};
        settimeofday(&tv, nullptr);
      }
    }
    if (!due(now)) return;
    uint8_t d[2];
    if (i2cRead(addr, 0x11, d, 2)) pub("temp", (int8_t)d[0] + (d[1] >> 6) * 0.25f, 2);
  }
};

/* ---------------- INA219 ---------------- */
class Ina219Module : public I2cModule {
  float shunt = 0.1f;
 public:
  bool configure(JsonObjectConst j) override {
    I2cModule::configure(j);
    shunt = j["opt"]["shunt"] | 0.1f;
    if (shunt <= 0) shunt = 0.1f;
    return true;
  }
  void begin() override {
    if (!find({0x40, 0x41, 0x44, 0x45})) return;
    const uint8_t cfg[] = {0x39, 0x9F};   // 32 V, ±320 mV shunt, 12-bit, continuous
    ok = i2cWrite(addr, 0x00, cfg, 2);
    log("INA219 ready at 0x%02X (shunt %.3f ohm)", addr, shunt);
  }
  void tick(uint32_t now) override {
    if (!due(now) || !alive(now)) return;
    uint8_t s[2], b[2];
    if (!i2cRead(addr, 0x01, s, 2) || !i2cRead(addr, 0x02, b, 2)) { log("no reading"); return; }
    float shuntV = (int16_t)((s[0] << 8) | s[1]) * 0.00001f;     // 10 µV per count
    float busV = (((b[0] << 8) | b[1]) >> 3) * 0.004f;            // 4 mV per count
    float ma = shuntV / shunt * 1000;
    pub("v", roundf(busV * 100) / 100, 2);
    pub("ma", roundf(ma * 10) / 10, 1);
    pub("mw", roundf(busV * ma), 0);
  }
};

/* ---------------- ADS1115 ---------------- */
class Ads1115Module : public I2cModule {
  uint8_t gain = 1, ch = 0;
  uint32_t readAt = 0;
  bool reading = false;
  float fullScale() const { static const float fs[] = {6.144f, 4.096f, 2.048f, 1.024f, 0.512f, 0.256f}; return fs[gain]; }
  void start(uint8_t c) {
    uint8_t cfg[2] = {(uint8_t)(0x80 | ((4 + c) << 4) | (gain << 1) | 0x01), 0x83};   // single shot, AINc vs GND, 128 SPS
    reading = i2cWrite(addr, 0x01, cfg, 2);
    readAt = millis() + 10;
  }
 public:
  bool configure(JsonObjectConst j) override {
    I2cModule::configure(j);
    gain = constrain((int)(j["opt"]["gain"] | 1), 0, 5);
    return true;
  }
  void begin() override {
    if (!find({0x48, 0x49, 0x4A, 0x4B})) return;
    ok = true;
    log("ADS1115 ready at 0x%02X (range ±%.3f V)", addr, fullScale());
  }
  void tick(uint32_t now) override {
    if (reading && (int32_t)(now - readAt) >= 0) {
      reading = false;
      uint8_t d[2];
      char key[3] = {'a', (char)('0' + ch), 0};
      if (i2cRead(addr, 0x00, d, 2)) pub(key, (int16_t)((d[0] << 8) | d[1]) * fullScale() / 32768.0f, 3);
      while (++ch < 4) { key[1] = '0' + ch; if (wants(key)) { start(ch); return; } }
      return;
    }
    if (reading || !due(now) || !alive(now)) return;
    for (ch = 0; ch < 4; ch++) { char key[3] = {'a', (char)('0' + ch), 0}; if (wants(key)) { start(ch); return; } }
  }
};

/* ---------------- Custom I2C device ---------------- */
struct Step { int16_t reg = -1; uint16_t ms = 0; char send[64] = ""; char expect[24] = ""; };
struct Poll {
  uint32_t everyMs = 5000, nextAt = 0;
  int8_t v = -1;
  int16_t reg = -1;
  uint8_t len = 2, id = 1, fn = 3;
  char send[64] = "";
  char find[32] = "";
  BinParse p;
};
struct Listen { char match[40] = ""; int8_t v = -1; };
static void readSteps(JsonArrayConst a, Step* out, uint8_t& n, uint8_t max) {
  n = 0;
  for (JsonObjectConst s : a) {
    if (n >= max) break;
    Step& st = out[n++];
    st.reg = s["reg"].isNull() ? -1 : (int)(s["reg"] | 0);
    st.ms = constrain((int)(s["ms"] | 0), 0, 10000);
    strlcpy(st.send, s["send"] | "", sizeof st.send);
    strlcpy(st.expect, s["expect"] | "", sizeof st.expect);
  }
}
static void readPolls(JsonArrayConst a, Poll* out, uint8_t& n, uint8_t max) {
  n = 0;
  for (JsonObjectConst s : a) {
    if (n >= max) break;
    Poll& p = out[n];
    p.v = s["v"] | -1;
    if (p.v < 0 || p.v >= JB_MAX_PINS) continue;
    p.everyMs = (uint32_t)(constrain(s["every"] | 5.0f, 0.2f, 86400.0f) * 1000);
    p.nextAt = millis() + 1500 + n * 150;   // spread them out
    p.reg = s["reg"].isNull() ? -1 : (int)(s["reg"] | 0);
    p.len = constrain((int)(s["len"] | 2), 1, 64);
    p.id = s["id"] | 1;
    p.fn = (s["fn"] | 3) == 4 ? 4 : 3;
    strlcpy(p.send, s["send"] | "", sizeof p.send);
    strlcpy(p.find, s["find"] | "", sizeof p.find);
    readBinParse(s, p.p);
    n++;
  }
}

class CustomI2cModule : public I2cModule {
  Step init[6]; uint8_t nInit = 0;
  Poll polls[8]; uint8_t nPoll = 0;
  void runPoll(Poll& p) {
    uint8_t d[32];
    uint8_t n = min<uint8_t>(p.len, sizeof d);
    float x;
    if (!i2cRead(addr, p.reg, d, n)) { log("no answer reading reg 0x%02X", p.reg); return; }
    if (binValue(d, n, p.p, x)) modReading(p.v, x, p.p.dec);
  }
  void write(int reg, const char* hex) {
    uint8_t d[32];
    int n = parseHex(hex, d, sizeof d);
    if (n < 0) { reply("not hex: %s", hex); return; }
    bool okw = i2cWrite(addr, reg, d, n);
    reply("%s reg 0x%02X <- %s", okw ? "wrote" : "NO ACK writing", reg, hex);
  }
 public:
  bool hexText() const override { return true; }
  bool configure(JsonObjectConst j) override {
    I2cModule::configure(j);
    if (!addr) { log("set the I2C address"); return false; }
    readSteps(j["init"], init, nInit, 6);
    readPolls(j["polls"], polls, nPoll, 8);
    return true;
  }
  void begin() override {
    if (!i2cProbe(addr)) { log("nothing answers at 0x%02X", addr); return; }
    for (int i = 0; i < nInit; i++) {
      uint8_t d[32];
      int n = parseHex(init[i].send, d, sizeof d);
      if (n >= 0) i2cWrite(addr, init[i].reg, d, n);
      if (init[i].ms) delay(init[i].ms);
    }
    ok = true;
    log("I2C device 0x%02X ready", addr);
  }
  void tick(uint32_t now) override {
    if (!alive(now)) return;
    for (int i = 0; i < nPoll; i++) {
      Poll& p = polls[i];
      if ((int32_t)(now - p.nextAt) < 0) continue;
      p.nextAt = now + p.everyMs;
      runPoll(p);
    }
  }
  void command(const ModCmd& c) override { if (!strcmp(c.cmd, "send")) write(c.reg, c.text); }
  /** Console: "scan", "r 0x10 2" (read 2 bytes of reg 0x10), "w 0x10 01 FF" (write). */
  void console(const char* line) override {
    while (*line == ' ') line++;
    if (!strncasecmp(line, "scan", 4)) {
      char out[160] = "found:";
      for (int a = 0x08; a < 0x78; a++) if (i2cProbe(a)) snprintf(out + strlen(out), sizeof out - strlen(out), " 0x%02X", a);
      reply("%s", strlen(out) > 6 ? out : "no devices answer");
      return;
    }
    char op = tolower(line[0]);
    if ((op == 'r' || op == 'w') && line[1] == ' ') {
      char* end;
      long reg = strtol(line + 2, &end, 0);
      if (op == 'w') { write(reg, end); return; }
      int n = constrain((int)strtol(end, nullptr, 0), 1, 32);
      uint8_t d[32];
      char hex[100];
      if (!i2cRead(addr, reg, d, n)) { reply("NO ACK reading reg 0x%02lX", reg); return; }
      toHex(d, n, hex, sizeof hex);
      reply("reg 0x%02lX = %s", reg, hex);
      return;
    }
    reply("type: scan · r 0x00 2 (read 2 bytes) · w 0x01 FF (write)");
  }
};

/* ================================================================== */
/*  Pin sensors                                                        */
/* ================================================================== */

/* ---------------- HC-SR04 ---------------- */
class HcSr04Module : public Module {
  int trig = -1, echo = -1;
 public:
  bool configure(JsonObjectConst j) override {
    trig = modPin(j, "trig"); echo = modPin(j, "echo");
    if (!pinOk(trig, true) || !pinOk(echo, false)) { log("TRIG / ECHO pins can't be used"); return false; }
    return true;
  }
  void begin() override { pinMode(trig, OUTPUT); digitalWrite(trig, LOW); pinMode(echo, INPUT); ok = true; }
  void tick(uint32_t now) override {
    if (!due(now)) return;
    digitalWrite(trig, HIGH); delayMicroseconds(10); digitalWrite(trig, LOW);
    unsigned long us = pulseIn(echo, HIGH, 26000);   // 26 ms ≈ 4.5 m
    if (us) pub("cm", roundf(us / 5.8f) / 10, 1);
  }
};

/* ---------------- HX711 load cell ---------------- */
class Hx711Module : public Module {
  int dt = -1, sck = -1;
  float scale = 420, offset = 0;
  portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
  bool raw(long& out) {
    uint32_t t0 = millis();
    while (digitalRead(dt) == HIGH) { if (millis() - t0 > 200) return false; vTaskDelay(1); }
    uint32_t v = 0;
    portENTER_CRITICAL(&mux);   // SCK high for more than 60 µs powers it down: no interrupts here
    for (int i = 0; i < 24; i++) { digitalWrite(sck, HIGH); delayMicroseconds(1); v = (v << 1) | digitalRead(dt); digitalWrite(sck, LOW); delayMicroseconds(1); }
    digitalWrite(sck, HIGH); delayMicroseconds(1); digitalWrite(sck, LOW);   // 25th pulse: channel A, gain 128
    portEXIT_CRITICAL(&mux);
    out = (v & 0x800000) ? (long)(v | 0xFF000000) : (long)v;
    return true;
  }
  bool average(float& out, int n = 5) {
    long sum = 0, r;
    for (int i = 0; i < n; i++) { if (!raw(r)) return false; sum += r; }
    out = (float)sum / n;
    return true;
  }
  void save() {
    Preferences p;
    if (!p.begin("jbu-hx", false)) return;
    p.putFloat((String(id) + "o").c_str(), offset);
    p.putFloat((String(id) + "s").c_str(), scale);
    p.end();
  }
 public:
  bool configure(JsonObjectConst j) override {
    dt = modPin(j, "dt"); sck = modPin(j, "sck");
    scale = j["opt"]["scale"] | 420.0f;
    offset = j["opt"]["offset"] | 0.0f;
    if (!pinOk(dt, false) || !pinOk(sck, true)) { log("DT / SCK pins can't be used"); return false; }
    Preferences p;   // tare / calibration done on the board win over the app's numbers
    if (p.begin("jbu-hx", true)) {
      offset = p.getFloat((String(id) + "o").c_str(), offset);
      scale = p.getFloat((String(id) + "s").c_str(), scale);
      p.end();
    }
    if (fabsf(scale) < 0.0001f) scale = 420;
    return true;
  }
  void begin() override {
    pinMode(dt, INPUT); pinMode(sck, OUTPUT); digitalWrite(sck, LOW);
    long r;
    ok = raw(r);
    log(ok ? "HX711 ready (counts per unit %.2f)" : "no HX711 answers: check DT/SCK and power", scale);
  }
  void tick(uint32_t now) override {
    if (!due(now)) return;
    float a;
    if (average(a, 3)) { ok = true; pub("w", roundf((a - offset) / scale * 10) / 10, 1); }
  }
  void command(const ModCmd& c) override {
    float a;
    if (!average(a, 10)) { reply("no reading from the HX711"); return; }
    if (!strcmp(c.cmd, "tare")) { offset = a; save(); reply("tared (zero offset %.0f)", offset); }
    else if (!strcmp(c.cmd, "cal") && fabsf(c.x) > 0.0001f && fabsf(a - offset) > 10) {
      scale = (a - offset) / c.x;
      save();
      reply("calibrated: %.2f counts per unit", scale);
    }
  }
};

/* ---------------- Flow meter (pulses) ---------------- */
class FlowModule : public Module {
  int sig = -1;
  float ppl = 450, total = 0, savedTotal = 0;
  volatile uint32_t pulses = 0;
  uint32_t lastAt = 0, saveAt = 0;
  static void isr(void* self) { ((FlowModule*)self)->pulses++; }
  String key() const { return String(id) + "t"; }
 public:
  bool configure(JsonObjectConst j) override {
    sig = modPin(j, "sig");
    ppl = max(1.0f, j["opt"]["ppl"] | 450.0f);
    if (!pinOk(sig, false)) { log("signal pin can't be used"); return false; }
    Preferences p;
    if (p.begin("jbu-flow", true)) { total = savedTotal = p.getFloat(key().c_str(), 0); p.end(); }
    return true;
  }
  void begin() override {
    pinMode(sig, INPUT_PULLUP);
    attachInterruptArg(digitalPinToInterrupt(sig), isr, this, FALLING);
    lastAt = millis();
    ok = true;
  }
  void tick(uint32_t now) override {
    if (!due(now)) return;
    noInterrupts();
    uint32_t n = pulses;
    pulses = 0;
    interrupts();
    float mins = (now - lastAt) / 60000.0f;
    lastAt = now;
    float litres = n / ppl;
    total += litres;
    pub("rate", mins > 0 ? roundf(litres / mins * 100) / 100 : 0, 2);
    pub("total", roundf(total * 10) / 10, 1);
    if ((int32_t)(now - saveAt) >= 0 && fabsf(total - savedTotal) >= 0.1f) {   // keep the total across restarts (every 10 min)
      saveAt = now + 600000UL;
      Preferences p;
      if (p.begin("jbu-flow", false)) { p.putFloat(key().c_str(), total); p.end(); savedTotal = total; }
    }
  }
  void command(const ModCmd& c) override {
    if (strcmp(c.cmd, "reset")) return;
    total = savedTotal = 0;
    Preferences p;
    if (p.begin("jbu-flow", false)) { p.putFloat(key().c_str(), 0); p.end(); }
    pub("total", 0, 1);
  }
};

/* ---------------- Keypad ---------------- */
class KeypadModule : public Module {
  int rows[4], cols[4];
  uint8_t nCols = 4;
  char last = 0, code[12] = "";
  uint32_t changedAt = 0, scanAt = 0, typedAt = 0;
  char candidate = 0;
  char scan() {
    static const char k4[4][5] = {"123A", "456B", "789C", "*0#D"}, k3[4][4] = {"123", "456", "789", "*0#"};
    for (int r = 0; r < 4; r++) {
      digitalWrite(rows[r], LOW);
      delayMicroseconds(5);
      for (int c = 0; c < nCols; c++) {
        if (digitalRead(cols[c]) == LOW) { digitalWrite(rows[r], HIGH); return nCols == 4 ? k4[r][c] : k3[r][c]; }
      }
      digitalWrite(rows[r], HIGH);
    }
    return 0;
  }
 public:
  bool configure(JsonObjectConst j) override {
    char k[3] = "r1";
    for (int i = 0; i < 4; i++) {
      k[0] = 'r'; k[1] = '1' + i; rows[i] = modPin(j, k);
      k[0] = 'c'; cols[i] = modPin(j, k);
      if (!pinOk(rows[i], true) || (i < 3 && !pinOk(cols[i], false))) { log("row / column pins can't be used"); return false; }
    }
    nCols = pinOk(cols[3], false) ? 4 : 3;
    return true;
  }
  void begin() override {
    for (int i = 0; i < 4; i++) { pinMode(rows[i], OUTPUT); digitalWrite(rows[i], HIGH); }
    for (int i = 0; i < nCols; i++) pinMode(cols[i], INPUT_PULLUP);
    ok = true;
    log("keypad 4x%d ready", nCols);
  }
  void tick(uint32_t now) override {
    if ((int32_t)(now - scanAt) < 0) return;
    scanAt = now + 10;
    char k = scan();
    if (k != candidate) { candidate = k; changedAt = now; return; }
    if (now - changedAt < 30 || k == last) return;   // 30 ms debounce
    last = k;
    if (!k) return;
    if (code[0] && now - typedAt > 10000) code[0] = 0;   // forget a half-typed code after 10 s
    typedAt = now;
    char ks[2] = {k, 0};
    pubText("key", ks);
    if (k == '#') {
      if (code[0]) { pub("code", atol(code), 0); say("code %s", code); }
      code[0] = 0;
    } else if (k == '*') code[0] = 0;
    else {
      size_t n = strlen(code);
      if (n < 8 && isdigit((unsigned char)k)) { code[n] = k; code[n + 1] = 0; }
      say("%c", k);
    }
  }
};

/* ---------------- Edge-timing receivers (IR, 433 MHz) ---------------- */
class EdgeModule : public Module {
 public:
  int pin = -1;
  static constexpr int N = 140;
  volatile uint16_t dur[N];
  volatile uint8_t count = 0;
  volatile uint32_t lastEdge = 0;
  volatile bool frame = false;
  uint16_t got[N];
  uint8_t gotN = 0;
  virtual void edge(uint32_t d) = 0;
  static void isr(void* self) {
    EdgeModule* m = (EdgeModule*)self;
    uint32_t t = micros(), d = t - m->lastEdge;
    m->lastEdge = t;
    m->edge(d);
  }
  bool configurePin(JsonObjectConst j, const char* key) {
    pin = modPin(j, key);
    if (!pinOk(pin, false)) { log("pin can't be used"); return false; }
    return true;
  }
  void beginPin() { pinMode(pin, INPUT); attachInterruptArg(digitalPinToInterrupt(pin), isr, this, CHANGE); ok = true; }
  /** Copies a finished frame out of the interrupt's buffer. */
  bool take() {
    if (!frame) return false;
    noInterrupts();
    gotN = count;
    for (int i = 0; i < gotN; i++) got[i] = dur[i];
    count = 0;
    frame = false;
    interrupts();
    return true;
  }
};

/* IR receiver: NEC. The receiver's output is LOW during a burst. */
class IrRxModule : public EdgeModule {
  uint32_t lastCode = 0, lastAt = 0;
  static bool near(uint16_t d, uint16_t want) { return d > want * 0.6f && d < want * 1.4f; }
 public:
  void edge(uint32_t d) override {
    if (frame) return;
    if (d > 8000) { count = 0; }                       // gap before the leader
    else if (count < N) dur[count++] = d;
    if (count >= 67) frame = true;                     // leader (2) + 32 bits (64) + stop
  }
  bool configure(JsonObjectConst j) override { return configurePin(j, "rx"); }
  void begin() override { beginPin(); log("IR receiver ready (NEC remotes)"); }
  void tick(uint32_t now) override {
    if (!frame && count > 0 && count < 67 && micros() - lastEdge > 15000) { noInterrupts(); count = 0; interrupts(); }
    if (!take() || gotN < 66 || !near(got[0], 9000) || !near(got[1], 4500)) return;
    uint32_t code = 0;
    for (int i = 0; i < 32; i++) {
      uint16_t space = got[3 + i * 2];
      if (near(space, 1690)) code |= 1UL << i;
      else if (!near(space, 560)) return;
    }
    if (code == lastCode && now - lastAt < 300) { lastAt = now; return; }   // held button
    lastCode = code;
    lastAt = now;
    char hex[12];
    snprintf(hex, sizeof hex, "%08lX", (unsigned long)code);
    pubText("code", hex);
    say("%s", hex);
  }
};

/* 433 MHz receiver: EV1527 / PT2262 (rc-switch protocol 1): sync = 1T high + 31T low, 0 = 1T/3T, 1 = 3T/1T. */
class Rf433RxModule : public EdgeModule {
  uint32_t lastCode = 0, lastAt = 0, candidate = 0;
 public:
  void edge(uint32_t d) override {
    if (frame) return;
    if (d > 4300 && count >= 24) frame = true;          // the next sync gap ends a code
    else if (d > 4300) count = 0;
    else if (count < N) dur[count++] = d;
  }
  bool configure(JsonObjectConst j) override { return configurePin(j, "rx"); }
  void begin() override { beginPin(); log("433 MHz receiver ready"); }
  void tick(uint32_t now) override {
    if (!take()) return;
    // Pulse length T from the bit timings: each bit is 4T long. The frame is (high, low) pairs, then the sync's high.
    int bits = gotN / 2;
    if (bits < 12 || bits > 32) return;
    uint32_t sum = 0;
    for (int i = 0; i < bits * 2; i++) sum += got[i];
    uint32_t t = sum / (bits * 4);
    uint32_t code = 0;
    for (int i = 0; i < bits * 2; i += 2) {
      uint16_t hi = got[i], lo = got[i + 1];
      code <<= 1;
      if (hi > t * 2 && lo < t * 2) code |= 1;
      else if (!(hi < t * 2 && lo > t * 2)) return;    // noise
    }
    if (code != candidate) { candidate = code; return; }   // need the same code twice (remotes repeat it)
    if (code == lastCode && now - lastAt < 1000) { lastAt = now; return; }
    lastCode = code;
    lastAt = now;
    pub("code", code, 0);
    say("%lu", (unsigned long)code);
  }
};

/* ================================================================== */
/*  Outputs                                                            */
/* ================================================================== */

/* ---------------- WS2812 / NeoPixel ---------------- */
class Ws2812Module : public Module {
  Adafruit_NeoPixel* strip = nullptr;
  uint32_t color = 0xFF8800, frameAt = 0;
  uint8_t level = 128;
  bool rainbow = false, on = false;
  uint16_t hue = 0;
  void fill() {
    if (!strip) return;
    strip->setBrightness(level);
    strip->fill(on ? strip->Color((color >> 16) & 255, (color >> 8) & 255, color & 255) : 0);
    strip->show();
  }
  bool parseColor(const char* s, uint32_t& out) {
    while (*s == ' ' || *s == '#') s++;
    if (strlen(s) < 6) return false;
    char* end;
    out = strtoul(s, &end, 16) & 0xFFFFFF;
    return end != s;
  }
 public:
  bool configure(JsonObjectConst j) override {
    int din = modPin(j, "din");
    int n = constrain((int)(j["opt"]["n"] | 8), 1, 300);
    if (!pinOk(din, true)) { log("DIN pin can't be used"); return false; }
    bool rgb = !strcmp(j["opt"]["order"] | "grb", "rgb");
    strip = new Adafruit_NeoPixel(n, din, (rgb ? NEO_RGB : NEO_GRB) + NEO_KHZ800);
    return true;
  }
  void begin() override { strip->begin(); strip->clear(); strip->show(); ok = true; log("%d LEDs ready", strip->numPixels()); }
  void tick(uint32_t now) override {
    if (!rainbow || (int32_t)(now - frameAt) < 0) return;
    frameAt = now + 20;
    hue += 256;
    strip->setBrightness(level);
    strip->rainbow(hue);
    strip->show();
  }
  void command(const ModCmd& c) override {
    if (!strcmp(c.cmd, "color")) { uint32_t x; if (parseColor(c.text, x)) { color = x; on = x != 0; rainbow = false; fill(); } }
    else if (!strcmp(c.cmd, "level")) { level = constrain((int)c.x, 0, 255); if (!rainbow) { on = level > 0 || on; fill(); } }
    else if (!strcmp(c.cmd, "rainbow")) { rainbow = true; on = true; }
    else if (!strcmp(c.cmd, "off")) { rainbow = false; on = false; fill(); }
  }
  void onInput(const char* key, const char* value) override {
    ModCmd c{};
    strlcpy(c.cmd, !strcmp(key, "color") ? "color" : "level", sizeof c.cmd);
    strlcpy(c.text, value, sizeof c.text);
    c.x = atof(value);
    command(c);
  }
};

/* ---------------- Buzzer ---------------- */
class BuzzerModule : public Module {
  int pin = -1;
  bool passive = true;
  // A pattern: `left` on/off steps of `stepMs`, alternating; alarm alternates two tones.
  uint32_t nextAt = 0;
  int left = 0;
  uint16_t stepMs = 150, freqA = 2000, freqB = 0;
  bool sounding = false, toggle = false;
  void sound(uint16_t hz) {
    if (passive) ledcWriteTone(pin, hz);
    else digitalWrite(pin, hz ? HIGH : LOW);
  }
  void start(int steps, uint16_t ms, uint16_t a, uint16_t b) { left = steps; stepMs = ms; freqA = a; freqB = b; toggle = false; nextAt = 0; }
 public:
  bool configure(JsonObjectConst j) override {
    pin = modPin(j, "sig");
    passive = strcmp(j["opt"]["kind"] | "passive", "active") != 0;
    if (!pinOk(pin, true)) { log("pin can't be used"); return false; }
    return true;
  }
  void begin() override {
    if (passive) ledcAttach(pin, 2000, 10);
    else { pinMode(pin, OUTPUT); digitalWrite(pin, LOW); }
    sound(0);
    ok = true;
  }
  void tick(uint32_t now) override {
    if (left <= 0 || (int32_t)(now - nextAt) < 0) return;
    nextAt = now + stepMs;
    left--;
    if (freqB) { sound(toggle ? freqB : freqA); toggle = !toggle; if (!left) sound(0); return; }   // alarm: two tones
    sounding = !sounding && left > 0;
    sound(sounding ? freqA : 0);
  }
  void command(const ModCmd& c) override {
    if (!strcmp(c.cmd, "beep")) { sounding = false; start(constrain((int)c.x, 1, 20) * 2, 150, 2000, 0); }
    else if (!strcmp(c.cmd, "alarm")) start(constrain((int)c.x, 1, 600) * 4, 250, 1000, 1600);
    else if (!strcmp(c.cmd, "tone")) { sounding = false; start(2, 500, constrain((int)c.x, 50, 10000), 0); }
    else if (!strcmp(c.cmd, "stop")) { left = 0; sound(0); }
  }
};

/* ---------------- Stepper (STEP / DIR driver: A4988, DRV8825, TMC2208, TB6600, DM556…) ---------------- */
class StepperModule : public Module {
  int stepPin = -1, dirPin = -1, enPin = -1;
  // Small modules take 1 µs pulses; optocoupled drivers (TB6600, DM556) need ≥ 2.5 µs pulses,
  // ≥ 5 µs between DIR and the next pulse, and time after ENA before the first pulse.
  uint8_t pulseUs = 3, dirUs = 2;
  uint32_t enLeadUs = 100;
  bool enabled = false;
  float maxSpeed = 800, accel = 2000;
  volatile int32_t pos = 0, target = 0;
  volatile float speed = 0;   // steps/s, always ≥ 0
  volatile int8_t dir = 0;
  volatile bool running = false;
  esp_timer_handle_t timer = nullptr;
  uint32_t idleAt = 0, reportAt = 0;
  int32_t reported = INT32_MIN;
  static void onTimer(void* self) { ((StepperModule*)self)->step(); }
  void step() {
    int32_t togo = target - pos;
    if (togo == 0 && speed < sqrtf(accel) * 1.5f) { running = false; speed = 0; dir = 0; return; }
    int8_t want = togo > 0 ? 1 : togo < 0 ? -1 : dir;
    float stopDist = speed * speed / (2 * accel);
    bool slowDown = (want != dir && dir != 0) || abs(togo) <= stopDist;
    float minSpeed = sqrtf(accel);   // first step after ~1/sqrt(a) s
    float dt = speed > 0 ? 1 / speed : 1 / minSpeed;
    speed = slowDown ? max(minSpeed, speed - accel * dt) : min(maxSpeed, max(minSpeed, speed + accel * dt));
    if (dir != want && (speed <= minSpeed || dir == 0)) { dir = want; digitalWrite(dirPin, dir > 0 ? HIGH : LOW); delayMicroseconds(dirUs); }
    if (dir != 0 && (togo != 0 || slowDown)) {
      digitalWrite(stepPin, HIGH);
      delayMicroseconds(pulseUs);
      digitalWrite(stepPin, LOW);
      pos += dir;
    }
    esp_timer_start_once(timer, (uint64_t)(1e6f / speed));
  }
  void go() {
    if (running || target == pos) return;
    uint32_t lead = 100;
    if (enPin >= 0 && !enabled) { digitalWrite(enPin, LOW); enabled = true; lead = enLeadUs; }   // let the driver wake up first
    running = true;
    speed = 0;
    esp_timer_start_once(timer, lead);
  }
 public:
  bool configure(JsonObjectConst j) override {
    stepPin = modPin(j, "step"); dirPin = modPin(j, "dir"); enPin = modPin(j, "en");
    maxSpeed = constrain(j["opt"]["speed"] | 800.0f, 10.0f, 20000.0f);
    accel = constrain(j["opt"]["accel"] | 2000.0f, 10.0f, 100000.0f);
    if (strcmp(j["opt"]["driver"] | "a4988", "a4988")) { pulseUs = 5; dirUs = 6; enLeadUs = 20000; }   // TB6600, DM556, others
    if (!pinOk(stepPin, true) || !pinOk(dirPin, true) || (enPin >= 0 && !pinOk(enPin, true))) { log("STEP / DIR / EN pins can't be used"); return false; }
    return true;
  }
  void begin() override {
    pinMode(stepPin, OUTPUT); pinMode(dirPin, OUTPUT);
    digitalWrite(stepPin, LOW);
    if (enPin >= 0) { pinMode(enPin, OUTPUT); digitalWrite(enPin, HIGH); }   // EN is active LOW: off while idle
    esp_timer_create_args_t a = {};
    a.callback = onTimer;
    a.arg = this;
    a.name = "jbu-step";
    ok = esp_timer_create(&a, &timer) == ESP_OK;
  }
  void tick(uint32_t now) override {
    if (running) idleAt = now + 1000;
    else if (enPin >= 0 && idleAt && (int32_t)(now - idleAt) >= 0) { digitalWrite(enPin, HIGH); enabled = false; idleAt = 0; }
    if ((int32_t)(now - reportAt) >= 0 && pos != reported) {   // position while moving: twice a second
      reportAt = now + 500;
      reported = pos;
      pub("pos", reported, 0);
    }
  }
  void command(const ModCmd& c) override {
    if (!strcmp(c.cmd, "move")) { target = target + (int32_t)c.x; go(); }
    else if (!strcmp(c.cmd, "goto")) { target = (int32_t)c.x; go(); }
    else if (!strcmp(c.cmd, "zero")) { if (!running) { pos = target = 0; } }
    else if (!strcmp(c.cmd, "stop")) {   // stop as fast as acceleration allows
      int32_t d = (int32_t)(speed * speed / (2 * accel));
      target = pos + dir * d;
    }
  }
  void onInput(const char*, const char* value) override { target = (int32_t)lroundf(atof(value)); go(); }
};

/* ---------------- IR transmitter (NEC) ---------------- */
class IrTxModule : public Module {
  int pin = -1;
  void mark(uint16_t us) { ledcWrite(pin, 85); delayMicroseconds(us); }   // 38 kHz, 1/3 duty
  void space(uint16_t us) { ledcWrite(pin, 0); delayMicroseconds(us); }
 public:
  bool configure(JsonObjectConst j) override {
    pin = modPin(j, "tx");
    if (!pinOk(pin, true)) { log("pin can't be used"); return false; }
    return true;
  }
  void begin() override { ok = ledcAttach(pin, 38000, 8); ledcWrite(pin, 0); }
  void command(const ModCmd& c) override {
    if (strcmp(c.cmd, "send")) return;
    char* end;
    uint32_t code = strtoul(c.text, &end, 16);
    if (end == c.text) { reply("not an IR code: %s", c.text); return; }
    mark(9000); space(4500);
    for (int i = 0; i < 32; i++) { mark(560); space((code >> i) & 1 ? 1690 : 560); }
    mark(560); space(0);
    log("IR code %08lX sent", (unsigned long)code);
  }
};

/* ---------------- 433 MHz transmitter ---------------- */
class Rf433TxModule : public Module {
  int pin = -1;
  uint8_t bits = 24;
  uint16_t t = 350;
  void pulse(uint16_t hi, uint16_t lo) { digitalWrite(pin, HIGH); delayMicroseconds(hi); digitalWrite(pin, LOW); delayMicroseconds(lo); }
 public:
  bool configure(JsonObjectConst j) override {
    pin = modPin(j, "tx");
    bits = constrain((int)(j["opt"]["bits"] | 24), 8, 32);
    t = constrain((int)(j["opt"]["pulse"] | 350), 100, 1000);
    if (!pinOk(pin, true)) { log("pin can't be used"); return false; }
    return true;
  }
  void begin() override { pinMode(pin, OUTPUT); digitalWrite(pin, LOW); ok = true; }
  void command(const ModCmd& c) override {
    if (strcmp(c.cmd, "send")) return;
    uint32_t code = (uint32_t)c.x;
    for (int r = 0; r < 10; r++) {   // remotes send it ~10 times
      for (int b = bits - 1; b >= 0; b--) (code >> b) & 1 ? pulse(t * 3, t) : pulse(t, t * 3);
      pulse(t, t * 31);
    }
    log("RF code %lu sent", (unsigned long)code);
  }
};
