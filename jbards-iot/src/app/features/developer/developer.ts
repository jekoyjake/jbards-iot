import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { activeServer } from '../../core/backend/backend';
import { IotStore } from '../../core/services/iot-store';
import { ToastService } from '../../core/services/toast';
import { Icon } from '../../shared/icon';

type Tab = 'rest' | 'device' | 'mqtt' | 'webhooks';
interface Endpoint { m: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string; what: string; body?: string; write?: boolean }

const REST: { group: string; items: Endpoint[] }[] = [
  { group: 'Account', items: [{ m: 'GET', path: '/v1/me', what: 'Projects, device counts, open alerts' }] },
  { group: 'Projects', items: [
    { m: 'GET', path: '/v1/projects', what: 'All your projects' },
    { m: 'GET', path: '/v1/projects/:id', what: 'One project: datastreams, widgets, hardware' },
  ] },
  { group: 'Devices', items: [
    { m: 'GET', path: '/v1/devices?project=&status=online', what: 'Devices, filtered by project or status' },
    { m: 'GET', path: '/v1/devices/:id', what: 'One device with every current value' },
    { m: 'GET', path: '/v1/devices/:id/values', what: 'Current values: { "V0": { value, name, unit, updated_at } }' },
    { m: 'GET', path: '/v1/devices/:id/values/V0', what: 'One value' },
    { m: 'PUT', path: '/v1/devices/:id/values', what: 'Set values, like a switch in the app', body: '{ "V1": 1, "V5": "hello" }', write: true },
    { m: 'GET', path: '/v1/devices/:id/history?pin=V0&hours=24', what: 'About 100 averaged points with min, max, average' },
  ] },
  { group: 'Events', items: [
    { m: 'GET', path: '/v1/events?open=1&limit=50', what: 'Recent events and alerts' },
    { m: 'POST', path: '/v1/events/ack', what: 'Mark alerts as seen', body: '{ "all": true }', write: true },
  ] },
  { group: 'Automations', items: [
    { m: 'GET', path: '/v1/automations', what: 'Server automations' },
    { m: 'POST', path: '/v1/automations', what: 'Create one', write: true,
      body: '{ "name": "Too hot", "trigger": { "type": "datastream", "deviceId": "Greenhouse", "pin": 0, "op": ">", "value": 35 },\n  "actions": [{ "type": "set_pin", "deviceId": "Greenhouse", "pin": 1, "value": "1" }] }' },
    { m: 'PATCH', path: '/v1/automations/:id', what: 'Change part of one', body: '{ "enabled": false }', write: true },
    { m: 'DELETE', path: '/v1/automations/:id', what: 'Delete one', write: true },
  ] },
  { group: 'SMS (Pro)', items: [
    { m: 'POST', path: '/v1/sms', what: 'Text through a board with a GSM module', body: '{ "device": "Gate", "to": "+639171234567", "text": "Hello" }', write: true },
  ] },
];

/** Developer reference: REST API, device HTTP API, MQTT and webhooks. Signed-in users only. */
@Component({
  selector: 'jb-developer',
  imports: [Icon, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="page-head">
      <div><h1>Developer</h1>
        <p class="muted">Connect your own apps, scripts and boards to JBards IoT.</p></div>
      <a class="btn primary" routerLink="/settings" fragment="ai"><jb-icon name="key" [size]="15" /> API keys</a>
    </header>

    <div class="tabs" role="tablist">
      @for (t of tabs; track t.id) {
        <button type="button" role="tab" class="tab" [class.active]="tab() === t.id" [attr.aria-selected]="tab() === t.id" (click)="tab.set(t.id)">{{ t.label }}</button>
      }
    </div>

    @switch (tab()) {
      @case ('rest') {
        <section class="card stack">
          <h3>REST API</h3>
          <p class="muted text-sm">For your own apps, dashboards and scripts. Use an API key from <a routerLink="/settings" fragment="ai">Settings → API keys</a>
            (the same keys AI agents use; read-only keys can't change anything). <b>:id</b> can be the id or the exact name.</p>
          <div class="kv"><span>Base URL</span><code class="grow">{{ apiBase }}</code><button class="btn ghost sm" (click)="copy(apiBase)"><jb-icon name="copy" [size]="13" /></button></div>
          <div class="kv"><span>Header</span><code class="grow">Authorization: Bearer jbt_…</code></div>
          <div class="kv"><span>Answers</span><code class="grow">{{ answers }}</code></div>
          <div class="kv"><span>Limit</span><span class="grow text-sm">120 requests a minute per key. Writes count as messages on your plan.</span></div>
          <pre class="code">{{ example() }}</pre>
        </section>
        @for (g of rest; track g.group) {
          <section class="card">
            <h4>{{ g.group }}</h4>
            @for (e of g.items; track e.m + e.path) {
              <div class="ep">
                <span class="m mono" [class]="'m mono ' + e.m">{{ e.m }}</span>
                <code class="p">{{ e.path }}</code>
                <span class="w text-sm muted">{{ e.what }}</span>
                <button class="btn ghost sm icon" (click)="copy(curl(e))" title="Copy as curl" aria-label="Copy as curl"><jb-icon name="copy" [size]="13" /></button>
              </div>
              @if (e.body) { <pre class="code sm">{{ e.body }}</pre> }
            }
          </section>
        }
      }
      @case ('device') {
        <section class="card stack">
          <h3>Device HTTP API</h3>
          <p class="muted text-sm">For boards that don't run the JBards firmware (Arduino with a WiFi or GSM shield, Raspberry Pi, a PLC…). The board token is in the device's <b>Info</b> tab.</p>
          <div class="kv"><span>Base URL</span><code class="grow">{{ deviceBase }}</code><button class="btn ghost sm" (click)="copy(deviceBase)"><jb-icon name="copy" [size]="13" /></button></div>
          <div class="ep"><span class="m mono GET">GET</span><code class="p">/update?token=TOKEN&amp;V0=23.5&amp;V1=1</code><span class="w text-sm muted">Send values</span></div>
          <div class="ep"><span class="m mono GET">GET</span><code class="p">/get?token=TOKEN&amp;V3</code><span class="w text-sm muted">Read values set by the app or automations</span></div>
          <div class="ep"><span class="m mono GET">GET</span><code class="p">/isHardwareConnected?token=TOKEN</code><span class="w text-sm muted">true or false</span></div>
          <div class="ep"><span class="m mono POST">POST</span><code class="p">/sync</code><span class="w text-sm muted">Send and receive in one call</span></div>
          <pre class="code sm">{{ syncBody }}</pre>
          <p class="text-sm muted">Each call marks the device online. Call at least once a minute, or it shows offline.</p>
        </section>
      }
      @case ('mqtt') {
        <section class="card stack">
          <h3>MQTT</h3>
          <p class="muted text-sm">For boards and tools that speak MQTT (Tasmota, Node-RED, Home Assistant, PubSubClient). It needs the JBards MQTT broker running next to your server; ask your server admin for its address.</p>
          <div class="kv"><span>Broker</span><code class="grow">mqtts://YOUR-BROKER:8883</code></div>
          <div class="kv"><span>Username</span><code class="grow">the device id</code></div>
          <div class="kv"><span>Password</span><code class="grow">the board token</code></div>
          <table class="tbl">
            <thead><tr><th>Topic</th><th>Direction</th><th>What</th></tr></thead>
            <tbody>
              <tr><td><code>jb/d/DEVICE_ID/up/V0</code></td><td>board → server</td><td>Send a value (payload: <code>23.5</code>)</td></tr>
              <tr><td><code>jb/d/DEVICE_ID/up</code></td><td>board → server</td><td>Several values: <code>{{ mqttMany }}</code></td></tr>
              <tr><td><code>jb/d/DEVICE_ID/down/V1</code></td><td>server → board</td><td>Values set by the app and automations (retained)</td></tr>
              <tr><td><code>jb/d/DEVICE_ID/status</code></td><td>board → server</td><td><code>online</code> / <code>offline</code> (set it as the last will)</td></tr>
            </tbody>
          </table>
          <p class="text-sm muted">A board can only use its own topics. The JBardsIoT Arduino library has an <b>ESP32_MQTT</b> example.</p>
        </section>
      }
      @case ('webhooks') {
        <section class="card stack">
          <h3>Webhooks</h3>
          <h4>Incoming (other services → JBards)</h4>
          <p class="muted text-sm">Add an <b>Incoming webhook</b> module in a project's Hardware tab (Pro). It gives you a private URL that can set datastreams from JSON, or send an SMS through a board with a GSM module.</p>
          <ul class="text-sm">
            <li><b>Signature:</b> the caller signs with the secret using the Standard Webhooks headers <code>webhook-id</code>, <code>webhook-timestamp</code>, <code>webhook-signature</code>. Supabase Auth hooks, Svix and Resend do this.</li>
            <li><b>Secret in a header:</b> <code>x-jb-token: YOUR_SECRET</code>.</li>
            <li>Limit: 10 calls a minute per webhook. Bodies up to 64 KB.</li>
          </ul>
          <h4>Supabase phone login through your own SIM</h4>
          <ol class="text-sm">
            <li>Add a <b>GSM module</b> to a project and a device running firmware 1.7 or newer.</li>
            <li>Add an <b>Incoming webhook</b>, choose <b>Send an SMS through a board</b>, then <b>Fill for: Supabase Auth</b>. Make the URL and copy the secret.</li>
            <li>In Supabase: Authentication → Hooks → <b>Send SMS hook</b> → HTTPS, paste the URL and the secret.</li>
          </ol>
          <h4>Outgoing (JBards → your service)</h4>
          <p class="muted text-sm">In <a routerLink="/automations">Automations</a>, the <b>Webhook</b> action POSTs JSON to your https:// URL:</p>
          <pre class="code sm">{{ outgoing }}</pre>
          <h4>Web API module (JBards fetches a URL)</h4>
          <p class="muted text-sm">Add a <b>Web API</b> module to fetch weather, prices or any JSON API on a schedule and save fields to datastreams. Keep keys in <a routerLink="/settings" fragment="secrets">Settings → Secrets</a>.</p>
        </section>
      }
    }`,
  styles: `
    :host { display: block; }
    .page-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 14px; flex-wrap: wrap; }
    .page-head h1 { margin: 0; }
    .page-head p { margin: 4px 0 0; }
    .tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--border); margin-bottom: 14px; overflow-x: auto; }
    .tab { border: 0; background: none; color: var(--text-muted); padding: 8px 14px; font: 600 13.5px var(--font-body); cursor: pointer; border-bottom: 2px solid transparent; white-space: nowrap; }
    .tab.active { color: var(--text); border-bottom-color: var(--c-primary); }
    .card { margin-bottom: 12px; }
    h3 { margin: 0; }
    h4 { margin: 4px 0 8px; font-size: 14px; }
    .kv { display: flex; gap: 10px; align-items: center; font-size: 13px; }
    .kv > span:first-child { width: 80px; flex: none; color: var(--text-muted); }
    .grow { flex: 1; min-width: 0; }
    code { font: 12.5px var(--font-mono); word-break: break-all; }
    .code { margin: 4px 0 0; padding: 10px 12px; background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-md); font: 12px/1.5 var(--font-mono); overflow-x: auto; white-space: pre-wrap; }
    .code.sm { margin: 0 0 8px 62px; padding: 6px 10px; }
    .ep { display: flex; gap: 10px; align-items: center; padding: 6px 0; border-top: 1px dashed var(--border); flex-wrap: wrap; }
    .ep:first-of-type { border-top: 0; }
    .m { width: 52px; flex: none; text-align: center; font-size: 11px; font-weight: 700; padding: 2px 0; border-radius: var(--radius-sm); background: var(--surface-strong); }
    .m.GET { color: var(--c-success); } .m.POST { color: var(--c-primary); } .m.PUT, .m.PATCH { color: var(--c-secondary); } .m.DELETE { color: var(--c-danger); }
    .p { flex: 0 1 auto; }
    .w { flex: 1; min-width: 180px; }
    .tbl { width: 100%; border-collapse: collapse; font-size: 13px; }
    .tbl th, .tbl td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border); vertical-align: top; }
    .tbl th { color: var(--text-muted); font-weight: 600; }
    ul, ol { margin: 0; padding-left: 20px; line-height: 1.6; }
    @media (max-width: 640px) { .code.sm { margin-left: 0; } }
  `,
})
export class Developer {
  private readonly toast = inject(ToastService);
  protected readonly store = inject(IotStore);
  protected readonly tabs: { id: Tab; label: string }[] = [
    { id: 'rest', label: 'REST API' }, { id: 'device', label: 'Device HTTP' }, { id: 'mqtt', label: 'MQTT' }, { id: 'webhooks', label: 'Webhooks' },
  ];
  protected readonly tab = signal<Tab>('rest');
  private readonly base = activeServer().url.replace(/\/$/, '') + '/functions/v1';
  protected readonly apiBase = this.base + '/api';
  protected readonly deviceBase = this.base + '/device-api';
  protected readonly rest = REST;
  protected readonly answers = '{ "data": … }  or  { "error": { "status": 404, "message": "…" } }';
  protected readonly mqttMany = '{"V0": 23.5, "V1": 1}';
  protected readonly syncBody = '{ "token": "TOKEN", "values": { "V0": 23.5 }, "since": null }\n→ { "server_time": "…", "pins": { "V1": "1" } }';
  protected readonly outgoing = '{ "automation": "Too hot", "automationId": "…", "deviceId": "…", "device": "Greenhouse", "firedAt": "2026-12-14T09:00:00Z" }';
  protected readonly firstDevice = computed(() => this.store.ownDevices()[0]?.name ?? 'My device');
  protected readonly example = computed(() =>
    `curl ${this.apiBase}/v1/devices/${encodeURIComponent(this.firstDevice())}/values \\\n  -H "Authorization: Bearer jbt_YOUR_KEY"`);

  protected curl(e: Endpoint) {
    const path = e.path.replace(':id', encodeURIComponent(this.firstDevice()));
    const body = e.body ? ` \\\n  -H "Content-Type: application/json" \\\n  -d '${e.body.replace(/\n\s*/g, ' ')}'` : '';
    return `curl -X ${e.m} "${this.apiBase}${path}" \\\n  -H "Authorization: Bearer jbt_YOUR_KEY"${body}`;
  }
  protected copy(text: string) {
    navigator.clipboard.writeText(text).then(() => this.toast.success('Copied', 'Copied to the clipboard.'), () => {});
  }
}
