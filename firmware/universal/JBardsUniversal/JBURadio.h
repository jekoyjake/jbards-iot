/* JBards IoT universal firmware: SPI devices and board-to-board radios. */
#pragma once
#include "JBUSerial.h"
#include <SD.h>
#include <WiFi.h>
#include <esp_now.h>

/** Base for SPI devices: CS pin and clock. */
class SpiModule : public Module {
 public:
  int cs = -1;
  uint32_t hz = 4000000;
  uint8_t mode = 0;
  bool configureCs(JsonObjectConst j) {
    cs = modPin(j, "cs");
    if (!pinOk(cs, true)) { log("CS pin can't be used"); return false; }
    return true;
  }
  void beginCs() { pinMode(cs, OUTPUT); digitalWrite(cs, HIGH); }
  uint8_t reg(uint8_t addrByte, uint8_t v = 0) {
    uint8_t tx[2] = {addrByte, v}, rx[2];
    spiXfer(cs, hz, mode, tx, rx, 2);
    return rx[1];
  }
};

/* ---------------- RC522 RFID ---------------- */
class Rc522Module : public SpiModule {
  int rst = -1;
  char cards[200] = "";
  uint32_t scanAt = 0, lastAt = 0, checkAt = 0;
  char lastUid[24] = "";
  void w(uint8_t r, uint8_t v) { reg((r << 1) & 0x7E, v); }
  uint8_t rd(uint8_t r) { return reg(((r << 1) & 0x7E) | 0x80); }
  void setBits(uint8_t r, uint8_t m) { w(r, rd(r) | m); }
  void clearBits(uint8_t r, uint8_t m) { w(r, rd(r) & ~m); }
  /** Sends `n` bytes to the card, returns the reply length (-1 = error / no card). */
  int transceive(const uint8_t* d, int n, uint8_t* back, int cap, uint8_t bits = 0) {
    w(0x01, 0x00);           // idle
    w(0x04, 0x7F);           // clear interrupts
    w(0x0A, 0x80);           // flush FIFO
    for (int i = 0; i < n; i++) w(0x09, d[i]);
    w(0x0D, bits);
    w(0x01, 0x0C);           // transceive
    setBits(0x0D, 0x80);     // start sending
    uint32_t t0 = millis();
    uint8_t irq;
    do {
      irq = rd(0x04);
      if (irq & 0x30) break;                 // received / idle
      if (irq & 0x01 || millis() - t0 > 30) return -1;   // timer: no card
    } while (true);
    clearBits(0x0D, 0x80);
    if (rd(0x06) & 0x13) return -1;          // buffer overflow, parity, protocol error
    int len = rd(0x0A);
    for (int i = 0; i < len && i < cap; i++) back[i] = rd(0x09);
    return min(len, cap);
  }
  bool crc(const uint8_t* d, int n, uint8_t* out) {
    w(0x01, 0x00);
    w(0x05, 0x04);
    w(0x0A, 0x80);
    for (int i = 0; i < n; i++) w(0x09, d[i]);
    w(0x01, 0x03);
    uint32_t t0 = millis();
    while (!(rd(0x05) & 0x04)) if (millis() - t0 > 10) return false;
    out[0] = rd(0x22);
    out[1] = rd(0x21);
    return true;
  }
  /** One cascade level: anticollision then select. Returns false on error. */
  bool level(uint8_t sel, uint8_t* uid4, bool& more) {
    uint8_t q[9] = {sel, 0x20}, r[10];
    w(0x0E, 0x80);   // CollReg: keep bits after a collision cleared
    if (transceive(q, 2, r, 5) != 5) return false;
    if ((r[0] ^ r[1] ^ r[2] ^ r[3]) != r[4]) return false;
    q[1] = 0x70;
    memcpy(q + 2, r, 5);
    if (!crc(q, 7, q + 7)) return false;
    if (transceive(q, 9, r, 3) < 1) return false;   // SAK
    more = r[0] & 0x04;
    memcpy(uid4, q + 2, 4);
    return true;
  }
  bool readUid(char* out, size_t cap) {
    uint8_t q = 0x26, atqa[2];
    if (transceive(&q, 1, atqa, 2, 7) != 2) return false;   // REQA (7 bits): a card is here
    uint8_t uid[10], a[4];
    int n = 0;
    bool more = false;
    if (!level(0x93, a, more)) return false;
    if (more) { memcpy(uid, a + 1, 3); n = 3; if (!level(0x95, a, more)) return false; memcpy(uid + n, a, 4); n += 4; }
    else { memcpy(uid, a, 4); n = 4; }
    uint8_t halt[4] = {0x50, 0x00};
    crc(halt, 2, halt + 2);
    uint8_t dummy[2];
    transceive(halt, 4, dummy, 2);   // no reply expected: the card sleeps until it leaves the field
    size_t j = 0;
    for (int i = 0; i < n && j + 3 < cap; i++) j += snprintf(out + j, cap - j, "%02X", uid[i]);
    return true;
  }
  void init() {
    w(0x01, 0x0F);           // soft reset
    delay(50);
    w(0x2A, 0x80); w(0x2B, 0xA9); w(0x2C, 0x03); w(0x2D, 0xE8);   // 25 ms timeout timer
    w(0x15, 0x40);           // 100% ASK
    w(0x11, 0x3D);           // CRC preset 0x6363
    w(0x26, 0x70);           // max receiver gain
    setBits(0x14, 0x03);     // antenna on
  }
 public:
  bool configure(JsonObjectConst j) override {
    rst = modPin(j, "rst");
    strlcpy(cards, j["opt"]["cards"] | "", sizeof cards);
    return configureCs(j);
  }
  void begin() override {
    beginCs();
    if (rst >= 0) { pinMode(rst, OUTPUT); digitalWrite(rst, LOW); delay(5); digitalWrite(rst, HIGH); delay(50); }
    uint8_t v = rd(0x37);
    if (v == 0x00 || v == 0xFF) { log("no RC522 answers (version 0x%02X): check SPI wiring, CS GPIO %d, 3.3 V", v, cs); return; }
    init();
    ok = true;
    log("RC522 ready (version 0x%02X)", v);
  }
  void tick(uint32_t now) override {
    if (!ok || (int32_t)(now - scanAt) < 0) return;
    scanAt = now + 100;
    if ((int32_t)(now - checkAt) >= 0) {   // re-init if it reset (brown-out from a relay, loose wire)
      checkAt = now + 10000;
      if (!(rd(0x14) & 0x03)) init();
    }
    char uid[24];
    if (!readUid(uid, sizeof uid)) return;
    if (!strcmp(uid, lastUid) && now - lastAt < 2000) { lastAt = now; return; }
    strlcpy(lastUid, uid, sizeof lastUid);
    lastAt = now;
    int index = 0, k = 1;   // position in the "known cards" list, 0 = unknown
    for (const char* p = cards; *p; k++) {
      while (*p == ' ' || *p == ',') p++;
      const char* e = p;
      while (*e && *e != ',') e++;
      const char* t = e;
      while (t > p && t[-1] == ' ') t--;
      if ((size_t)(t - p) == strlen(uid) && !strncasecmp(p, uid, t - p)) { index = k; break; }
      p = e;
    }
    pubText("uid", uid);
    pub("card", index, 0);
    say("%s", uid);
  }
};

/* ---------------- MAX6675 thermocouple ---------------- */
class Max6675Module : public SpiModule {
 public:
  bool configure(JsonObjectConst j) override { hz = 1000000; return configureCs(j); }
  void begin() override { beginCs(); ok = true; }
  void tick(uint32_t now) override {
    if (!due(now)) return;
    uint8_t rx[2];
    spiXfer(cs, hz, 0, nullptr, rx, 2);
    uint16_t v = (rx[0] << 8) | rx[1];
    if (v == 0 || v == 0xFFFF) { log("no MAX6675 answers: check SO / SCK / CS"); return; }
    if (v & 0x04) { log("no thermocouple connected"); return; }
    pub("temp", (v >> 3) * 0.25f, 2);
  }
};

/* ---------------- microSD logger ---------------- */
class SdModule : public SpiModule {
  char file[32] = "/log.csv";
  void stamp(char* out, size_t cap) {
    time_t t = time(nullptr);
    if (t > 1700000000) { struct tm g; gmtime_r(&t, &g); strftime(out, cap, "%Y-%m-%d %H:%M:%S", &g); }
    else snprintf(out, cap, "+%lus", (unsigned long)(millis() / 1000));   // clock unknown: seconds since start
  }
  void row() {
    File f = SD.open(file, FILE_APPEND);
    if (!f) { log("can't write %s (card full or removed?)", file); ok = false; return; }
    if (f.size() == 0) {
      f.print("time (UTC)");
      for (int i = 0; i < nShare; i++) f.printf(",V%d", share[i]);
      f.print("\n");
    }
    char ts[24];
    stamp(ts, sizeof ts);
    f.print(ts);
    for (int i = 0; i < nShare; i++) {
      float x;
      if (engineValue(share[i], x)) f.printf(",%g", x);
      else f.print(",");
    }
    f.print("\n");
    f.close();
  }
 public:
  bool configure(JsonObjectConst j) override {
    strlcpy(file, j["opt"]["file"] | "/log.csv", sizeof file);
    if (file[0] != '/') { memmove(file + 1, file, sizeof file - 1); file[0] = '/'; file[sizeof file - 1] = 0; }
    return configureCs(j);
  }
  void begin() override {
    ok = SD.begin(cs, SPI, 4000000, "/sd", 2);
    if (!ok) { log("no SD card found (FAT32, CS GPIO %d)", cs); return; }
    log("SD card ready: %llu MB, logging %d datastream(s) to %s", SD.cardSize() / (1024 * 1024), nShare, file);
  }
  void tick(uint32_t now) override {
    if (!due(now)) return;
    if (!ok) { begin(); if (!ok) return; }   // card put back in
    if (nShare) row();
  }
  void command(const ModCmd& c) override {
    if (!ok) return;
    if (!strcmp(c.cmd, "log")) row();
    else if (!strcmp(c.cmd, "note")) {
      File f = SD.open(file, FILE_APPEND);
      if (!f) return;
      char ts[24];
      stamp(ts, sizeof ts);
      f.printf("%s,\"%s\"\n", ts, c.text);
      f.close();
    }
  }
};

/* ---------------- Custom SPI device ---------------- */
class CustomSpiModule : public SpiModule {
  Step init[6]; uint8_t nInit = 0;
  Poll polls[8]; uint8_t nPoll = 0;
  /** Sends the hex bytes (padded with 00 up to `len`), returns what came back. */
  int exchange(const char* hex, uint8_t len, uint8_t* rx) {
    uint8_t tx[64] = {0};
    int n = parseHex(hex, tx, sizeof tx);
    if (n < 0) return -1;
    n = max<int>(n, min<int>(len, sizeof tx));
    spiXfer(cs, hz, mode, tx, rx, n);
    return n;
  }
 public:
  bool hexText() const override { return true; }
  bool configure(JsonObjectConst j) override {
    mode = constrain((int)(j["mode"] | 0), 0, 3);
    hz = constrain((int)(j["khz"] | 1000), 10, 40000) * 1000UL;
    readSteps(j["init"], init, nInit, 6);
    readPolls(j["polls"], polls, nPoll, 8);
    return configureCs(j);
  }
  void begin() override {
    beginCs();
    uint8_t rx[64];
    for (int i = 0; i < nInit; i++) { exchange(init[i].send, 0, rx); if (init[i].ms) delay(init[i].ms); }
    ok = true;
    log("SPI device on CS GPIO %d (mode %d, %lu kHz)", cs, mode, (unsigned long)(hz / 1000));
  }
  void tick(uint32_t now) override {
    for (int i = 0; i < nPoll; i++) {
      Poll& p = polls[i];
      if ((int32_t)(now - p.nextAt) < 0) continue;
      p.nextAt = now + p.everyMs;
      uint8_t rx[64];
      float x;
      int n = exchange(p.send, p.len, rx);
      if (n > 0 && binValue(rx, n, p.p, x)) modReading(p.v, x, p.p.dec);
    }
  }
  void command(const ModCmd& c) override { if (!strcmp(c.cmd, "send")) console(c.text); }
  void console(const char* line) override {
    uint8_t rx[64];
    int n = exchange(line, 0, rx);
    if (n < 0) { reply("not hex: %s", line); return; }
    char hex[200];
    toHex(rx, n, hex, sizeof hex);
    reply("sent %s, got %s", line, hex);
  }
};

/* ================================================================== */
/*  Board-to-board links (ESP-NOW, LoRa, nRF24)                        */
/* ================================================================== */
/*
 * Packet: 'J', group (2 bytes, hash of the group name), kind, data
 *   kind 'V': datastream number, value (float, 4 bytes), decimals → the receiver maps it with "recv"
 *   kind 'M': a text message → "When a module says…" on the receiving boards
 */
class LinkModule : public Module {
 public:
  uint16_t group = 0;
  char groupName[24] = "home";
  virtual size_t maxPacket() const { return 200; }
  bool sharesValues() const override { return true; }
  virtual bool sendPacket(const uint8_t* d, size_t n) = 0;
  bool configureLink(JsonObjectConst j) {
    strlcpy(groupName, j["group"] | "home", sizeof groupName);
    uint32_t h = 2166136261u;   // FNV-1a
    for (const char* p = groupName; *p; p++) h = (h ^ (uint8_t)tolower(*p)) * 16777619u;
    group = (h >> 16) ^ (h & 0xFFFF);
    return true;
  }
  void received(const uint8_t* d, size_t n) {
    if (n < 4 || d[0] != 'J' || ((d[1] << 8) | d[2]) != group) return;
    if (d[3] == 'V' && n >= 10) {
      float x;
      memcpy(&x, d + 5, 4);
      for (int i = 0; i < nRecv; i++) if (recv[i].from == d[4]) modReading(recv[i].to, x, d[9]);
    } else if (d[3] == 'M') {
      char text[200];
      size_t len = min(n - 4, sizeof text - 1);
      memcpy(text, d + 4, len);
      text[len] = 0;
      say("%s", text);
    }
  }
  void onShare(uint8_t v, float x) override {
    uint8_t p[10] = {'J', (uint8_t)(group >> 8), (uint8_t)group, 'V', v};
    memcpy(p + 5, &x, 4);
    p[9] = 2;
    if (ok) sendPacket(p, 10);
  }
  void command(const ModCmd& c) override {
    if (strcmp(c.cmd, "send") || !ok) return;
    uint8_t p[204] = {'J', (uint8_t)(group >> 8), (uint8_t)group, 'M'};
    size_t n = min(strlen(c.text), maxPacket() - 4);
    memcpy(p + 4, c.text, n);
    bool sent = sendPacket(p, n + 4);
    reply("%s \"%.*s\"", sent ? "sent" : "couldn't send", (int)n, c.text);
  }
};

/* ---------------- ESP-NOW ---------------- */
class EspNowModule : public LinkModule {
  struct Pkt { uint8_t n; uint8_t d[250]; };
  QueueHandle_t rxq = nullptr;
  uint32_t tryAt = 0;
  static EspNowModule* self;
  static void onRecv(const esp_now_recv_info_t*, const uint8_t* d, int n) {
    if (!self || n <= 0 || n > 250) return;
    Pkt p;
    p.n = n;
    memcpy(p.d, d, n);
    xQueueSend(self->rxq, &p, 0);
  }
  void start() {
    if (!(WiFi.getMode() & WIFI_MODE_STA)) return;   // the WiFi is started by the connection code
    if (esp_now_init() != ESP_OK) { log("couldn't start ESP-NOW"); return; }
    esp_now_peer_info_t peer = {};
    memset(peer.peer_addr, 0xFF, 6);   // broadcast to every board in range
    peer.channel = 0;
    peer.ifidx = WIFI_IF_STA;
    peer.encrypt = false;
    esp_now_add_peer(&peer);
    esp_now_register_recv_cb(onRecv);
    ok = true;
    log("ESP-NOW ready, group \"%s\" (boards must use the same WiFi channel: same router)", groupName);
  }
 public:
  bool sendPacket(const uint8_t* d, size_t n) override {
    static const uint8_t all[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};
    return esp_now_send(all, d, n) == ESP_OK;
  }
  bool configure(JsonObjectConst j) override {
    rxq = xQueueCreate(8, sizeof(Pkt));
    self = this;
    return configureLink(j);
  }
  void tick(uint32_t now) override {
    if (!ok) { if ((int32_t)(now - tryAt) >= 0) { tryAt = now + 2000; start(); } return; }
    Pkt p;
    while (xQueueReceive(rxq, &p, 0) == pdTRUE) received(p.d, p.n);
  }
};
EspNowModule* EspNowModule::self = nullptr;

/* ---------------- LoRa (SX1276 / SX1278 / RA-02) ---------------- */
class LoraModule : public LinkModule {
  int rst = -1, dio0 = -1;
  long mhz = 433;
  uint8_t sf = 9;
  void w(uint8_t r, uint8_t v) { reg(r | 0x80, v); }
  uint8_t rd(uint8_t r) { return reg(r & 0x7F); }
  uint8_t reg(uint8_t a, uint8_t v = 0) {
    uint8_t tx[2] = {a, v}, rx[2];
    spiXfer(cs, 4000000, 0, tx, rx, 2);
    return rx[1];
  }
  int cs = -1;
 public:
  size_t maxPacket() const override { return 200; }
  bool configure(JsonObjectConst j) override {
    cs = modPin(j, "cs"); rst = modPin(j, "rst"); dio0 = modPin(j, "dio0");
    mhz = j["opt"]["mhz"] | 433;
    sf = constrain((int)(j["opt"]["sf"] | 9), 7, 12);
    if (!pinOk(cs, true) || (rst >= 0 && !pinOk(rst, true))) { log("NSS / RST pins can't be used"); return false; }
    return configureLink(j);
  }
  void begin() override {
    pinMode(cs, OUTPUT); digitalWrite(cs, HIGH);
    if (rst >= 0) { pinMode(rst, OUTPUT); digitalWrite(rst, LOW); delay(10); digitalWrite(rst, HIGH); delay(10); }
    if (dio0 >= 0) pinMode(dio0, INPUT);
    uint8_t ver = rd(0x42);
    if (ver != 0x12) { log("no SX127x answers (version 0x%02X): check SPI wiring and NSS GPIO %d", ver, cs); return; }
    w(0x01, 0x80);                                   // sleep, LoRa mode
    uint64_t frf = ((uint64_t)mhz * 1000000ULL << 19) / 32000000ULL;
    w(0x06, frf >> 16); w(0x07, frf >> 8); w(0x08, frf);
    w(0x0E, 0); w(0x0F, 0);                          // FIFO bases
    w(0x0C, rd(0x0C) | 0x03);                        // LNA boost
    w(0x26, 0x04 | (sf >= 11 ? 0x08 : 0));           // AGC; low data rate optimise for SF11/12
    w(0x09, 0x8F);                                   // PA_BOOST, 17 dBm
    w(0x1D, 0x72);                                   // 125 kHz, 4/5, explicit header
    w(0x1E, (sf << 4) | 0x04);                       // SF, CRC on
    w(0x31, 0xC3); w(0x37, 0x0A);                    // detection for SF7–12
    w(0x39, 0x12);                                   // private sync word
    w(0x20, 0); w(0x21, 8);                          // preamble 8
    w(0x01, 0x85);                                   // receive continuously
    ok = true;
    log("LoRa ready: %ld MHz, SF%d, group \"%s\"", mhz, sf, groupName);
  }
  bool sendPacket(const uint8_t* d, size_t n) override {
    w(0x01, 0x81);                                   // standby
    w(0x0D, 0);
    for (size_t i = 0; i < n; i++) w(0x00, d[i]);
    w(0x22, n);
    w(0x01, 0x83);                                   // transmit
    uint32_t t0 = millis();
    bool done = false;
    while (millis() - t0 < 4000) { if (rd(0x12) & 0x08) { done = true; break; } vTaskDelay(pdMS_TO_TICKS(5)); }
    w(0x12, 0xFF);
    w(0x01, 0x85);
    return done;
  }
  void tick(uint32_t) override {
    if (!ok) return;
    uint8_t irq = rd(0x12);
    if (!(irq & 0x40)) return;                       // RxDone
    w(0x12, 0xFF);
    if (irq & 0x20) return;                          // CRC error
    uint8_t n = rd(0x13), d[255];
    w(0x0D, rd(0x10));
    for (int i = 0; i < n; i++) d[i] = rd(0x00);
    received(d, n);
  }
};

/* ---------------- nRF24L01 ---------------- */
class Nrf24Module : public LinkModule {
  int cs = -1, ce = -1;
  uint8_t ch = 76;
  uint8_t cmd(uint8_t c, const uint8_t* tx = nullptr, uint8_t* rx = nullptr, size_t n = 0) {
    uint8_t buf[33] = {c}, in[33];
    if (tx) memcpy(buf + 1, tx, n);
    spiXfer(cs, 4000000, 0, buf, in, n + 1);
    if (rx) memcpy(rx, in + 1, n);
    return in[0];   // STATUS
  }
  void w(uint8_t r, uint8_t v) { cmd(0x20 | r, &v, nullptr, 1); }
  uint8_t rd(uint8_t r) { uint8_t v; cmd(r, nullptr, &v, 1); return v; }
 public:
  size_t maxPacket() const override { return 32; }
  bool configure(JsonObjectConst j) override {
    cs = modPin(j, "cs"); ce = modPin(j, "ce");
    ch = constrain((int)(j["opt"]["ch"] | 76), 0, 125);
    if (!pinOk(cs, true) || !pinOk(ce, true)) { log("CSN / CE pins can't be used"); return false; }
    return configureLink(j);
  }
  void begin() override {
    pinMode(cs, OUTPUT); digitalWrite(cs, HIGH);
    pinMode(ce, OUTPUT); digitalWrite(ce, LOW);
    delay(5);
    w(0x05, ch);
    if (rd(0x05) != ch) { log("no nRF24 answers: check SPI wiring, CSN GPIO %d, 3.3 V and the 10 uF capacitor", cs); return; }
    const uint8_t addr[5] = {'J', 'B', 'I', 'O', 'T'};
    w(0x00, 0x0C);             // CRC 2 bytes, powered down
    w(0x01, 0x00);             // no auto-ack: broadcast to every board
    w(0x02, 0x01);             // pipe 0
    w(0x03, 0x03);             // 5-byte address
    w(0x04, 0x00);             // no retries
    w(0x06, 0x26);             // 250 kbps (longest range), 0 dBm
    w(0x11, 32);               // fixed 32-byte payloads
    w(0x1C, 0x00); w(0x1D, 0x00);
    cmd(0x20 | 0x0A, addr, nullptr, 5);
    cmd(0x20 | 0x10, addr, nullptr, 5);
    cmd(0xE1); cmd(0xE2);      // flush
    w(0x07, 0x70);
    w(0x00, 0x0F);             // power up, receive
    delay(5);
    digitalWrite(ce, HIGH);
    ok = true;
    log("nRF24 ready: channel %d, group \"%s\" (messages up to 28 letters)", ch, groupName);
  }
  bool sendPacket(const uint8_t* d, size_t n) override {
    uint8_t p[32] = {0};
    memcpy(p, d, min<size_t>(n, 32));
    digitalWrite(ce, LOW);
    w(0x00, 0x0E);             // transmit mode
    cmd(0xA0, p, nullptr, 32);
    digitalWrite(ce, HIGH); delayMicroseconds(20); digitalWrite(ce, LOW);
    uint32_t t0 = millis();
    bool done = false;
    while (millis() - t0 < 20) { if (cmd(0xFF) & 0x20) { done = true; break; } delayMicroseconds(200); }
    w(0x07, 0x30);
    cmd(0xE1);
    w(0x00, 0x0F);
    digitalWrite(ce, HIGH);
    return done;
  }
  void tick(uint32_t) override {
    if (!ok) return;
    while (!(rd(0x17) & 0x01)) {   // RX FIFO not empty
      uint8_t p[32];
      cmd(0x61, nullptr, p, 32);
      w(0x07, 0x40);
      size_t n = 32;
      if (p[3] == 'M') { n = 4; while (n < 32 && p[n]) n++; }
      received(p, n);
    }
  }
};
