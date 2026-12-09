import { Template } from '../../core/models';
import { PROXY_KEY } from '../../core/config';

/** No key header when the server (proxy) adds the key itself. */
const keyless = (key: string) => !key || key === PROXY_KEY;

/**
 * Code generators for "Connect hardware".
 * Every board of a project uses the same App ID + App Key; the board registers
 * itself on first boot (device_connect) and then syncs with its own token.
 * The JBardsIoT Arduino library already knows the server address, so the
 * sketch only needs WiFi details and the two project values.
 */

/** The SDK defines aliases V0..V31; higher pins are passed as plain numbers. */
const vp = (pin: number) => (pin < 32 ? `V${pin}` : String(pin));
const fn = (name: string) => 'read' + (name.replace(/[^A-Za-z0-9]/g, '') || 'Sensor');

export function arduinoSketch(t: Template): string {
  const sensors = t.datastreams.filter((s) => !s.writable && ['double', 'int', 'bool'].includes(s.dataType));
  const actuators = t.datastreams.filter((s) => s.writable);
  return `// ${t.name} — JBards IoT
// 1. Fill in your WiFi name and password below.
// 2. Upload to your board. It appears in JBards IoT by itself.
//    Flash the same code on more boards: each one is added automatically.

#define JB_APP_ID   "${t.appId}"
#define JB_APP_KEY  "${t.appKey}"

#include <JBardsIoT.h>

const char* WIFI_NAME     = "your-wifi-name";
const char* WIFI_PASSWORD = "your-wifi-password";

JBardsIoT jb(JB_APP_ID, JB_APP_KEY);

void setup() {
  Serial.begin(115200);
${actuators.map((s) => `
  // ${s.name} (V${s.pin}) — runs when you change it in the app
  jb.onWrite(${vp(s.pin)}, [](const JBParam& p) {
    Serial.printf("${s.name} -> %s\\n", p.asString());
  });`).join('')}

  jb.begin(WIFI_NAME, WIFI_PASSWORD);
}

void loop() {
  jb.run();   // keep this line: it talks to JBards IoT

  static uint32_t last = 0;
  if (millis() - last > 2000) {   // send readings every 2 seconds
    last = millis();
${sensors.map((s) => `    jb.virtualWrite(${vp(s.pin)}, ${fn(s.name)}());   // ${s.name}${s.unit ? ' (' + s.unit + ')' : ''}`).join('\n') || '    // jb.virtualWrite(V0, value);'}
  }
}
${sensors.map((s) => `
float ${fn(s.name)}() {
  return ${(((s.min ?? 0) + (s.max ?? 100)) / 2).toFixed(1)};   // TODO: read your sensor here
}`).join('')}
`;
}

/** Phone setup: no WiFi or keys in the code. One firmware for every board and every customer. */
export function arduinoPhoneSketch(t: Template): string {
  const sensors = t.datastreams.filter((s) => !s.writable && ['double', 'int', 'bool'].includes(s.dataType));
  const actuators = t.datastreams.filter((s) => s.writable);
  return `// ${t.name} — JBards IoT (phone setup)
// Upload this, then on your phone join the WiFi "JBards-XXXX".
// A setup page opens: pick your WiFi, paste the Setup code, tap Connect.
// Hold the BOOT button for 5 seconds to change WiFi later.

#include <JBardsIoT.h>

JBardsIoT jb;   // WiFi and Setup code are entered on the phone

void setup() {
  Serial.begin(115200);
  jb.setStatusLed(2);   // blinks fast in setup mode, stays on when online
${actuators.map((s) => `
  // ${s.name} (V${s.pin}) — runs when you change it in the app
  jb.onWrite(${vp(s.pin)}, [](const JBParam& p) {
    Serial.printf("${s.name} -> %s\\n", p.asString());
  });`).join('')}

  jb.begin();
}

void loop() {
  jb.run();   // keep this line: it talks to JBards IoT

  static uint32_t last = 0;
  if (millis() - last > 2000) {   // send readings every 2 seconds
    last = millis();
${sensors.map((s) => `    jb.virtualWrite(${vp(s.pin)}, ${fn(s.name)}());   // ${s.name}${s.unit ? ' (' + s.unit + ')' : ''}`).join('\n') || '    // jb.virtualWrite(V0, value);'}
  }
}
${sensors.map((s) => `
float ${fn(s.name)}() {
  return ${(((s.min ?? 0) + (s.max ?? 100)) / 2).toFixed(1)};   // TODO: read your sensor here
}`).join('')}
`;
}

/** "JB-XXXXXXXX:jbk_…" — pasted into the board's setup page in one go. */
export const setupCode = (t: Template) => `${t.appId}:${t.appKey}`;

export function microPython(t: Template, url: string, key: string): string {
  return `# ${t.name} — JBards IoT (Raspberry Pi Pico W / ESP32 MicroPython)
import network, time, urequests, ujson, ubinascii

APP_ID  = "${t.appId}"
APP_KEY = "${t.appKey}"
WIFI_NAME, WIFI_PASSWORD = "your-wifi-name", "your-wifi-password"

API  = "${url}/rest/v1/rpc/"
HEAD = {${keyless(key) ? '' : `"apikey": "${key}", `}"Content-Type": "application/json"}

wlan = network.WLAN(network.STA_IF); wlan.active(True)
wlan.connect(WIFI_NAME, WIFI_PASSWORD)
while not wlan.isconnected(): time.sleep(0.5)

def call(fn, body):
    r = urequests.post(API + fn, headers=HEAD, data=ujson.dumps(body))
    res = r.json(); r.close()
    return res

# Register this board (first time) or look it up (every boot)
hw = ubinascii.hexlify(wlan.config("mac")).decode()
token = call("device_connect", {"p_app_id": APP_ID, "p_app_key": APP_KEY, "p_hardware_id": hw})["token"]

since = None
while True:
    res = call("device_sync", {"p_token": token, "p_since": since,
               "p_values": {${t.datastreams.filter((s) => !s.writable && s.dataType !== 'string').slice(0, 3).map((s) => `"V${s.pin}": 0`).join(', ')}},
               "p_meta": {"ip": wlan.ifconfig()[0]}})
    since = res["server_time"]
    for pin, value in res["pins"].items():   # values you changed in the app
        print("app wrote", pin, "=", value)
    time.sleep(2)
`;
}

export function httpExamples(t: Template, url: string, key: string): string {
  return `# 1) Register a board (or get its token again). hardware_id = MAC address or serial.
curl -X POST "${url}/rest/v1/rpc/device_connect" \
  ${keyless(key) ? '' : `-H "apikey: ${key}" `}-H "Content-Type: application/json" \
  -d '{"p_app_id":"${t.appId}","p_app_key":"${t.appKey}","p_hardware_id":"A1B2C3D4E5F6","p_name":"Test board"}'
# → {"token":"…","device_id":"…","name":"Test board","new":true}

# 2) Send values / receive app changes with that token
curl -X POST "${url}/rest/v1/rpc/device_sync" \
  ${keyless(key) ? '' : `-H "apikey: ${key}" `}-H "Content-Type: application/json" \
  -d '{"p_token":"TOKEN-FROM-STEP-1","p_values":{"V0":24.6,"V1":61}}'
`;
}
