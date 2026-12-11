/*
 * JBards IoT — device SDK for ESP32 / ESP8266 (Arduino core)
 *
 * Every board of a project uses the same App ID + App Key (shown in the app).
 * On first boot the board registers itself (`device_connect`, keyed by its MAC
 * address) and receives its own token; after that it uses `device_sync` to
 *   - push changed virtual pins (V0..V{JB_MAX_PINS-1})
 *   - pull values written by the app / automations since the last sync
 *   - stay "online" (heartbeat)
 * If the token is ever reset in the app, the board re-registers by itself.
 *
 * Two ways to set a board up:
 *
 *   1) Phone setup (no secrets in the code, recommended for end users)
 *        JBardsIoT jb;
 *        void setup() { jb.begin(); }        // opens the "JBards-XXXX" setup hotspot when needed
 *      The user joins the hotspot with a phone, picks their WiFi, pastes the
 *      project's Setup code, and the board tests everything before saving.
 *
 *   2) Keys in the code
 *        JBardsIoT jb("JB-1A2B3C4D", "jbk_...");
 *        void setup() { jb.begin("wifi", "password"); }   // or jb.begin() to ask only for WiFi
 *
 *   loop() { jb.run(); jb.virtualWrite(V0, temperature); }
 *
 * The server address lives in JBardsConfig.h (set once by the platform owner).
 * Dependencies: ArduinoJson >= 7
 */
#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>
#include <DNSServer.h>
#include <functional>
#include "JBardsConfig.h"

#if defined(ESP32)
  #include <WiFi.h>
  #include <WebServer.h>
  using JBWebServer = WebServer;
#elif defined(ESP8266)
  #include <ESP8266WiFi.h>
  #include <ESP8266WebServer.h>
  using JBWebServer = ESP8266WebServer;
#else
  #error "JBardsIoT supports ESP32 and ESP8266"
#endif

#ifndef JB_MAX_PINS
#define JB_MAX_PINS 64            // virtual pins handled on the device (RAM ~ 16 B / pin)
#endif
#ifndef JB_SYNC_INTERVAL_MS
#define JB_SYNC_INTERVAL_MS 1000  // poll period for app → device commands
#endif
#ifndef JB_MIN_PUSH_INTERVAL_MS
#define JB_MIN_PUSH_INTERVAL_MS 250   // rate limit for device → cloud writes
#endif

// V0..V31 aliases (any number 0..JB_MAX_PINS-1 also works)
enum : uint8_t {
  V0, V1, V2, V3, V4, V5, V6, V7, V8, V9, V10, V11, V12, V13, V14, V15,
  V16, V17, V18, V19, V20, V21, V22, V23, V24, V25, V26, V27, V28, V29, V30, V31
};

class JBParam {
 public:
  explicit JBParam(const String& v) : _v(v) {}
  int asInt() const { return _v.toInt(); }
  long asLong() const { return _v.toInt(); }
  float asFloat() const { return _v.toFloat(); }
  double asDouble() const { return _v.toDouble(); }
  bool asBool() const { return _v == "1" || _v.equalsIgnoreCase("true") || _v.equalsIgnoreCase("on"); }
  const char* asString() const { return _v.c_str(); }
  const String& raw() const { return _v; }
  /** Parse "#RRGGBB" from the colour picker widget. */
  void asRGB(uint8_t& r, uint8_t& g, uint8_t& b) const;
 private:
  String _v;
};

using JBHandler = std::function<void(const JBParam&)>;

enum class JBState : uint8_t { Idle, ConnectingWiFi, Online, Error, SetupMode };

/** Settings saved in flash by the setup portal (NVS on ESP32, EEPROM on ESP8266). */
struct JBStoredConfig {
  uint32_t magic;
  char ssid[33];
  char pass[65];
  char appId[20];
  char appKey[72];
  char name[41];
  char token[48];
};

class JBardsIoT {
 public:
  /** Phone setup: App ID, App Key and WiFi are entered on the setup page and saved on the board. */
  JBardsIoT();
  /** Keys in the code: the board registers itself on first boot. */
  JBardsIoT(const char* appId, const char* appKey);
  /** Advanced: talk to a specific server with a fixed device token (no self-registration). */
  JBardsIoT(const char* serverUrl, const char* publicKey, const char* deviceToken);

  /**
   * Uses the WiFi (and keys) saved by the setup page. Opens the setup hotspot
   * when something is missing, and again later if the saved WiFi stays
   * unreachable (see setSetupFallback). Returns true once online.
   */
  bool begin();
  /** Connects to this WiFi (blocking up to timeoutMs) and performs the first full sync. */
  bool begin(const char* ssid, const char* pass, uint32_t timeoutMs = 20000);
  /** Call from loop(). Non-blocking except for the HTTP round-trip. */
  void run();

  void virtualWrite(uint8_t pin, int v)            { queue(pin, String(v)); }
  void virtualWrite(uint8_t pin, long v)           { queue(pin, String(v)); }
  void virtualWrite(uint8_t pin, unsigned long v)  { queue(pin, String(v)); }
  void virtualWrite(uint8_t pin, float v, uint8_t decimals = 2)  { queue(pin, String(v, (unsigned int)decimals)); }
  void virtualWrite(uint8_t pin, double v, uint8_t decimals = 2) { queue(pin, String(v, (unsigned int)decimals)); }
  void virtualWrite(uint8_t pin, bool v)           { queue(pin, v ? "1" : "0"); }
  void virtualWrite(uint8_t pin, const char* v)    { queue(pin, String(v)); }
  void virtualWrite(uint8_t pin, const String& v)  { queue(pin, v); }
  /** Location widget helper: writes "lat,lng". */
  void writeLocation(uint8_t pin, double lat, double lng);

  void onWrite(uint8_t pin, JBHandler h);
  void onConnect(std::function<void()> cb)    { _onConnect = cb; }
  void onDisconnect(std::function<void()> cb) { _onDisconnect = cb; }
  /** Called with the hotspot name when the setup page opens (e.g. show it on a display). */
  void onSetupMode(std::function<void(const char* apName)> cb) { _onSetup = cb; }
  /** Advanced: add fields to the meta object sent with every sync. */
  void onSyncRequest(std::function<void(JsonObject meta)> cb) { _onSyncReq = cb; }
  /** Advanced: read the whole sync reply (called before the pin handlers). */
  void onSyncReply(std::function<void(JsonObjectConst reply)> cb) { _onSyncReply = cb; }

  /* ---------- setup portal options (call before begin) ---------- */
  /** Hold this button for 5 s to erase WiFi + keys and reopen the setup page (default: BOOT button, GPIO 0). -1 = off. */
  void setSetupButton(int pin, bool activeLow = true) { _btnPin = pin; _btnActiveLow = activeLow; }
  /** LED that shows the status: fast blink = setup mode, slow blink = connecting, on = online. -1 = off. */
  void setStatusLed(int pin, bool activeHigh = true) { _ledPin = pin; _ledActiveHigh = activeHigh; }
  /** Optional password for the setup hotspot (8+ characters). Default: open hotspot. */
  void setSetupPassword(const char* pass) { _apPass = pass; }
  /** Give up on the setup page after this long and restart (default 10 min, 0 = never). */
  void setSetupTimeout(uint32_t ms) { _portalTimeout = ms; }
  /** Reopen the setup page if the saved WiFi is unreachable this long (default 3 min, 0 = never). */
  void setSetupFallback(uint32_t ms) { _fallbackMs = ms; }
  /** Open the setup page now (e.g. from a virtual pin or a button). */
  void startSetup();
  /** Erase saved WiFi, keys and token. Call ESP.restart() afterwards to start fresh. */
  void resetSettings();
  bool inSetupMode() const { return _portalOn; }
  /** Name of the setup hotspot, "JBards-XXXX" (last 4 digits of the board's MAC). */
  String setupName() const;

  /** Optional name shown in the app the first time this board registers (default "<Project> #n"). */
  void setDeviceName(const char* name) { _name = name; }
  /** Optional: override the server from JBardsConfig.h. */
  void setServer(const char* url, const char* publicKey);
  /** Optional: pin the server certificate (recommended for production). */
  void setCACert(const char* pem) { _caCert = pem; }
  void setFirmwareVersion(const char* v) { _fw = v; }
  void setSyncInterval(uint32_t ms) { _syncInterval = ms; }

  bool connected() const { return _state == JBState::Online; }
  /** Advanced (camera uploads): this board's device token, the server URL and its public key. Empty until registered. */
  const String& deviceToken() const { return _token; }
  const String& serverUrl() const { return _url; }
  const String& publicKey() const { return _key; }
  JBState state() const { return _state; }
  /** Last value known for a pin (from app or own writes). */
  String lastValue(uint8_t pin) const { return pin < JB_MAX_PINS ? _last[pin] : String(); }

 private:
  void queue(uint8_t pin, const String& v);
  bool sync();
  bool connectDevice();
  int post(const char* fn, const String& body, JsonDocument& res);
  void fail(int code, uint32_t minBackoff = 2000);
  void ensureWiFi();
  void setState(JBState s);
  void finishFirstSync();

  // setup portal (JBardsPortal.cpp)
  void loadConfig();
  void saveConfig();
  void portalStart();
  void portalStop();
  void portalLoop();
  void portalTest();
  void handleButton();
  void updateLed();
  void sendInfo();
  void sendScan();
  void handleSave();
  void sendStatus();

  String _url, _key, _token, _fw = "1.0.0", _since;
  String _appId, _appKey, _name;
  bool _keysInCode = false;
  const char* _caCert = nullptr;
  const char* _ssid = nullptr;
  const char* _pass = nullptr;

  String _pending[JB_MAX_PINS];
  String _last[JB_MAX_PINS];
  uint64_t _dirty[(JB_MAX_PINS + 63) / 64] = {0};
  JBHandler _handlers[JB_MAX_PINS];

  std::function<void()> _onConnect, _onDisconnect;
  std::function<void(JsonObject)> _onSyncReq;
  std::function<void(JsonObjectConst)> _onSyncReply;
  std::function<void(const char*)> _onSetup;
  JBState _state = JBState::Idle;
  uint32_t _syncInterval = JB_SYNC_INTERVAL_MS;
  uint32_t _lastSync = 0, _lastPush = 0, _backoff = 0, _lastWiFiTry = 0;
  uint8_t _fails = 0;          // failed syncs in a row (offline only after 3)
  bool _hasDirty = false;

  // portal state
  JBStoredConfig _cfg{};
  bool _usePortal = false, _portalOn = false;
  JBWebServer* _web = nullptr;
  DNSServer* _dns = nullptr;
  const char* _apPass = nullptr;
  uint32_t _portalTimeout = 600000, _fallbackMs = 180000;
  uint32_t _portalSince = 0, _wifiDownSince = 0, _doneAt = 0, _testStart = 0;
  enum class TestState : uint8_t { Idle, Joining, Done, Failed } _test = TestState::Idle;
  String _testMsg, _newSsid, _newPass, _newAppId, _newAppKey, _newName;
  String _lastError, _lastBody, _deviceName;
  int _btnPin = 0, _ledPin = -1;
  bool _btnActiveLow = true, _ledActiveHigh = true;
  uint32_t _btnSince = 0;
};
