/* JBards IoT universal firmware: serial (UART) modules. Each runs in a task of its own. */
#pragma once
#include "JBUSensors.h"
#include <sys/time.h>

/** Modbus RTU request → reply (data bytes only). Returns the data length, or -1. */
static int modbusRead(UartModule& m, uint8_t id, uint8_t fn, uint16_t reg, uint16_t count, uint8_t* data, size_t cap) {
  uint8_t q[8] = {id, fn, (uint8_t)(reg >> 8), (uint8_t)reg, (uint8_t)(count >> 8), (uint8_t)count};
  uint16_t crc = crc16Modbus(q, 6);
  q[6] = crc & 0xFF; q[7] = crc >> 8;
  m.flushIn();
  m.port->write(q, 8);
  m.port->flush();
  uint8_t r[5 + 2 * 64];
  size_t want = 5 + 2 * count;
  if (want > sizeof r) return -1;
  size_t got = m.readBytes(r, 3, 500);
  if (got < 3 || r[0] != id) return -1;
  if (r[1] & 0x80) { m.readBytes(r + 3, 2, 50); return -2; }   // exception reply
  got += m.readBytes(r + 3, want - 3, 300);
  if (got != want || r[2] != 2 * count) return -1;
  uint16_t c = crc16Modbus(r, want - 2);
  if (r[want - 2] != (c & 0xFF) || r[want - 1] != (c >> 8)) return -1;
  size_t n = min((size_t)r[2], cap);
  memcpy(data, r + 3, n);
  return n;
}

/* ---------------- MH-Z19 CO2 ---------------- */
class MhZ19Module : public UartModule {
  void cmd(uint8_t c) {
    uint8_t q[9] = {0xFF, 0x01, c, 0, 0, 0, 0, 0, 0};
    uint8_t sum = 0;
    for (int i = 1; i < 8; i++) sum += q[i];
    q[8] = 0xFF - sum + 1;
    flushIn();
    port->write(q, 9);
  }
 public:
  bool configure(JsonObjectConst j) override { return configureUart(j); }
  void begin() override { beginUart(); ok = true; log("MH-Z19 on RX GPIO %d / TX GPIO %d (warms up for 3 minutes)", rx, tx); }
  void tick(uint32_t now) override {
    if (!due(now)) return;
    cmd(0x86);
    uint8_t r[9];
    if (readBytes(r, 9, 300) != 9 || r[0] != 0xFF || r[1] != 0x86) { log("no reading"); return; }
    uint8_t sum = 0;
    for (int i = 1; i < 8; i++) sum += r[i];
    if ((uint8_t)(0xFF - sum + 1) != r[8]) return;
    pub("co2", (r[2] << 8) | r[3], 0);
  }
  void command(const ModCmd& c) override { if (!strcmp(c.cmd, "zero")) { cmd(0x87); reply("calibrated to 400 ppm"); } }
};

/* ---------------- PZEM-004T v3 ---------------- */
class PzemModule : public UartModule {
 public:
  bool configure(JsonObjectConst j) override { return configureUart(j); }
  void begin() override { beginUart(); ok = true; log("PZEM-004T on RX GPIO %d / TX GPIO %d", rx, tx); }
  void tick(uint32_t now) override {
    if (!due(now)) return;
    uint8_t d[20];
    if (modbusRead(*this, 0xF8, 0x04, 0, 10, d, sizeof d) != 20) { log("no reading (is it on mains power?)"); return; }
    auto r = [&](int i) { return (uint32_t)((d[i * 2] << 8) | d[i * 2 + 1]); };
    pub("v", r(0) * 0.1f, 1);
    pub("a", (r(1) | (r(2) << 16)) * 0.001f, 3);
    pub("w", (r(3) | (r(4) << 16)) * 0.1f, 1);
    pub("kwh", (r(5) | (r(6) << 16)) * 0.001f, 3);
    pub("hz", r(7) * 0.1f, 1);
    pub("pf", r(8) * 0.01f, 2);
  }
  void command(const ModCmd& c) override {
    if (strcmp(c.cmd, "reset")) return;
    uint8_t q[4] = {0xF8, 0x42};
    uint16_t crc = crc16Modbus(q, 2);
    q[2] = crc & 0xFF; q[3] = crc >> 8;
    flushIn();
    port->write(q, 4);
    uint8_t r[4];
    reply(readBytes(r, 4, 500) == 4 && r[1] == 0x42 ? "energy reset to 0" : "the meter didn't confirm the reset");
  }
};

/* ---------------- DFPlayer Mini ---------------- */
class DfPlayerModule : public UartModule {
  uint8_t in[10], n = 0;
  void send(uint8_t cmd, uint16_t p) {
    uint8_t q[10] = {0x7E, 0xFF, 0x06, cmd, 0x00, (uint8_t)(p >> 8), (uint8_t)p, 0, 0, 0xEF};
    uint16_t sum = 0;
    for (int i = 1; i < 7; i++) sum += q[i];
    sum = -sum;
    q[7] = sum >> 8; q[8] = sum & 0xFF;
    port->write(q, 10);
  }
 public:
  bool configure(JsonObjectConst j) override { return configureUart(j, false, true); }
  void begin() override {
    beginUart();
    vTaskDelay(pdMS_TO_TICKS(1500));   // it reads the card first
    send(0x06, 20);
    ok = true;
    log("MP3 player ready on TX GPIO %d", tx);
  }
  void tick(uint32_t) override {
    if (rx < 0) return;
    while (port->available()) {
      uint8_t b = port->read();
      if (n == 0 && b != 0x7E) continue;
      in[n++] = b;
      if (n < 10) continue;
      n = 0;
      if (in[9] != 0xEF) continue;
      uint16_t p = (in[5] << 8) | in[6];
      if (in[3] == 0x3D) say("finished %u", p);
      else if (in[3] == 0x40) say("error %u", p);
      else if (in[3] == 0x3A) say("card inserted");
      else if (in[3] == 0x3B) say("card removed");
    }
  }
  void command(const ModCmd& c) override {
    if (!strcmp(c.cmd, "play")) send(0x03, constrain((int)c.x, 1, 3000));
    else if (!strcmp(c.cmd, "vol")) send(0x06, constrain((int)c.x, 0, 30));
    else if (!strcmp(c.cmd, "next")) send(0x01, 0);
    else if (!strcmp(c.cmd, "stop")) send(0x16, 0);
  }
};

/* ---------------- GPS (NMEA) ---------------- */
class GpsModule : public UartModule {
  double lat = 0, lon = 0;
  float speed = 0, alt = 0;
  int sats = 0;
  bool fix = false, clockSet = false;
  uint32_t lastFixLog = 0;
  static double coord(const char* v, const char* hemi) {   // ddmm.mmmm → degrees
    if (!*v) return 0;
    double x = atof(v);
    int deg = (int)(x / 100);
    double d = deg + (x - deg * 100) / 60.0;
    return (*hemi == 'S' || *hemi == 'W') ? -d : d;
  }
  static bool checksum(const char* s) {
    const char* star = strchr(s, '*');
    if (!star || s[0] != '$') return false;
    uint8_t c = 0;
    for (const char* p = s + 1; p < star; p++) c ^= *p;
    return strtol(star + 1, nullptr, 16) == c;
  }
  void sentence(char* s) {
    if (!checksum(s)) return;
    char* f[20];
    int n = 0;
    for (char* p = s; n < 20; ) { f[n++] = p; p = strchr(p, ','); if (!p) break; *p++ = 0; }
    if (char* star = strchr(f[n - 1], '*')) *star = 0;
    const char* type = f[0] + 3;   // $GPRMC / $GNRMC → "RMC"
    if (!strcmp(type, "RMC") && n >= 10) {
      fix = f[2][0] == 'A';
      if (fix) { lat = coord(f[3], f[4]); lon = coord(f[5], f[6]); speed = atof(f[7]) * 1.852f; }
      if (fix && !clockSet && time(nullptr) < 1700000000 && strlen(f[1]) >= 6 && strlen(f[9]) == 6) {   // no internet: GPS time is UTC
        struct tm t = {};
        t.tm_hour = (f[1][0] - '0') * 10 + f[1][1] - '0'; t.tm_min = (f[1][2] - '0') * 10 + f[1][3] - '0'; t.tm_sec = (f[1][4] - '0') * 10 + f[1][5] - '0';
        t.tm_mday = (f[9][0] - '0') * 10 + f[9][1] - '0'; t.tm_mon = (f[9][2] - '0') * 10 + f[9][3] - '0' - 1; t.tm_year = 100 + (f[9][4] - '0') * 10 + f[9][5] - '0';
        struct timeval tv = {mktime(&t), 0};
        settimeofday(&tv, nullptr);
        clockSet = true;
        log("clock set from GPS");
      }
    } else if (!strcmp(type, "GGA") && n >= 10) {
      sats = atoi(f[7]);
      alt = atof(f[9]);
    }
  }
 public:
  bool configure(JsonObjectConst j) override { return configureUart(j, true, false); }
  void begin() override { beginUart(); ok = true; log("GPS on RX GPIO %d (first fix can take a few minutes outdoors)", rx); }
  void tick(uint32_t now) override {
    char line[100];
    while (readLine(line, sizeof line, 0)) sentence(line);
    if (!due(now)) return;
    pub("sats", sats, 0);
    if (!fix) {
      if (now - lastFixLog > 60000) { lastFixLog = now; log("no fix yet, %d satellites (needs open sky)", sats); }
      return;
    }
    char loc[40];
    snprintf(loc, sizeof loc, "%.6f,%.6f", lat, lon);
    pubText("loc", loc);
    pub("speed", roundf(speed * 10) / 10, 1);
    pub("alt", roundf(alt), 0);
    pub("lat", lat, 6);
    pub("lon", lon, 6);
  }
};

/* ---------------- Server SMS queue: results waiting for the next sync ---------------- */
struct SmsDone { uint32_t id; bool ok; char err[32]; };
SmsDone smsDone[8];
uint8_t smsDoneN = 0;
portMUX_TYPE smsMux = portMUX_INITIALIZER_UNLOCKED;
void smsReport(uint32_t id, bool ok, const char* err) {
  portENTER_CRITICAL(&smsMux);
  if (smsDoneN < 8) { smsDone[smsDoneN].id = id; smsDone[smsDoneN].ok = ok; strlcpy(smsDone[smsDoneN].err, err ? err : "", sizeof smsDone[0].err); smsDoneN++; }
  portEXIT_CRITICAL(&smsMux);
}

/* ---------------- SIM800L / SIM900 ---------------- */
class GsmModule : public UartModule {
  bool ready = false;
  uint32_t sent[10] = {0};   // send times, for the 10-an-hour limit
  bool onlyContacts = true;  // ignore SMS / calls from numbers that aren't contacts
  char lastSender[24] = "";  // for "reply to the sender"
  /** "@Owner" → the device's number for Owner, "<sender>" → who texted / called last, else the number itself. */
  bool resolve(const char* to, char* out, size_t cap) {
    if (to[0] == '@') {
      if (contactNumber(to + 1, out, cap)) return true;
      log("contact \"%s\" has no number on this device: set it in Devices -> this device -> Settings", to + 1);
      return false;
    }
    if (!strcmp(to, "<sender>")) {
      if (lastSender[0]) { strlcpy(out, lastSender, cap); return true; }
      log("no sender to reply to yet");
      return false;
    }
    strlcpy(out, to, cap);
    return out[0] != 0;
  }
  /** SMS / call from `from`: true if the rules may hear it. */
  bool trusted(const char* from) {
    if (!onlyContacts || isContact(from)) return true;
    log("ignored %s: not one of this device's contacts%s", from, contactCount() ? "" : " (none set yet)");
    return false;
  }
  uint32_t checkAt = 0;
  char smsFrom[24] = "";
  bool smsNext = false;
  /** Sends an AT command and collects reply lines until `expect` (or ERROR). */
  bool at(const char* cmd, const char* expect = "OK", uint32_t ms = 2000, char* out = nullptr, size_t cap = 0) {
    flushIn();
    port->print(cmd);
    port->print("\r");
    uint32_t t0 = millis();
    char line[200];
    if (out && cap) out[0] = 0;
    while (millis() - t0 < ms) {
      if (!readLine(line, sizeof line, 50)) continue;
      if (!strcmp(line, cmd)) continue;   // echo
      if (strstr(line, expect)) return true;
      if (strstr(line, "ERROR")) return false;
      if (unsolicited(line)) continue;
      if (out && cap && !out[0]) strlcpy(out, line, cap);
    }
    return false;
  }
  /** Things the module says by itself. true = handled. */
  bool unsolicited(const char* line) {
    if (smsNext) {
      smsNext = false;
      if (trusted(smsFrom)) { strlcpy(lastSender, smsFrom, sizeof lastSender); say("SMS from %s: %s", smsFrom, line); }
      return true;
    }
    if (!strncmp(line, "+CMT:", 5)) {   // +CMT: "+639171234567","","24/05/01,10:00:00+32"
      const char* q = strchr(line, '"');
      const char* e = q ? strchr(q + 1, '"') : nullptr;
      size_t n = (q && e) ? min((size_t)(e - q - 1), sizeof smsFrom - 1) : 0;
      memcpy(smsFrom, q ? q + 1 : "", n);
      smsFrom[n] = 0;
      smsNext = true;
      return true;
    }
    if (!strncmp(line, "+CLIP:", 6)) {
      const char* q = strchr(line, '"');
      char num[24] = "";
      if (q) { const char* e = strchr(q + 1, '"'); size_t n = e ? min((size_t)(e - q - 1), sizeof num - 1) : 0; memcpy(num, q + 1, n); num[n] = 0; }
      static char lastCaller[24] = "";
      static uint32_t lastRing = 0;
      if (!strcmp(num, lastCaller) && millis() - lastRing < 8000) { lastRing = millis(); return true; }   // one event per call, not per ring
      strlcpy(lastCaller, num, sizeof lastCaller);
      lastRing = millis();
      if (trusted(num)) { strlcpy(lastSender, num, sizeof lastSender); say("call from %s", num); }
      return true;
    }
    if (!strcmp(line, "RING")) return true;
    if (!strncmp(line, "+CMTI:", 6)) { say("SMS stored on the SIM"); return true; }
    if (!strcmp(line, "NO CARRIER") || !strncmp(line, "Call Ready", 10) || !strncmp(line, "SMS Ready", 9)) return true;
    return false;
  }
  bool allowed() {
    uint32_t now = millis();
    int recent = 0, slot = 0;
    for (int i = 0; i < 10; i++) {
      if (sent[i] && now - sent[i] < 3600000UL) recent++;
      else slot = i;
    }
    if (recent >= 10) { log("10 SMS/calls in the last hour already: skipped (protects your load)"); return false; }
    sent[slot] = now ? now : 1;
    return true;
  }
  bool setup() {
    for (int i = 0; i < 5 && !at("AT", "OK", 1000); i++) vTaskDelay(pdMS_TO_TICKS(500));
    if (!at("AT", "OK", 1000)) { log("no answer: check TX/RX (crossed), power (2 A) and baud %lu", (unsigned long)baud); return false; }
    at("ATE0");
    at("AT+CMGF=1");                  // text mode
    at("AT+CNMI=2,2,0,0,0");          // new SMS straight to us
    at("AT+CLIP=1");                  // caller number on RING
    at("AT+CSCS=\"GSM\"");
    char r[64];
    if (at("AT+CSQ", "OK", 2000, r, sizeof r)) log("signal %s (10+ is fine, 99 = none)", r);
    if (at("AT+CREG?", "OK", 2000, r, sizeof r)) log("network %s (,1 or ,5 = registered)", r);
    return true;
  }
 public:
  bool configure(JsonObjectConst j) override {
    onlyContacts = j["opt"]["only"] | true;
    return configureUart(j);
  }
  void begin() override {
    beginUart();
    log("GSM module on RX GPIO %d / TX GPIO %d, starting", rx, tx);
    vTaskDelay(pdMS_TO_TICKS(3000));   // it boots and looks for the network
    ready = setup();
    ok = true;
  }
  void tick(uint32_t now) override {
    char line[200];
    while (readLine(line, sizeof line, 0)) if (!unsolicited(line)) reply("%s", line);
    if (!ready && (int32_t)(now - checkAt) >= 0) { checkAt = now + 30000; ready = setup(); }
  }
  /** Can it send texts for the server's queue right now? */
  bool canSend() const { return ok && ready; }
  void command(const ModCmd& c) override {
    if (!ready) { log("not ready, \"%s\" skipped", c.cmd); if (c.qid) smsReport(c.qid, false, "GSM module not ready"); return; }
    char to[24];
    if (c.qid) strlcpy(to, c.to, sizeof to);   // queued texts come with the number itself
    else if ((!strcmp(c.cmd, "sms") || !strcmp(c.cmd, "call")) && !resolve(c.to, to, sizeof to)) return;
    if (!strcmp(c.cmd, "sms")) {
      if (!allowed()) { if (c.qid) smsReport(c.qid, false, "board limit: 10 an hour"); return; }
      char cmd[48];
      snprintf(cmd, sizeof cmd, "AT+CMGS=\"%s\"", to);
      flushIn();
      port->print(cmd);
      port->print("\r");
      uint32_t t0 = millis();
      bool prompt = false;
      while (millis() - t0 < 5000 && !prompt) { while (port->available()) if (port->read() == '>') prompt = true; vTaskDelay(pdMS_TO_TICKS(10)); }
      if (!prompt) { port->write(27); log("SMS to %s failed: no prompt", to); if (c.qid) smsReport(c.qid, false, "no prompt from the module"); return; }
      port->print(c.text);
      port->write(26);   // Ctrl+Z sends it
      char r[64];
      bool okSms = false;
      t0 = millis();
      while (millis() - t0 < 60000) {   // the network can take a while
        if (!readLine(r, sizeof r, 100)) continue;
        if (!strncmp(r, "+CMGS", 5) || !strcmp(r, "OK")) { okSms = true; if (!strcmp(r, "OK")) break; }
        else if (strstr(r, "ERROR")) break;
        else unsolicited(r);
      }
      log("SMS to %s %s", to, okSms ? "sent" : "FAILED (load / signal?)");
      reply("SMS to %s %s", to, okSms ? "sent" : "failed");
      if (c.qid) smsReport(c.qid, okSms, okSms ? "" : "not sent (load or signal?)");
    } else if (!strcmp(c.cmd, "call")) {
      if (!allowed()) return;
      char cmd[40];
      snprintf(cmd, sizeof cmd, "ATD%s;", to);
      at(cmd, "OK", 5000);
      log("ringing %s for %d s", to, (int)c.x);
      vTaskDelay(pdMS_TO_TICKS(constrain((int)c.x, 5, 120) * 1000));
      at("ATH");
    }
  }
  /** Console: any AT command; the replies come back. */
  void console(const char* line) override {
    char r[200];
    flushIn();
    port->print(line);
    port->print("\r");
    uint32_t t0 = millis();
    while (millis() - t0 < 3000) {
      if (!readLine(r, sizeof r, 50)) continue;
      if (!strcmp(r, line)) continue;
      if (!unsolicited(r)) reply("%s", r);
      if (!strcmp(r, "OK") || strstr(r, "ERROR")) break;
    }
  }
};
GsmModule* gsmMod = nullptr;   // the first GSM module (sends the server's SMS queue)

/* ================================================================== */
/*  Custom serial module                                               */
/* ================================================================== */

class CustomUartModule : public UartModule {
  enum Proto : uint8_t { At, Line, Raw, Modbus } proto = Line;
  char eol[3] = "\r\n";
  Step init[6]; uint8_t nInit = 0;
  Poll polls[8]; uint8_t nPoll = 0;
  Listen listens[8]; uint8_t nListen = 0;
  uint8_t rawBuf[64];
  uint8_t rawN = 0;
  uint32_t rawAt = 0;

  void sendText(const char* s) { port->print(s); port->print(eol); }
  /** Raw / Modbus: hex → bytes (Modbus: CRC added). */
  int sendHex(const char* s) {
    uint8_t d[66];
    int n = parseHex(s, d, 64);
    if (n <= 0) return n;
    if (proto == Modbus) { uint16_t c = crc16Modbus(d, n); d[n++] = c & 0xFF; d[n++] = c >> 8; }
    port->write(d, n);
    port->flush();
    return n;
  }
  /** A line the module sent by itself: number readings, then a Logic event. */
  void heard(const char* line) {
    for (int i = 0; i < nListen; i++) {
      float x;
      if (listens[i].v >= 0 && strstr(listens[i].match, "{n}") && findNumber(line, listens[i].match, x)) modReading(listens[i].v, x, 2);
    }
    say("%s", line);
  }
  /** Text: send, then wait for a line with the number in it (or `expect`). */
  bool ask(const char* send, const char* expect, uint32_t ms, char* got, size_t cap) {
    flushIn();
    sendText(send);
    uint32_t t0 = millis();
    while (millis() - t0 < ms) {
      if (!readLine(got, cap, 20)) continue;
      if (!strcmp(got, send)) continue;   // echo
      if (!*expect || containsNoCase(got, expect)) return true;
      if (proto == At && strstr(got, "ERROR")) return false;
      if (proto == At && !strcmp(got, "OK")) continue;
      heard(got);
    }
    return false;
  }
  void runPoll(Poll& p) {
    float x;
    if (proto == Modbus) {
      uint8_t d[8];
      uint8_t regs = typeBytes(p.p.type) / 2;
      int n = modbusRead(*this, p.id, p.fn, p.reg < 0 ? 0 : p.reg, max<uint8_t>(1, regs), d, sizeof d);
      if (n < 0) { log("device %d: no answer for register %d%s", p.id, p.reg, n == -2 ? " (exception: wrong register?)" : ""); return; }
      BinParse bp = p.p;
      bp.at = 0;
      if (bp.type < 2) bp.at = 1;   // 1-byte types: the low byte of the register
      if (binValue(d, n, bp, x, true)) modReading(p.v, x, p.p.dec);
      return;
    }
    if (proto == Raw) {
      uint8_t d[64];
      flushIn();
      if (sendHex(p.send) < 0) { log("poll command isn't hex: %s", p.send); return; }
      size_t n = readBytes(d, min<uint8_t>(p.len, sizeof d), 500);
      if (n < p.len) { log("expected %d bytes, got %d", p.len, (int)n); return; }
      if (binValue(d, n, p.p, x)) modReading(p.v, x, p.p.dec);
      return;
    }
    char line[200];
    const char* findOk = p.find[0] ? p.find : "";
    char key[32];   // wait for a line with the text before {n}
    strlcpy(key, findOk, sizeof key);
    if (char* b = strstr(key, "{n}")) *b = 0;
    uint32_t t0 = millis();
    if (!ask(p.send, key, 1500, line, sizeof line)) { log("no answer to \"%s\"", p.send); return; }
    do {
      if (findNumber(line, findOk, x)) { modReading(p.v, x * p.p.scale + p.p.add, p.p.dec); return; }
    } while (millis() - t0 < 1500 && readLine(line, sizeof line, 100));
    log("answer to \"%s\" has no number: %s", p.send, line);
  }

 public:
  bool hexText() const override { return proto == Raw || proto == Modbus; }
  bool configure(JsonObjectConst j) override {
    const char* p = j["proto"] | "line";
    proto = !strcmp(p, "at") ? At : !strcmp(p, "raw") ? Raw : !strcmp(p, "modbus") ? Modbus : Line;
    strlcpy(eol, j["eol"] | (proto == At ? "\r" : "\r\n"), sizeof eol);
    frame = serialFrame(j["frame"] | "8N1");
    de = j["de"] | -1;
    if (de >= 0 && !pinOk(de, true)) { log("RS485 DE pin can't be used"); de = -1; }
    readSteps(j["init"], init, nInit, 6);
    readPolls(j["polls"], polls, nPoll, 8);
    for (JsonObjectConst l : j["listens"].as<JsonArrayConst>()) {
      if (nListen >= 8) break;
      strlcpy(listens[nListen].match, l["match"] | "", sizeof listens[0].match);
      listens[nListen].v = l["v"] | -1;
      nListen++;
    }
    return configureUart(j);
  }
  void begin() override {
    beginUart();
    static const char* names[] = {"AT", "text", "raw hex", "Modbus RTU"};
    log("custom serial (%s) on RX GPIO %d / TX GPIO %d, %lu baud%s", names[proto], rx, tx, (unsigned long)baud, de >= 0 ? ", RS485" : "");
    vTaskDelay(pdMS_TO_TICKS(500));
    for (int i = 0; i < nInit; i++) {
      Step& s = init[i];
      if (proto == Raw || proto == Modbus) { flushIn(); sendHex(s.send); vTaskDelay(pdMS_TO_TICKS(max<int>(s.ms, 50))); continue; }
      char got[120];
      bool okStep = ask(s.send, s.expect, max<int>(s.ms, 200), got, sizeof got);
      if (s.expect[0]) log("start \"%s\": %s", s.send, okStep ? "OK" : "no expected reply");
    }
    ok = true;
  }
  void tick(uint32_t now) override {
    if (proto == Raw || proto == Modbus) {   // bytes it sends by itself: one message per burst
      while (port->available() && rawN < sizeof rawBuf) { rawBuf[rawN++] = port->read(); rawAt = now; }
      if (rawN && (now - rawAt > 30 || rawN == sizeof rawBuf)) {
        char hex[200];
        toHex(rawBuf, rawN, hex, sizeof hex);
        rawN = 0;
        heard(hex);
      }
    } else {
      char line[200];
      while (readLine(line, sizeof line, 0)) heard(line);
    }
    for (int i = 0; i < nPoll; i++) {
      Poll& p = polls[i];
      if ((int32_t)(now - p.nextAt) < 0) continue;
      p.nextAt = now + p.everyMs;
      runPoll(p);
    }
  }
  void command(const ModCmd& c) override {
    if (strcmp(c.cmd, "send")) return;
    console(c.text);
  }
  /** Console / "Send a command": text (+ line ending) or hex; whatever comes back goes to the console. */
  void console(const char* line) override {
    if (proto == Raw || proto == Modbus) {
      flushIn();
      if (sendHex(line) < 0) { reply("not hex: %s", line); return; }
      uint8_t d[64];
      size_t n = readBytes(d, sizeof d, 300);
      char hex[200];
      toHex(d, n, hex, sizeof hex);
      reply("%s", n ? hex : "(no reply)");
      return;
    }
    flushIn();
    sendText(line);
    uint32_t t0 = millis();
    char r[200];
    bool any = false;
    while (millis() - t0 < (proto == At ? 3000u : 800u)) {
      if (!readLine(r, sizeof r, 20)) continue;
      if (!strcmp(r, line)) continue;
      reply("%s", r);
      any = true;
      if (proto == At && (!strcmp(r, "OK") || strstr(r, "ERROR"))) break;
    }
    if (!any) reply("(no reply)");
  }
};
