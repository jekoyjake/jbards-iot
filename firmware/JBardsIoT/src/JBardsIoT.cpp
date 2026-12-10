#include "JBardsIoT.h"

#include <ArduinoJson.h>
#include <algorithm>

#if defined(ESP32)
  #include <HTTPClient.h>
  #include <WiFiClientSecure.h>
#elif defined(ESP8266)
  #include <ESP8266HTTPClient.h>
  #include <WiFiClientSecureBearSSL.h>
#endif

#define JB_LOG(...) do { Serial.printf("[JB] " __VA_ARGS__); Serial.println(); } while (0)

void JBParam::asRGB(uint8_t& r, uint8_t& g, uint8_t& b) const {
  const char* s = _v.c_str();
  if (*s == '#') s++;
  uint32_t rgb = strtoul(s, nullptr, 16);
  r = (rgb >> 16) & 0xFF; g = (rgb >> 8) & 0xFF; b = rgb & 0xFF;
}

JBardsIoT::JBardsIoT() : _url(JB_SERVER_URL), _key(JB_PUBLIC_KEY) {}

JBardsIoT::JBardsIoT(const char* appId, const char* appKey)
    : _url(JB_SERVER_URL), _key(JB_PUBLIC_KEY), _appId(appId), _appKey(appKey), _keysInCode(true) {
  _appId.trim(); _appKey.trim();
}

JBardsIoT::JBardsIoT(const char* url, const char* key, const char* token)
    : _url(url), _key(key), _token(token), _keysInCode(true) {
  if (_url.endsWith("/")) _url.remove(_url.length() - 1);
}

void JBardsIoT::setServer(const char* url, const char* key) {
  _url = url; _key = key;
  if (_url.endsWith("/")) _url.remove(_url.length() - 1);
}

bool JBardsIoT::begin() {
  _usePortal = true;
  if (_btnPin >= 0) pinMode(_btnPin, _btnActiveLow ? INPUT_PULLUP : INPUT);
  if (_ledPin >= 0) pinMode(_ledPin, OUTPUT);
  loadConfig();

  if (!_keysInCode) { _appId = _cfg.appId; _appKey = _cfg.appKey; }
  if (_token.isEmpty() && _cfg.token[0] && _appId.equalsIgnoreCase(_cfg.appId)) _token = _cfg.token;   // skip registering on every boot
  if (_name.isEmpty()) _name = _cfg.name;

  bool haveKeys = _appId.length() || _token.length();
  if (!_cfg.ssid[0] || !haveKeys) {
    JB_LOG("%s", haveKeys ? "no WiFi saved yet" : "no WiFi / Setup code saved yet");
    portalStart();
    while (_portalOn) { portalLoop(); delay(2); }   // returns once the page saved working settings
    if (WiFi.status() != WL_CONNECTED) return false;
    return sync();
  }
  return begin(_cfg.ssid, _cfg.pass);
}

bool JBardsIoT::begin(const char* ssid, const char* pass, uint32_t timeoutMs) {
  _ssid = ssid; _pass = pass;
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid, pass && *pass ? pass : nullptr);
  setState(JBState::ConnectingWiFi);
  JB_LOG("connecting to WiFi \"%s\"", ssid);
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < timeoutMs) { updateLed(); delay(50); }
  if (WiFi.status() != WL_CONNECTED) { JB_LOG("WiFi timeout, will keep retrying in run()"); return false; }
  JB_LOG("WiFi ok, ip %s", WiFi.localIP().toString().c_str());
  if (_token.isEmpty() && !connectDevice()) return false;   // run() keeps retrying
  return sync();   // first sync with since=null restores every pin (like syncAll)
}

void JBardsIoT::onWrite(uint8_t pin, JBHandler h) {
  if (pin < JB_MAX_PINS) _handlers[pin] = h;
}

void JBardsIoT::queue(uint8_t pin, const String& v) {
  if (pin >= JB_MAX_PINS || _last[pin] == v) return;   // only send changes
  _pending[pin] = v;
  _last[pin] = v;
  _dirty[pin / 64] |= (1ULL << (pin % 64));
  _hasDirty = true;
}

void JBardsIoT::writeLocation(uint8_t pin, double lat, double lng) {
  queue(pin, String(lat, 6) + "," + String(lng, 6));
}

void JBardsIoT::setState(JBState s) {
  if (s == _state) return;
  JBState prev = _state;
  _state = s;
  if (s == JBState::Online && _onConnect) _onConnect();
  if (prev == JBState::Online && s != JBState::Online && _onDisconnect) _onDisconnect();
}

void JBardsIoT::ensureWiFi() {
  if (WiFi.status() == WL_CONNECTED) {
    _wifiDownSince = 0;
#if defined(ESP32)
    // WiFi power saving lets the radio doze between packets: with a request every second
    // that shows up as read timeouts and refused connections. Keep the radio awake.
    static bool awake = false;
    if (!awake) { WiFi.setSleep(false); awake = true; }
#endif
    return;
  }
  if (!_wifiDownSince) _wifiDownSince = millis();
  setState(JBState::ConnectingWiFi);
  if (millis() - _lastWiFiTry > 10000 && _ssid) {
    _lastWiFiTry = millis();
    JB_LOG("WiFi lost, reconnecting");
    WiFi.disconnect();
    WiFi.begin(_ssid, _pass && *_pass ? _pass : nullptr);
  }
  // Router replaced / password changed? Reopen the setup page (keeps retrying the old WiFi meanwhile).
  if (_usePortal && _fallbackMs && millis() - _wifiDownSince > _fallbackMs) {
    JB_LOG("saved WiFi unreachable for %lu s, opening the setup page", (unsigned long)(_fallbackMs / 1000));
    portalStart();
  }
}

void JBardsIoT::run() {
  handleButton();
  updateLed();
  if (_portalOn) { portalLoop(); return; }
  ensureWiFi();
  if (WiFi.status() != WL_CONNECTED) return;

  uint32_t now = millis();
  if (_backoff && now - _lastSync < _backoff) return;          // exponential backoff after errors
  if (_token.isEmpty()) {             // not registered yet (or token was reset in the app)
    if (!_appId.isEmpty()) connectDevice();
    return;
  }
  bool pushDue = _hasDirty && now - _lastPush >= JB_MIN_PUSH_INTERVAL_MS;
  bool pollDue = now - _lastSync >= _syncInterval;
  if (pushDue || pollDue) sync();
}

bool JBardsIoT::sync() {
  _lastSync = millis();

  JsonDocument req;
  req["p_token"] = _token;
  JsonObject values = req["p_values"].to<JsonObject>();
  for (uint16_t p = 0; p < JB_MAX_PINS; p++) {
    if (_dirty[p / 64] & (1ULL << (p % 64))) values["V" + String(p)] = _pending[p];
  }
  if (_since.length()) req["p_since"] = _since; else req["p_since"] = nullptr;
  JsonObject meta = req["p_meta"].to<JsonObject>();
  meta["fw"] = _fw;
  meta["ip"] = WiFi.localIP().toString();
  meta["rssi"] = WiFi.RSSI();
#if defined(ESP32)
  meta["chip"] = ESP.getChipModel();
#endif
  if (_onSyncReq) _onSyncReq(meta);

  String body;
  serializeJson(req, body);

  JsonDocument res;
  int code = post("device_sync", body, res);
  if (code != 200) {
    if ((code == 401 || code == 403) && !_appId.isEmpty()) {
      JB_LOG("device token was reset in the app, registering again");
      _token = "";
      if (_usePortal && _cfg.token[0]) { _cfg.token[0] = 0; saveConfig(); }
      _since = "";
      _backoff = 0;
      return false;
    }
    fail(code);
    return false;
  }

  // Values were accepted: clear the dirty set.
  memset(_dirty, 0, sizeof(_dirty));
  _hasDirty = false;
  _lastPush = millis();
  _backoff = 0;
  _fails = 0;
  _since = res["server_time"].as<String>();
  setState(JBState::Online);
  if (_onSyncReply) _onSyncReply(res.as<JsonObjectConst>());

  for (JsonPair kv : res["pins"].as<JsonObject>()) {
    const char* key = kv.key().c_str();
    int pin = atoi(key[0] == 'V' || key[0] == 'v' ? key + 1 : key);
    if (pin < 0 || pin >= JB_MAX_PINS) continue;
    String v = kv.value().as<String>();
    _last[pin] = v;
    if (_handlers[pin]) _handlers[pin](JBParam(v));
  }
  return true;
}

/* Register this board with the project's App ID + App Key (or look it up again). */
bool JBardsIoT::connectDevice() {
  _lastSync = millis();
  String hw = WiFi.macAddress();
  hw.replace(":", "");

  JsonDocument req;
  req["p_app_id"] = _appId;
  req["p_app_key"] = _appKey;
  req["p_hardware_id"] = hw;
  if (_name.length()) req["p_name"] = _name;
  JsonObject meta = req["p_meta"].to<JsonObject>();
  meta["fw"] = _fw;
  meta["ip"] = WiFi.localIP().toString();
  String body;
  serializeJson(req, body);

  JsonDocument res;
  int code = post("device_connect", body, res);
  if (code != 200) {
    if (code == 401 || code == 403) {
      _lastError = "The Setup code (App ID / App Key) is wrong. Copy it again from JBards IoT: Projects > Connect hardware.";
      fail(code, 30000);
    } else {
      JsonDocument e;
      String serverMsg = deserializeJson(e, _lastBody) ? String() : e["message"].as<String>();
      _lastError = code > 0 && serverMsg.length() && serverMsg != "null"
        ? serverMsg
        : "Joined the WiFi but couldn't reach JBards IoT (error " + String(code) + "). Check that this network has internet.";
      fail(code);
    }
    JB_LOG("%s", _lastError.c_str());
    return false;
  }
  _token = res["token"].as<String>();
  _deviceName = res["name"].as<String>();
  _backoff = 0;
  _fails = 0;
  if (_usePortal && !_portalOn && _token != _cfg.token) {     // remember it: no registration call on the next boot
    strlcpy(_cfg.token, _token.c_str(), sizeof(_cfg.token));
    saveConfig();
  }
  JB_LOG("%s as \"%s\" (board %s)", res["new"].as<bool>() ? "registered" : "connected", res["name"].as<const char*>(), hw.c_str());
  return !_token.isEmpty();
}

/* POST to a JBards IoT API function. Returns the HTTP status; on 200 `res` holds the parsed JSON. */
int JBardsIoT::post(const char* fn, const String& body, JsonDocument& res) {
#if defined(ESP32)
  // One secure connection, kept open and reused (HTTP keep-alive): a TLS handshake every
  // second is slow on an ESP32 and now and then fails ("connection refused").
  static WiFiClientSecure client;
  static bool tlsReady = false;
  if (!tlsReady) {
    if (_caCert) client.setCACert(_caCert); else client.setInsecure();
    client.setHandshakeTimeout(15);
    tlsReady = true;
  }
  static HTTPClient http;
#else
  BearSSL::WiFiClientSecure client;
  client.setInsecure();
  HTTPClient http;
#endif
  int code = 0;
  for (int attempt = 0; attempt < 2; attempt++) {
    http.setReuse(true);
    http.setTimeout(8000);
#if defined(ESP32)
    http.setConnectTimeout(8000);
#endif
    http.begin(client, _url + "/rest/v1/rpc/" + fn);
    http.addHeader("Content-Type", "application/json");
    if (_key.length()) {
      http.addHeader("apikey", _key);
      if (!_key.startsWith("sb_")) http.addHeader("Authorization", "Bearer " + _key);   // legacy JWT anon keys
    }
    code = http.POST(body);
    if (code > 0) break;
    // The connection broke (closed by the server, WiFi hiccup): drop it and try once more right away.
    http.end();
    client.stop();
    if (attempt == 0) JB_LOG("%s: connection dropped (%s), retrying", fn, http.errorToString(code).c_str());
  }
  if (code != 200) {
    _lastBody = code > 0 ? http.getString() : http.errorToString(code);
    JB_LOG("%s failed: HTTP %d %s (WiFi signal %d dBm)", fn, code, _lastBody.c_str(), (int)WiFi.RSSI());
    http.end();
    if (code <= 0) client.stop();
    return code;
  }
  // getString() decodes chunked replies; getStream() would hand the chunk sizes to the JSON parser.
  String reply = http.getString();
  http.end();
  DeserializationError err = deserializeJson(res, reply);
  if (err) { JB_LOG("%s: bad response (%s)", fn, err.c_str()); return -100; }
  return 200;
}

void JBardsIoT::fail(int code, uint32_t minBackoff) {
  _backoff = _backoff ? std::min<uint32_t>(_backoff * 2, 60000) : minBackoff;
  if (_backoff < minBackoff) _backoff = minBackoff;
  if (code == 401 || code == 403) { setState(JBState::Error); return; }
  // One failed sync is a hiccup, not an outage: only report offline after 3 in a row.
  if (++_fails >= 3) setState(JBState::ConnectingWiFi);
}
