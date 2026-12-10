/* JBards IoT universal firmware: display modules (LCD, OLED, TM1637, MAX7219). */
#pragma once
#include "JBUCore.h"
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <Adafruit_SH110X.h>

/** UTF-8 "°" → one byte `deg`; other non-ASCII → '?'. */
static void asciiText(const char* in, char* out, size_t cap, char deg) {
  size_t j = 0;
  for (const unsigned char* p = (const unsigned char*)in; *p && j + 1 < cap; p++) {
    if (p[0] == 0xC2 && p[1] == 0xB0) { out[j++] = deg; p++; }
    else if (*p >= 32 && *p < 127) out[j++] = *p;
    else if (*p >= 0x80) { out[j++] = '?'; while ((p[1] & 0xC0) == 0x80) p++; }
  }
  out[j] = 0;
}
/** Text of a followed datastream value: "24.5", "1". */
static void valueText(const char* raw, char* out, size_t cap) {
  char* end;
  float x = strtof(raw, &end);
  if (end == raw) { strlcpy(out, raw, cap); return; }
  if (fabsf(x - roundf(x)) < 0.005f) snprintf(out, cap, "%ld", lroundf(x));
  else snprintf(out, cap, "%.1f", x);
}

/* ---------------- LCD 16x2 / 20x4 with a PCF8574 backpack ---------------- */
class LcdModule : public Module {
  uint8_t addr = 0, cols = 16, rows = 2;
  bool light = true;
  char shown[4][21] = {{0}};
  static constexpr uint8_t EN = 0x04, RS = 0x01;

  uint8_t bl() const { return light ? 0x08 : 0; }
  void expander(uint8_t b) { Wire.beginTransmission(addr); Wire.write(b | bl()); Wire.endTransmission(); }
  void nibble(uint8_t hi) { expander(hi | EN); delayMicroseconds(1); expander(hi); delayMicroseconds(50); }
  void send(uint8_t v, uint8_t mode) {
    uint8_t hi = (v & 0xF0) | mode | bl(), lo = ((v << 4) & 0xF0) | mode | bl();
    Wire.beginTransmission(addr);
    Wire.write(hi | EN); Wire.write(hi); Wire.write(lo | EN); Wire.write(lo);
    Wire.endTransmission();
  }
  void cmd(uint8_t c) { send(c, 0); delayMicroseconds(50); }
  void clear() { cmd(0x01); delay(2); for (auto& l : shown) l[0] = 0; }
  void line(uint8_t row, const char* text) {
    if (row >= rows) return;
    char buf[21], t[48];
    asciiText(text, t, sizeof t, (char)0xDF);   // ° is 0xDF in the LCD's font
    size_t n = strlen(t);
    for (uint8_t i = 0; i < cols; i++) buf[i] = i < n ? t[i] : ' ';
    buf[cols] = 0;
    if (!strcmp(buf, shown[row])) return;
    strcpy(shown[row], buf);
    static const uint8_t offset[4] = {0x00, 0x40, 0x14, 0x54};
    cmd(0x80 | offset[row]);
    for (uint8_t i = 0; i < cols; i++) send(buf[i], RS);
  }

 public:
  bool configure(JsonObjectConst j) override {
    addr = j["addr"] | 0;
    const char* size = j["opt"]["size"] | "16x2";
    if (!strcmp(size, "20x4")) { cols = 20; rows = 4; }
    return true;
  }
  void begin() override {
    if (!addr) addr = i2cProbe(0x27) ? 0x27 : i2cProbe(0x3F) ? 0x3F : 0;
    if (!addr || !i2cProbe(addr)) { log("no LCD answers on the I2C bus. Check wiring and 5V power"); return; }
    delay(50);
    expander(0);
    delay(5);
    nibble(0x30); delayMicroseconds(4500);   // wake up in 8-bit mode three times, then 4-bit (HD44780 datasheet)
    nibble(0x30); delayMicroseconds(4500);
    nibble(0x30); delayMicroseconds(150);
    nibble(0x20);
    cmd(rows > 1 ? 0x28 : 0x20);
    cmd(0x0C);
    cmd(0x06);
    clear();
    ok = true;
    log("LCD %dx%d ready at 0x%02X", cols, rows, addr);
  }
  void command(const ModCmd& c) override {
    if (!ok) return;
    if (!strcmp(c.cmd, "show")) line(c.line, c.text);
    else if (!strcmp(c.cmd, "clear")) clear();
    else if (!strcmp(c.cmd, "light")) { light = c.x >= 0.5f; expander(0); }
  }
};

/* ---------------- OLED SSD1306 / SH1106 (text lines) ---------------- */
class OledModule : public Module {
  uint8_t addr = 0x3C, h = 64;
  bool sh = false, big = false, flip = false;
  Adafruit_GFX* gfx = nullptr;
  Adafruit_SSD1306* ssd = nullptr;
  Adafruit_SH1106G* sh1106 = nullptr;
  void show() { if (ssd) ssd->display(); else if (sh1106) sh1106->display(); }
  uint16_t white() const { return ssd ? SSD1306_WHITE : SH110X_WHITE; }

 public:
  bool configure(JsonObjectConst j) override {
    addr = j["addr"] | 0x3C;
    sh = !strcmp(j["opt"]["chip"] | "ssd1306", "sh1106");
    h = (j["opt"]["h"] | 64) == 32 ? 32 : 64;
    big = j["opt"]["big"] | false;
    flip = j["opt"]["flip"] | false;
    return true;
  }
  void begin() override {
    if (!i2cProbe(addr)) { log("no OLED answers at 0x%02X. Check wiring, or try address 0x3D", addr); return; }
    if (sh) {
      sh1106 = new Adafruit_SH1106G(128, h, &Wire, -1, busI2cHz, busI2cHz);
      ok = sh1106->begin(addr, false);
      gfx = sh1106;
    } else {
      ssd = new Adafruit_SSD1306(128, h, &Wire, -1, busI2cHz, busI2cHz);
      ok = ssd->begin(SSD1306_SWITCHCAPVCC, addr, false, false);
      gfx = ssd;
    }
    if (!ok) { log("OLED didn't start (out of memory?)"); return; }
    gfx->setRotation(flip ? 2 : 0);
    gfx->cp437(true);
    gfx->setTextWrap(false);
    gfx->setTextColor(white());
    gfx->fillScreen(0);
    show();
    log("OLED 128x%d (%s) ready at 0x%02X", h, sh ? "SH1106" : "SSD1306", addr);
  }
  void command(const ModCmd& c) override {
    if (!ok) return;
    if (!strcmp(c.cmd, "clear")) { gfx->fillScreen(0); show(); return; }
    if (strcmp(c.cmd, "show")) return;
    uint8_t size = big ? 2 : 1, lineH = 8 * size;
    if ((c.line + 1) * lineH > h) return;
    char t[48];
    asciiText(c.text, t, sizeof t, (char)0xF8);   // ° in the CP437 font
    gfx->fillRect(0, c.line * lineH, 128, lineH, 0);
    gfx->setTextSize(size);
    gfx->setCursor(0, c.line * lineH);
    gfx->print(t);
    show();
  }
};

/* ---------------- 7-segment font, shared by TM1637 and MAX7219 (bit 0 = A … bit 6 = G) ---------------- */
static uint8_t seg7(char c) {
  static const uint8_t digits[10] = {0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F};
  if (c >= '0' && c <= '9') return digits[c - '0'];
  switch (toupper((unsigned char)c)) {
    case 'A': return 0x77; case 'B': return 0x7C; case 'C': return 0x39; case 'D': return 0x5E; case 'E': return 0x79;
    case 'F': return 0x71; case 'G': return 0x3D; case 'H': return 0x76; case 'I': return 0x30; case 'J': return 0x1E;
    case 'L': return 0x38; case 'N': return 0x54; case 'O': return 0x5C; case 'P': return 0x73; case 'R': return 0x50;
    case 'S': return 0x6D; case 'T': return 0x78; case 'U': return 0x3E; case 'Y': return 0x6E; case '-': return 0x40;
    case '_': return 0x08; case '=': return 0x48; case '\'': return 0x20; case '"': return 0x22;
    default: return 0;
  }
}
/** Text → up to `n` digit patterns, right-aligned; '.' and ':' light the dot / colon of the digit before. */
static int seg7Text(const char* text, uint8_t* out, int n) {
  uint8_t tmp[16];
  int k = 0;
  for (const char* p = text; *p && k < 16; p++) {
    if ((*p == '.' || *p == ':' || *p == ',') && k > 0) { tmp[k - 1] |= 0x80; continue; }
    tmp[k++] = seg7(*p);
  }
  for (int i = 0; i < n; i++) out[i] = 0;
  int start = k > n ? k - n : 0, pad = n - (k - start);
  for (int i = start; i < k; i++) out[pad + i - start] = tmp[i];
  return k;
}

/* ---------------- TM1637 4-digit display ---------------- */
class Tm1637Module : public Module {
  int clk = -1, dio = -1;
  uint8_t bright = 4;
  uint8_t segs[4] = {0};
  // Open-drain style: release = input (the module pulls up), low = output LOW.
  void rel(int p) { pinMode(p, INPUT); }
  void low(int p) { pinMode(p, OUTPUT); digitalWrite(p, LOW); }
  void d() { delayMicroseconds(5); }
  void start() { rel(clk); rel(dio); d(); low(dio); d(); }
  void stop() { low(clk); d(); low(dio); d(); rel(clk); d(); rel(dio); d(); }
  bool write(uint8_t b) {
    for (int i = 0; i < 8; i++) {
      low(clk); d();
      if (b & 1) rel(dio); else low(dio);
      d(); rel(clk); d();
      b >>= 1;
    }
    low(clk); rel(dio); d(); rel(clk); d();
    bool ack = digitalRead(dio) == LOW;
    low(clk); d();
    return ack;
  }
  void push() {
    start(); write(0x40); stop();                                 // auto-increment
    start(); write(0xC0); for (uint8_t s : segs) write(s); stop();
    start(); write(0x88 | (bright & 7)); stop();                  // display on
  }

 public:
  bool configure(JsonObjectConst j) override {
    clk = modPin(j, "clk"); dio = modPin(j, "dio");
    if (!pinOk(clk, true) || !pinOk(dio, true) || clk == dio) { log("CLK GPIO %d / DIO GPIO %d can't be used", clk, dio); return false; }
    return true;
  }
  void begin() override {
    rel(clk); rel(dio);
    seg7Text("----", segs, 4);
    push();
    ok = true;
    log("TM1637 display on CLK GPIO %d, DIO GPIO %d", clk, dio);
  }
  void show(const char* t) { seg7Text(t, segs, 4); push(); }
  void command(const ModCmd& c) override {
    if (!strcmp(c.cmd, "show")) show(c.text);
    else if (!strcmp(c.cmd, "clear")) { memset(segs, 0, 4); push(); }
    else if (!strcmp(c.cmd, "bright")) { bright = constrain((int)c.x, 0, 7); push(); }
  }
  void onInput(const char*, const char* value) override { char t[16]; valueText(value, t, sizeof t); show(t); }
};

/* ---------------- MAX7219: 8x8 matrix panels (scrolling text) or 8-digit 7-segment ---------------- */
class Max7219Module : public Module {
  int din = -1, clk = -1, cs = -1;
  uint8_t n = 4, bright = 4;
  bool digits = false, mirror = false, flip = false;
  GFXcanvas1* canvas = nullptr;    // the text, drawn once; scrolled through
  int16_t textW = 0, scrollX = 0;
  uint32_t nextStep = 0;

  void shift(uint8_t b) { for (int i = 7; i >= 0; i--) { digitalWrite(din, (b >> i) & 1); digitalWrite(clk, HIGH); digitalWrite(clk, LOW); } }
  /** The same register write to every chip in the chain. */
  void all(uint8_t reg, uint8_t v) {
    digitalWrite(cs, LOW);
    for (int i = 0; i < n; i++) { shift(reg); shift(v); }
    digitalWrite(cs, HIGH);
  }
  void init() {
    all(0x0F, 0);                     // display test off
    all(0x0B, 7);                     // scan all 8 digits / rows
    all(0x09, 0);                     // no BCD decode: we draw the segments
    all(0x0A, bright & 15);
    all(0x0C, 1);                     // wake up
    for (int r = 1; r <= 8; r++) all(r, 0);
  }
  /** Matrix: draws columns [x0, x0 + 8n) of the canvas. The first chip sent is the far (left) panel. */
  void drawMatrix(int16_t x0) {
    for (int row = 0; row < 8; row++) {
      int srcRow = flip ? 7 - row : row;
      digitalWrite(cs, LOW);
      for (int p = 0; p < n; p++) {
        uint8_t bits = 0;
        for (int col = 0; col < 8; col++) {
          int x = x0 + p * 8 + col;
          bool on = canvas && x >= 0 && x < canvas->width() && canvas->getPixel(x, srcRow);
          int bit = mirror != flip ? col : 7 - col;
          if (on) bits |= 1 << bit;
        }
        shift(row + 1);
        shift(bits);
      }
      digitalWrite(cs, HIGH);
    }
  }
  void showText(const char* text) {
    char t[64];
    asciiText(text, t, sizeof t, (char)0xF8);
    if (digits) {
      uint8_t s[8];
      seg7Text(t, s, 8);
      for (int i = 0; i < 8; i++) {
        uint8_t a = s[i], m = (a & 0x80) | ((a & 1) << 6) | ((a & 2) << 4) | ((a & 4) << 2) | (a & 8) | ((a & 16) >> 2) | ((a & 32) >> 4) | ((a & 64) >> 6);
        all(8 - i, m);                // digit 1 is the rightmost
      }
      return;
    }
    delete canvas;
    textW = strlen(t) * 6;
    canvas = new GFXcanvas1(max<int16_t>(textW, 8 * n), 8);
    canvas->cp437(true);
    canvas->setTextWrap(false);
    canvas->fillScreen(0);
    canvas->setCursor(textW <= 8 * n ? (8 * n - textW) / 2 : 0, 0);
    canvas->print(t);
    scrollX = textW > 8 * n ? -8 * n : 0;
    drawMatrix(scrollX);
  }

 public:
  bool configure(JsonObjectConst j) override {
    din = modPin(j, "din"); clk = modPin(j, "clk"); cs = modPin(j, "cs");
    n = constrain((int)(j["opt"]["n"] | 4), 1, 8);
    digits = !strcmp(j["opt"]["kind"] | "matrix", "digits");
    mirror = j["opt"]["mirror"] | false;
    flip = j["opt"]["flip"] | false;
    if (!pinOk(din, true) || !pinOk(clk, true) || !pinOk(cs, true)) { log("DIN / CLK / CS pins can't be used"); return false; }
    if (digits) n = 1;
    return true;
  }
  void begin() override {
    pinMode(din, OUTPUT); pinMode(clk, OUTPUT); pinMode(cs, OUTPUT);
    digitalWrite(cs, HIGH); digitalWrite(clk, LOW);
    init();
    ok = true;
    log("MAX7219 %s ready", digits ? "8-digit display" : "matrix");
  }
  void tick(uint32_t now) override {
    if (!ok || digits || !canvas || textW <= 8 * n || (int32_t)(now - nextStep) < 0) return;
    nextStep = now + 60;
    if (++scrollX > textW) scrollX = -8 * n;
    drawMatrix(scrollX);
  }
  void command(const ModCmd& c) override {
    if (!ok) return;
    if (!strcmp(c.cmd, "show")) showText(c.text);
    else if (!strcmp(c.cmd, "clear")) { delete canvas; canvas = nullptr; for (int r = 1; r <= 8; r++) all(r, 0); }
    else if (!strcmp(c.cmd, "bright")) { bright = constrain((int)c.x, 0, 15); all(0x0A, bright); }
  }
  void onInput(const char*, const char* value) override { char t[16]; valueText(value, t, sizeof t); if (ok) showText(t); }
};
