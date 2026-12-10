/*
 * JBards IoT — setup portal ("JBards-XXXX" hotspot)
 *
 * A WiFiManager-style captive portal made for JBards IoT:
 *   - phones open the page automatically when they join the hotspot
 *   - WiFi scan with signal bars, manual entry for hidden networks
 *   - one "Setup code" field (App ID:App Key) or the two values separately
 *   - the board TESTS the WiFi password and the Setup code before saving,
 *     and explains failures in plain words (wrong password, 5 GHz, wrong code…)
 *   - settings live in flash; hold the setup button 5 s to erase them
 */
#include "JBardsIoT.h"

#if defined(ESP32)
  #include <Preferences.h>
  #include <esp_mac.h>
#else
  #include <EEPROM.h>
  #ifndef JB_EEPROM_OFFSET
  #define JB_EEPROM_OFFSET 0      // change if your sketch also uses EEPROM
  #endif
#endif

#define JB_LOG(...) do { Serial.printf("[JB] " __VA_ARGS__); Serial.println(); } while (0)

static const uint32_t JB_CFG_MAGIC = 0x4A424331;   // "JBC1"

static const char JB_PORTAL_HTML[] PROGMEM = R"JB(<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>JBards IoT setup</title>
<style>
:root{--bg:#070b14;--card:#0d1424;--line:#1e2a44;--text:#e6edf7;--muted:#8b9ab5;--pri:#22d3ee;--ok:#34d399;--bad:#f87171}
*{box-sizing:border-box}body{margin:0;font:15px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:radial-gradient(circle at 20% 0,#10213a,var(--bg) 60%);color:var(--text);min-height:100vh}
main{max-width:420px;margin:0 auto;padding:20px 16px 40px}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:18px}.brand b{color:var(--pri)}
.logo{width:30px;height:30px;border-radius:9px;border:1.5px solid var(--pri);display:grid;place-items:center;color:var(--pri);font-weight:800;box-shadow:0 0 16px #22d3ee55}
.sub{color:var(--muted);font-size:13px;margin:4px 0 18px}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;margin-bottom:14px}
h2{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--pri);margin:0 0 12px;display:flex;gap:8px;align-items:center}
h2 i{font-style:normal;width:22px;height:22px;border-radius:50%;background:#22d3ee22;display:grid;place-items:center}
h2 small{text-transform:none;letter-spacing:0;color:var(--muted);font-size:12px}
label{display:block;font-size:12px;font-weight:600;color:var(--muted);margin:12px 0 6px}
input{width:100%;padding:12px;border-radius:10px;border:1px solid var(--line);background:#060a13;color:var(--text);font:inherit}
input:focus{outline:2px solid var(--pri);border-color:transparent}
.nets{display:grid;gap:6px;max-height:250px;overflow:auto}
.net{display:flex;align-items:center;gap:10px;padding:11px 12px;border-radius:10px;border:1px solid var(--line);background:#0a1120;color:var(--text);font:inherit;text-align:left;width:100%}
.net.on{border-color:var(--pri);box-shadow:0 0 0 1px var(--pri)}
.net span{flex:1;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bars{display:inline-flex;gap:2px;align-items:flex-end;height:14px;flex:none}.bars i{width:3px;background:var(--line);border-radius:1px}.bars i.f{background:var(--pri)}
.row{display:flex;gap:8px;margin-top:8px}.row input{flex:1}
.btn{padding:11px 14px;border-radius:10px;border:1px solid var(--line);background:#0a1120;color:var(--text);font:inherit;font-weight:600}
.pri{width:100%;border:0;background:linear-gradient(90deg,#06b6d4,#8b5cf6);color:#fff;padding:14px;font-size:16px}
.link{background:none;border:0;color:var(--pri);padding:0;font:inherit;font-size:13px;margin-top:10px}
.hint{font-size:12px;color:var(--muted);margin-top:6px}
.okh{color:var(--ok)}
.msg{padding:12px;border-radius:10px;font-size:14px;margin-bottom:14px;background:#f8717118;color:var(--bad)}
#wait{text-align:center;padding:30px 16px}#wait h3{margin:0 0 6px}
.spin{width:46px;height:46px;border-radius:50%;border:3px solid var(--line);border-top-color:var(--pri);margin:0 auto 16px;animation:s 1s linear infinite}@keyframes s{to{transform:rotate(1turn)}}
.big{font-size:44px;line-height:1;color:var(--ok);margin-bottom:12px}
[hidden]{display:none!important}
</style></head><body><main>
<div class="brand"><div class="logo">J</div>JBards <b>IoT</b></div>
<p class="sub">Board setup &middot; <span id="ap"></span></p>
<div id="err" class="msg" role="alert" hidden></div>
<form id="f">
 <div class="card"><h2><i>1</i>Your WiFi</h2>
  <div class="nets" id="nets"><div class="hint">Looking for networks&hellip;</div></div>
  <div class="row"><button type="button" class="btn" id="rescan">&#8635; Scan again</button><button type="button" class="btn" id="other">Other network</button></div>
  <div id="manual" hidden><label for="ssid">Network name</label><input id="ssid" name="ssid" autocapitalize="none" autocomplete="off"></div>
  <label for="pass">WiFi password</label>
  <div class="row" style="margin-top:0"><input id="pass" name="pass" type="password" autocomplete="off"><button type="button" class="btn" id="eye" aria-label="Show password">Show</button></div>
  <div class="hint">These boards only work with 2.4&nbsp;GHz WiFi.</div>
 </div>
 <div class="card" id="keys"><h2><i>2</i>Your project</h2>
  <label for="code">Setup code</label>
  <input id="code" name="code" placeholder="JB-XXXXXXXX:jbk_..." autocapitalize="none" autocomplete="off" spellcheck="false">
  <div class="hint okh" id="qrok" hidden>&#10003; Filled in from the QR code</div>
  <div class="hint">In JBards IoT open <b>Projects &rarr; your project &rarr; Connect hardware</b> and scan the QR code, or tap <b>Copy setup code</b>.</div>
  <button type="button" class="link" id="split">Enter App ID and App Key separately</button>
  <div id="sep" hidden><label for="appId">App ID</label><input id="appId" name="appId" placeholder="JB-XXXXXXXX" autocapitalize="characters" autocomplete="off">
  <label for="appKey">App Key</label><input id="appKey" name="appKey" placeholder="jbk_..." autocapitalize="none" autocomplete="off" spellcheck="false"></div>
 </div>
 <div class="card"><h2><i id="n3">3</i>Name this board <small>(optional)</small></h2>
  <input id="name" name="name" maxlength="40" placeholder="e.g. Kitchen" aria-label="Board name"></div>
 <button class="btn pri">Connect</button>
</form>
<div id="wait" class="card" hidden><div class="spin" id="spin"></div><div class="big" id="tick" hidden>&#10003;</div><h3 id="wt">Connecting&hellip;</h3><p class="sub" id="wm"></p></div>
</main><script>
const $=i=>document.getElementById(i);let pick='',misses=0;
const bars=r=>{const n=r>-55?4:r>-67?3:r>-78?2:1;return '<span class="bars">'+[6,9,12,14].map((h,i)=>'<i style="height:'+h+'px" class="'+(i<n?'f':'')+'"></i>').join('')+'</span>'};
const esc=s=>s.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const clear=()=>document.querySelectorAll('.net').forEach(x=>x.classList.remove('on'));
async function scan(){$('nets').innerHTML='<div class="hint">Looking for networks&hellip;</div>';
 try{const l=await(await fetch('/scan',{cache:'no-store'})).json();
  $('nets').innerHTML=l.length?'':'<div class="hint">No networks found. Tap &ldquo;Scan again&rdquo;.</div>';
  l.forEach(n=>{const b=document.createElement('button');b.type='button';b.className='net'+(n.s===pick?' on':'');
   b.innerHTML=bars(n.r)+'<span>'+esc(n.s)+'</span>'+(n.l?'&#128274;':'');
   b.onclick=()=>{pick=n.s;$('ssid').value=n.s;$('manual').hidden=true;clear();b.classList.add('on');$('pass').focus()};
   $('nets').appendChild(b)})}
 catch(e){$('nets').innerHTML='<div class="hint">Scan failed. Tap &ldquo;Scan again&rdquo;.</div>'}}
$('rescan').onclick=scan;
$('other').onclick=()=>{$('manual').hidden=false;pick='';$('ssid').value='';clear();$('ssid').focus()};
$('eye').onclick=()=>{const p=$('pass'),t=p.type==='password';p.type=t?'text':'password';$('eye').textContent=t?'Hide':'Show'};
$('split').onclick=()=>{$('sep').hidden=!$('sep').hidden};
const qr=new URLSearchParams(location.search).get('code');if(qr){$('code').value=qr.trim();$('qrok').hidden=false}
fetch('/info').then(r=>r.json()).then(i=>{$('ap').textContent=i.ap;
 if(i.keysInCode){$('keys').hidden=true;$('n3').textContent='2'}
 if(i.ssid){pick=i.ssid;$('ssid').value=i.ssid}if(i.appId)$('appId').value=i.appId;if(i.name)$('name').value=i.name}).finally(scan);
function err(m){$('err').textContent=m||'';$('err').hidden=!m;if(m)scrollTo(0,0)}
$('f').onsubmit=async e=>{e.preventDefault();err('');
 if(!$('ssid').value.trim())return err('Pick your WiFi network first.');
 let r;try{r=await(await fetch('/save',{method:'POST',body:new URLSearchParams(new FormData($('f')))})).json()}
 catch(x){return err('Lost contact with the board. Join its WiFi again and retry.')}
 if(!r.ok)return err(r.msg);$('f').hidden=true;$('wait').hidden=false;$('wt').textContent='Connecting…';poll()};
async function poll(){let s;
 try{s=await(await fetch('/status',{cache:'no-store'})).json();misses=0}
 catch(x){if(++misses>15){$('wt').textContent='Reconnect your phone';$('wm').textContent='Join the “'+$('ap').textContent+'” WiFi again to see the result.'}return setTimeout(poll,1500)}
 $('wm').textContent=s.msg;
 if(s.state==='joining')return setTimeout(poll,1000);
 if(s.state==='done'){$('spin').hidden=true;$('tick').hidden=false;$('wt').textContent='All set!';$('wm').textContent=s.msg+' You can close this page.';return}
 $('wait').hidden=true;$('f').hidden=false;err(s.msg)}
</script></body></html>)JB";

/* ---------------- storage ---------------- */

void JBardsIoT::loadConfig() {
  memset(&_cfg, 0, sizeof(_cfg));
#if defined(ESP32)
  Preferences p;
  if (p.begin("jbards", true)) {
    if (p.getBytesLength("cfg") == sizeof(_cfg)) p.getBytes("cfg", &_cfg, sizeof(_cfg));
    p.end();
  }
#else
  EEPROM.begin(JB_EEPROM_OFFSET + sizeof(_cfg));
  EEPROM.get(JB_EEPROM_OFFSET, _cfg);
  EEPROM.end();
#endif
  if (_cfg.magic != JB_CFG_MAGIC) memset(&_cfg, 0, sizeof(_cfg));
  // never trust flash contents to be terminated
  _cfg.ssid[sizeof(_cfg.ssid) - 1] = _cfg.pass[sizeof(_cfg.pass) - 1] = 0;
  _cfg.appId[sizeof(_cfg.appId) - 1] = _cfg.appKey[sizeof(_cfg.appKey) - 1] = 0;
  _cfg.name[sizeof(_cfg.name) - 1] = _cfg.token[sizeof(_cfg.token) - 1] = 0;
}

void JBardsIoT::saveConfig() {
  _cfg.magic = JB_CFG_MAGIC;
#if defined(ESP32)
  Preferences p;
  if (p.begin("jbards", false)) { p.putBytes("cfg", &_cfg, sizeof(_cfg)); p.end(); }
#else
  EEPROM.begin(JB_EEPROM_OFFSET + sizeof(_cfg));
  EEPROM.put(JB_EEPROM_OFFSET, _cfg);
  EEPROM.commit();
  EEPROM.end();
#endif
}

void JBardsIoT::resetSettings() {
  memset(&_cfg, 0, sizeof(_cfg));
  saveConfig();
  _token = "";
  if (!_keysInCode) { _appId = ""; _appKey = ""; }
  JB_LOG("settings erased");
}

String JBardsIoT::setupName() const {
#if defined(ESP32)
  // Read the MAC from the chip: WiFi.macAddress() is all zeros until WiFi has started.
  uint8_t m[6] = {0};
  esp_read_mac(m, ESP_MAC_WIFI_STA);
  char buf[16];
  snprintf(buf, sizeof(buf), "JBards-%02X%02X", m[4], m[5]);
  return String(buf);
#else
  String mac = WiFi.macAddress();
  mac.replace(":", "");
  return "JBards-" + mac.substring(8);
#endif
}

/* ---------------- portal lifecycle ---------------- */

void JBardsIoT::startSetup() {
  _usePortal = true;
  portalStart();
}

void JBardsIoT::portalStart() {
  if (_portalOn) return;
  WiFi.persistent(false);
  WiFi.mode(WIFI_AP_STA);
  String ap = setupName();
  const char* psk = (_apPass && strlen(_apPass) >= 8) ? _apPass : nullptr;
  WiFi.softAPConfig(IPAddress(192, 168, 4, 1), IPAddress(192, 168, 4, 1), IPAddress(255, 255, 255, 0));
  WiFi.softAP(ap.c_str(), psk);

  _dns = new DNSServer();
  _dns->setErrorReplyCode(DNSReplyCode::NoError);
  _dns->start(53, "*", WiFi.softAPIP());          // every hostname → the board: phones pop up the page

  _web = new JBWebServer(80);
  _web->on("/", HTTP_GET, [this] {
    _web->sendHeader("Cache-Control", "no-store");
    _web->send_P(200, "text/html", JB_PORTAL_HTML);
  });
  _web->on("/info", HTTP_GET, [this] { sendInfo(); });
  _web->on("/scan", HTTP_GET, [this] { sendScan(); });
  _web->on("/save", HTTP_POST, [this] { handleSave(); });
  _web->on("/status", HTTP_GET, [this] { sendStatus(); });
  _web->onNotFound([this] {                         // captive-portal checks (generate_204, hotspot-detect…)
    _web->sendHeader("Location", "http://192.168.4.1/", true);
    _web->send(302, "text/plain", "");
  });
  _web->begin();

  _portalOn = true;
  _portalSince = millis();
  _test = TestState::Idle;
  setState(JBState::SetupMode);
  JB_LOG("setup mode: join WiFi \"%s\"%s, the setup page opens by itself (or visit http://192.168.4.1)",
         ap.c_str(), psk ? " (password protected)" : "");
  if (_onSetup) _onSetup(ap.c_str());
}

void JBardsIoT::portalStop() {
  if (!_portalOn) return;
  if (_web) { _web->stop(); delete _web; _web = nullptr; }
  if (_dns) { _dns->stop(); delete _dns; _dns = nullptr; }
  WiFi.softAPdisconnect(true);
  WiFi.mode(WIFI_STA);
  _portalOn = false;
  _wifiDownSince = 0;
  setState(WiFi.status() == WL_CONNECTED ? JBState::Idle : JBState::ConnectingWiFi);
  JB_LOG("setup page closed");
}

void JBardsIoT::portalLoop() {
  if (!_portalOn) return;
  _dns->processNextRequest();
  _web->handleClient();
  updateLed();
  handleButton();

  if (_test == TestState::Joining) { portalTest(); return; }
  if (_test == TestState::Done) {
    if (millis() - _doneAt > 6000) portalStop();   // give the phone time to show "All set!"
    return;
  }

  bool nobodyThere = WiFi.softAPgetStationNum() == 0;
  // Opened because the saved WiFi was down: keep trying it while nobody uses the page.
  if (_cfg.ssid[0] && nobodyThere) {
    if (WiFi.status() == WL_CONNECTED) { JB_LOG("saved WiFi is back"); portalStop(); return; }
    if (millis() - _lastWiFiTry > 30000) { _lastWiFiTry = millis(); WiFi.begin(_cfg.ssid, _cfg.pass); }
  }
  if (_portalTimeout && nobodyThere && millis() - _portalSince > _portalTimeout) {
    if (_cfg.ssid[0]) { portalStop(); return; }   // configured before: go back to retrying
    JB_LOG("setup timed out, restarting");
    delay(100);
    ESP.restart();
  }
}

/* ---------------- test-before-save ---------------- */

void JBardsIoT::portalTest() {
  wl_status_t st = WiFi.status();
  uint32_t elapsed = millis() - _testStart;

  if (st == WL_CONNECTED) {
    _testMsg = "Checking your Setup code...";
    String oldId = _appId, oldKey = _appKey, oldTok = _token, oldName = _name;
    if (!_keysInCode) { _appId = _newAppId; _appKey = _newAppKey; }
    if (_newName.length()) _name = _newName;
    bool ok = true;
    if (_appId.length()) { _token = ""; ok = connectDevice(); }
    _backoff = 0;
    if (!ok) {
      _appId = oldId; _appKey = oldKey; _token = oldTok; _name = oldName;
      _test = TestState::Failed;
      _testMsg = _lastError;
      WiFi.disconnect(false);
      return;
    }
    strlcpy(_cfg.ssid, _newSsid.c_str(), sizeof(_cfg.ssid));
    strlcpy(_cfg.pass, _newPass.c_str(), sizeof(_cfg.pass));
    strlcpy(_cfg.appId, _appId.c_str(), sizeof(_cfg.appId));
    strlcpy(_cfg.appKey, _appKey.c_str(), sizeof(_cfg.appKey));
    strlcpy(_cfg.name, _name.c_str(), sizeof(_cfg.name));
    strlcpy(_cfg.token, _token.c_str(), sizeof(_cfg.token));
    saveConfig();
    _ssid = _cfg.ssid; _pass = _cfg.pass;
    _since = "";
    _test = TestState::Done;
    _doneAt = millis();
    _testMsg = _deviceName.length() ? "\"" + _deviceName + "\" is connected to JBards IoT." : String("Your board is connected to JBards IoT.");
    JB_LOG("setup complete, WiFi \"%s\" saved", _cfg.ssid);
    return;
  }

  bool notFound = st == WL_NO_SSID_AVAIL && elapsed > 8000;
  bool refused = st == WL_CONNECT_FAILED && elapsed > 3000;
  if (notFound || refused || elapsed > 20000) {
    _test = TestState::Failed;
    _testMsg = notFound
      ? "Can't find \"" + _newSsid + "\". Move the board closer to the router, and make sure it is a 2.4 GHz network."
      : "Couldn't join \"" + _newSsid + "\". Check the WiFi password and try again.";
    WiFi.disconnect(false);
  }
}

/* ---------------- HTTP handlers ---------------- */

void JBardsIoT::sendInfo() {
  JsonDocument d;
  d["ap"] = setupName();
  d["keysInCode"] = _keysInCode;
  d["ssid"] = _cfg.ssid;
  d["appId"] = _keysInCode ? "" : _cfg.appId;
  d["name"] = _name.length() ? _name : String(_cfg.name);
  d["fw"] = _fw;
  String out;
  serializeJson(d, out);
  _web->send(200, "application/json", out);
}

void JBardsIoT::sendScan() {
  int n = WiFi.scanNetworks();
  JsonDocument d;
  JsonArray list = d.to<JsonArray>();
  // strongest first, one entry per network name
  bool used[64] = {false};
  for (int k = 0; k < n && k < 64; k++) {
    int best = -1;
    for (int i = 0; i < n && i < 64; i++)
      if (!used[i] && (best < 0 || WiFi.RSSI(i) > WiFi.RSSI(best))) best = i;
    if (best < 0) break;
    used[best] = true;
    String ssid = WiFi.SSID(best);
    if (!ssid.length()) continue;
    bool dup = false;
    for (JsonObject o : list) if (ssid == o["s"].as<const char*>()) { dup = true; break; }
    if (dup) continue;
    JsonObject o = list.add<JsonObject>();
    o["s"] = ssid;
    o["r"] = WiFi.RSSI(best);
#if defined(ESP32)
    o["l"] = WiFi.encryptionType(best) != WIFI_AUTH_OPEN;
#else
    o["l"] = WiFi.encryptionType(best) != ENC_TYPE_NONE;
#endif
  }
  WiFi.scanDelete();
  String out;
  serializeJson(d, out);
  _web->send(200, "application/json", out);
}

void JBardsIoT::handleSave() {
  String ssid = _web->arg("ssid"), pass = _web->arg("pass"), code = _web->arg("code");
  String id = _web->arg("appId"), key = _web->arg("appKey"), name = _web->arg("name");
  ssid.trim(); code.trim(); id.trim(); key.trim(); name.trim();
  int colon = code.indexOf(':');
  if (colon > 0) { id = code.substring(0, colon); key = code.substring(colon + 1); id.trim(); key.trim(); }
  id.toUpperCase();

  const char* problem = nullptr;
  if (!ssid.length() || ssid.length() >= sizeof(_cfg.ssid)) problem = "Pick your WiFi network first.";
  else if (pass.length() >= sizeof(_cfg.pass)) problem = "That WiFi password is too long.";
  else if (!_keysInCode && (!id.startsWith("JB-") || id.length() >= sizeof(_cfg.appId) ||
                            !key.startsWith("jbk_") || key.length() >= sizeof(_cfg.appKey)))
    problem = "That doesn't look like a Setup code. Copy it again from JBards IoT (Projects > Connect hardware).";
  else if (name.length() >= sizeof(_cfg.name)) problem = "Please use a shorter board name.";

  JsonDocument r;
  if (problem) {
    r["ok"] = false;
    r["msg"] = problem;
  } else {
    _newSsid = ssid; _newPass = pass; _newAppId = id; _newAppKey = key; _newName = name;
    _test = TestState::Joining;
    _testStart = millis();
    _testMsg = "Joining \"" + ssid + "\"...";
    WiFi.disconnect(false);
    WiFi.begin(_newSsid.c_str(), _newPass.length() ? _newPass.c_str() : nullptr);
    r["ok"] = true;
  }
  String out;
  serializeJson(r, out);
  _web->send(200, "application/json", out);
}

void JBardsIoT::sendStatus() {
  JsonDocument d;
  d["state"] = _test == TestState::Joining ? "joining" : _test == TestState::Done ? "done" : _test == TestState::Failed ? "failed" : "idle";
  d["msg"] = _testMsg;
  String out;
  serializeJson(d, out);
  _web->sendHeader("Cache-Control", "no-store");
  _web->send(200, "application/json", out);
}

/* ---------------- button & LED ---------------- */

void JBardsIoT::handleButton() {
  if (!_usePortal || _btnPin < 0) return;
  bool pressed = digitalRead(_btnPin) == (_btnActiveLow ? LOW : HIGH);
  if (!pressed) { _btnSince = 0; return; }
  if (!_btnSince) { _btnSince = millis(); return; }
  if (millis() - _btnSince > 5000) {
    JB_LOG("setup button held for 5 s: erasing WiFi and keys");
    resetSettings();
    delay(200);
    ESP.restart();
  }
}

void JBardsIoT::updateLed() {
  if (_ledPin < 0) return;
  uint32_t t = millis();
  bool on;
  switch (_state) {
    case JBState::Online:    on = true; break;
    case JBState::SetupMode: on = (t / 150) % 2; break;               // fast blink
    case JBState::Error:     on = (t % 2000) < 100; break;            // short flash
    default:                 on = (t / 500) % 2; break;               // slow blink
  }
  digitalWrite(_ledPin, on == _ledActiveHigh ? HIGH : LOW);
}
