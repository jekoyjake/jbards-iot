/*
 * JBards IoT universal firmware: DC motors and robot wheels ("drive" module).
 *
 * One module drives 1, 2 or 4 motors through any common driver:
 *   IN1 + IN2 + EN/PWM  (L298N, TB6612FNG)
 *   two PWM inputs      (DRV8833, L9110S, MX1508, BTS7960)
 *   DIR + PWM           (Cytron MD10C / MDD10A and similar)
 * Wheel layouts: single motor, 2 wheels (left/right), 4 wheels tank, 4 mecanum wheels.
 *
 * It moves from three values, each -100..100: Y forward/back, X sideways (mecanum), R turn.
 * They come from followed datastreams (joystick, sliders), Logic blocks, or "Avoid obstacles",
 * which reads distance datastreams (any sensor, in cm) about 20 times a second on the board.
 */
#pragma once
#include "JBUCore.h"

bool netOnline();                                              // JBardsUniversal.ino: synced with the server lately
bool engineFresh(uint8_t v, float& x, uint32_t maxAgeMs);      // JBardsUniversal.ino: a value newer than maxAgeMs

class DriveModule : public Module {
  enum Style : uint8_t { InEn, Pwm2, DirPwm };
  struct Motor { int a = -1, b = -1, e = -1; bool flip = false; float cur = 0, tgt = 0; int8_t lastDir = 0; uint8_t lastDuty = 0; };
  enum Dir : uint8_t { Front, FrontLeft, FrontRight, Left, Right, Back };
  struct Sens { uint8_t v, dir; };
  enum AState : uint8_t { Cruise, Turn, Backup, Stuck, Blind };

  Style style = InEn;
  bool mecanum = false, single = false, tank = false;
  Motor mot[4];
  uint8_t nMot = 0;
  int stby = -1;
  uint32_t freq = 1000;
  float top = 100, minP = 45, rampMs = 300;
  bool failsafe = true;

  float y = 0, x = 0, r = 0;              // what it's asked to do now
  bool fromApp = false;                   // the last move came from the app (joystick), not a rule
  bool autoOn = false;
  int modeV = -1;                         // the "Avoid obstacles" datastream, to show when it turns itself off

  Sens sens[8];
  uint8_t nSens = 0;
  float stopCm = 20, slowCm = 45, cruise = 60, turnSp = 55;
  AState ast = Cruise;
  int8_t turnDir = 1;                     // 1 = right, -1 = left
  uint8_t tries = 0;
  uint32_t stateAt = 0, lastSeen = 0, offlineSince = 0, lastTick = 0;
  char status[48] = "";

  static uint8_t dirOf(const char* d) {
    if (!strcmp(d, "fl")) return FrontLeft;
    if (!strcmp(d, "fr")) return FrontRight;
    if (!strcmp(d, "l")) return Left;
    if (!strcmp(d, "r")) return Right;
    if (!strcmp(d, "b")) return Back;
    return Front;
  }
  void setStatus(const char* s, bool announce = true) {
    if (!strcmp(status, s)) return;
    strlcpy(status, s, sizeof status);
    pubText("state", status);
    if (announce) say("%s", status);
  }
  void drive(float ny, float nx, float nr) {
    y = constrain(ny, -100.0f, 100.0f);
    x = constrain(nx, -100.0f, 100.0f);
    r = constrain(nr, -100.0f, 100.0f);
  }
  void setAuto(bool on, const char* why = nullptr) {
    if (on == autoOn) return;
    autoOn = on;
    drive(0, 0, 0);
    ast = Cruise; tries = 0; stateAt = lastSeen = millis();
    if (on) setStatus(nSens ? "avoid: on" : "avoid: no distance sensors set");
    else {
      setStatus(why ? why : "avoid: off");
      if (why && modeV >= 0) modReading(modeV, 0, 0);   // show it on the app's switch
    }
  }

  /* ---------- outputs ---------- */
  void attachPwm(int pin) {
    if (pin < 0) return;
    if (!ledcAttach(pin, freq, 8)) log("no PWM channel left for GPIO %d: use fewer dimmer / servo pins", pin);
    ledcWrite(pin, 0);
  }
  void out(Motor& m, float v) {
    if (m.flip) v = -v;
    float mag = fabsf(v);
    uint8_t duty = mag < 1.0f ? 0 : (uint8_t)lroundf((minP + mag * (100.0f - minP) / 100.0f) * 2.55f);
    int8_t dir = duty == 0 ? 0 : (v > 0 ? 1 : -1);
    if (dir == m.lastDir && duty == m.lastDuty) return;
    m.lastDir = dir; m.lastDuty = duty;
    switch (style) {
      case InEn:
        digitalWrite(m.a, dir > 0 ? HIGH : LOW);
        digitalWrite(m.b, dir < 0 ? HIGH : LOW);
        if (m.e >= 0) ledcWrite(m.e, duty);
        break;
      case Pwm2:
        ledcWrite(m.a, dir > 0 ? duty : 0);
        ledcWrite(m.b, dir < 0 ? duty : 0);
        break;
      case DirPwm:
        digitalWrite(m.a, dir < 0 ? HIGH : LOW);
        ledcWrite(m.e, duty);
        break;
    }
  }
  /** Y / X / R → each wheel. */
  void mix() {
    float w[4] = {0, 0, 0, 0};
    if (single) w[0] = y;
    else if (mecanum) { w[0] = y + x + r; w[1] = y - x - r; w[2] = y - x + r; w[3] = y + x - r; }
    else if (tank) { w[0] = w[2] = y + r; w[1] = w[3] = y - r; }
    else { w[0] = y + r; w[1] = y - r; }
    float big = 0;
    for (int i = 0; i < nMot; i++) big = max(big, fabsf(w[i]));
    float k = (big > 100 ? 100 / big : 1) * top / 100;
    for (int i = 0; i < nMot; i++) mot[i].tgt = w[i] * k;
  }
  void stopNow() {
    drive(0, 0, 0);
    for (int i = 0; i < nMot; i++) { mot[i].tgt = mot[i].cur = 0; out(mot[i], 0); }
  }

  /* ---------- avoid obstacles ---------- */
  void avoid(uint32_t now) {
    float d[6] = {9999, 9999, 9999, 9999, 9999, 9999};
    bool any = false;
    for (int i = 0; i < nSens; i++) {
      float cm;
      if (!engineFresh(sens[i].v, cm, 700) || cm <= 0) continue;
      any = true;
      d[sens[i].dir] = min(d[sens[i].dir], cm);
    }
    if (any) lastSeen = now;
    if (!any && now - lastSeen > 800) {
      if (ast != Blind) { ast = Blind; drive(0, 0, 0); setStatus("avoid: no distance readings, stopped"); }
      return;
    }
    if (ast == Blind) { if (!any) return; ast = Cruise; tries = 0; stateAt = now; }
    float front = min(d[Front], min(d[FrontLeft], d[FrontRight]));
    float left = min(d[Left], d[FrontLeft]), right = min(d[Right], d[FrontRight]);
    float back = d[Back];
    uint32_t in = now - stateAt;
    auto go = [&](AState s, const char* st) { ast = s; stateAt = now; setStatus(st); };

    switch (ast) {
      case Cruise: {
        if (front < stopCm) {
          if (left < stopCm && right < stopCm) { go(back < stopCm ? Stuck : Backup, back < stopCm ? "avoid: boxed in, stopped" : "avoid: backing up"); break; }
          if (left < 9999 || right < 9999) turnDir = left >= right ? -1 : 1;   // the side with more room
          go(Turn, turnDir > 0 ? "avoid: turning right" : "avoid: turning left");
          break;
        }
        float sp = cruise;
        if (front < slowCm) sp = cruise * max(0.35f, (front - stopCm) / max(1.0f, slowCm - stopCm));
        float steer = 0;
        if (left < stopCm && right >= stopCm) steer = 1;        // too close on the left: go right
        else if (right < stopCm && left >= stopCm) steer = -1;
        if (mecanum) drive(sp, steer * turnSp * 0.7f, 0);
        else drive(sp, 0, steer * turnSp * 0.6f);
        if (steer) setStatus(steer > 0 ? "avoid: keeping off the left" : "avoid: keeping off the right", false);
        else setStatus(front < slowCm ? "avoid: slowing down" : "avoid: driving", false);
        tries = 0;
        break;
      }
      case Turn:
        drive(0, 0, turnDir * turnSp);
        if (front > slowCm && in > 200) go(Cruise, "avoid: driving");
        else if (in > 4000) {
          turnDir = -turnDir;
          if (++tries >= 3) go(Stuck, "avoid: stuck, stopped");
          else go(back < stopCm ? Turn : Backup, "avoid: backing up");
        }
        break;
      case Backup:
        drive(-turnSp, 0, 0);
        if (back < stopCm * 0.6f || in > 700) go(Turn, turnDir > 0 ? "avoid: turning right" : "avoid: turning left");
        break;
      case Stuck:
        drive(0, 0, 0);
        if (in > 2000 && front > slowCm) { tries = 0; go(Cruise, "avoid: driving"); }
        break;
      case Blind: break;
    }
  }

 public:
  bool configure(JsonObjectConst j) override {
    const char* drv = j["opt"]["driver"] | "l298n";
    style = (!strcmp(drv, "drv8833") || !strcmp(drv, "l9110s") || !strcmp(drv, "mx1508") || !strcmp(drv, "bts7960")) ? Pwm2
          : !strcmp(drv, "dirpwm") ? DirPwm : InEn;
    const char* layout = j["opt"]["layout"] | "diff2";
    single = !strcmp(layout, "single");
    mecanum = !strcmp(layout, "mecanum");
    tank = !strcmp(layout, "tank4");
    static const char* one[] = {"m"};
    static const char* two[] = {"l", "r"};
    static const char* four[] = {"fl", "fr", "rl", "rr"};
    const char** keys = single ? one : (mecanum || tank) ? four : two;
    nMot = single ? 1 : (mecanum || tank) ? 4 : 2;

    for (int i = 0; i < nMot; i++) {
      char k[8];
      Motor& m = mot[i];
      snprintf(k, sizeof k, "%s1", keys[i]); m.a = modPin(j, k);
      snprintf(k, sizeof k, "%s2", keys[i]); m.b = modPin(j, k);
      snprintf(k, sizeof k, "%se", keys[i]); m.e = modPin(j, k);
      snprintf(k, sizeof k, "flip_%s", keys[i]); m.flip = j["opt"][k] | false;
      bool good = style == InEn ? pinOk(m.a, true) && pinOk(m.b, true) && (m.e < 0 || pinOk(m.e, true))
                : style == Pwm2 ? pinOk(m.a, true) && pinOk(m.b, true)
                : pinOk(m.a, true) && pinOk(m.e, true);
      if (!good) { log("motor \"%s\": its pins aren't all set, or can't drive", keys[i]); return false; }
      for (int p : {m.a, m.b}) if (p >= 0 && style != Pwm2) { pinMode(p, OUTPUT); digitalWrite(p, LOW); }   // still at boot
    }
    stby = modPin(j, "stby");
    if (stby >= 0 && pinOk(stby, true)) { pinMode(stby, OUTPUT); digitalWrite(stby, LOW); } else stby = -1;

    bool l298 = !strcmp(drv, "l298n");
    freq = constrain((int)(j["opt"]["freq"] | (l298 ? 1000 : 20000)), 100, 40000);
    top = constrain(j["opt"]["top"] | 100.0f, 10.0f, 100.0f);
    minP = constrain(j["opt"]["min"] | (l298 ? 45.0f : 25.0f), 0.0f, 90.0f);
    rampMs = constrain(j["opt"]["ramp"] | 300.0f, 0.0f, 5000.0f);
    failsafe = j["opt"]["failsafe"] | true;
    stopCm = constrain(j["opt"]["stop"] | 20.0f, 5.0f, 200.0f);
    slowCm = max(stopCm + 5, constrain(j["opt"]["slow"] | 45.0f, 10.0f, 400.0f));
    cruise = constrain(j["opt"]["cruise"] | 60.0f, 10.0f, 100.0f);
    turnSp = constrain(j["opt"]["turn"] | 55.0f, 10.0f, 100.0f);
    for (JsonObjectConst s : j["sens"].as<JsonArrayConst>()) {
      int v = s["v"] | -1;
      if (v < 0 || v >= JB_MAX_PINS || nSens >= 8) continue;
      sens[nSens++] = { (uint8_t)v, dirOf(s["dir"] | "f") };
    }
    modeV = j["in"]["mode"] | -1;
    return true;
  }

  void begin() override {
    for (int i = 0; i < nMot; i++) {
      Motor& m = mot[i];
      if (style == Pwm2) { attachPwm(m.a); attachPwm(m.b); }
      else if (style == DirPwm) { pinMode(m.a, OUTPUT); digitalWrite(m.a, LOW); attachPwm(m.e); }
      else { pinMode(m.a, OUTPUT); pinMode(m.b, OUTPUT); attachPwm(m.e); }
      m.lastDir = 99;      // force the first write
      out(m, 0);
    }
    if (stby >= 0) digitalWrite(stby, HIGH);
    ok = true;
    lastTick = millis();
    log("%d motor%s ready (%s, %s)%s", nMot, nMot > 1 ? "s" : "", style == InEn ? "IN1/IN2/EN" : style == Pwm2 ? "2 x PWM" : "DIR/PWM",
        single ? "1 motor" : mecanum ? "mecanum" : tank ? "4 wheels" : "2 wheels", nSens ? ", avoid obstacles ready" : "");
    setStatus("stopped", false);
  }

  void onInput(const char* key, const char* value) override {
    float v = constrain(strtof(value, nullptr), -100.0f, 100.0f);
    if (!strcmp(key, "mode")) { setAuto(v >= 0.5f); return; }
    float ny = y, nx = x, nr = r;
    if (!strcmp(key, "y")) ny = v; else if (!strcmp(key, "x")) nx = v; else if (!strcmp(key, "r")) nr = v; else return;
    if (autoOn && fabsf(v) > 0.5f) setAuto(false, "avoid: off, driving by hand");
    if (autoOn) return;
    fromApp = true;
    drive(ny, nx, nr);
    setStatus(fabsf(ny) + fabsf(nx) + fabsf(nr) < 1 ? "stopped" : "driving by hand", false);
  }

  void command(const ModCmd& c) override {
    float s = c.x > 0 ? constrain(c.x, 0.0f, 100.0f) : 60;
    const char* k = c.cmd;
    if (!strcmp(k, "auto")) { setAuto(c.x >= 0.5f); return; }
    if (!strcmp(k, "stop")) { setAuto(false); stopNow(); setStatus("stopped"); return; }
    if ((!strcmp(k, "sleft") || !strcmp(k, "sright")) && !mecanum) { log("sliding sideways needs mecanum wheels"); return; }
    if ((!strcmp(k, "left") || !strcmp(k, "right")) && single) { log("a single motor can't turn"); return; }
    setAuto(false);
    fromApp = false;
    if (!strcmp(k, "fwd")) drive(s, 0, 0);
    else if (!strcmp(k, "back")) drive(-s, 0, 0);
    else if (!strcmp(k, "left")) drive(0, 0, -s);
    else if (!strcmp(k, "right")) drive(0, 0, s);
    else if (!strcmp(k, "sleft")) drive(0, -s, 0);
    else if (!strcmp(k, "sright")) drive(0, s, 0);
    else return;
    char st[32];
    snprintf(st, sizeof st, "%s %d%%", k, (int)s);
    setStatus(st);
  }

  void tick(uint32_t now) override {
    if (!ok || now - lastTick < 20) return;
    float dt = now - lastTick;
    lastTick = now;
    if (autoOn) avoid(now);

    // Driving by hand from the app and the connection drops: stop instead of driving blind.
    bool moving = fabsf(y) + fabsf(x) + fabsf(r) >= 1;
    if (!autoOn && fromApp && moving && failsafe && !single) {
      if (netOnline()) offlineSince = 0;
      else if (!offlineSince) offlineSince = now;
      else if (now - offlineSince > 1500) { stopNow(); offlineSince = 0; setStatus("stopped: connection lost"); }
    }

    mix();
    float step = rampMs < 1 ? 1000 : dt * 100 / rampMs;
    for (int i = 0; i < nMot; i++) {
      Motor& m = mot[i];
      if (m.tgt == 0 || (m.cur > 0) != (m.tgt > 0)) {   // stopping or reversing: slow down twice as fast
        float d = m.tgt - m.cur;
        m.cur += constrain(d, -step * 2, step * 2);
      } else {
        float d = m.tgt - m.cur;
        m.cur += constrain(d, -step, step);
      }
      out(m, m.cur);
    }
  }
};
