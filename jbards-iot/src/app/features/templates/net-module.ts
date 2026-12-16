import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { HookInfo, HookLogEntry, IoModule, NetRun, NetTestResult, Template } from '../../core/models';
import { PRESETS } from '../../core/net-presets';
import { IotStore } from '../../core/services/iot-store';
import { ToastService } from '../../core/services/toast';
import { Icon } from '../../shared/icon';
import { addDatastream } from './ds-util';

type Edit = (m: IoModule, t: Template) => void;
interface Leaf { path: string; value: string; depth: number; key: string; leaf: boolean }

const EVERY = [1, 5, 10, 15, 30, 60, 180, 360, 720, 1440];
const everyLabel = (n: number) => (n < 60 ? `${n} min` : n < 1440 ? `${n / 60} h` : 'once a day');

/** Settings of an Internet module: Web API (fetch a URL) or Incoming webhook. Shown inside the module card. */
@Component({
  selector: 'jb-net-module',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let m = module(); @let t = template(); @let o = opt();
    @if (m.type === 'webapi') {
      <div class="sec"><h5>WHAT TO FETCH</h5>
        <div class="grid">
          <label class="field span"><span class="label">Source</span>
            <select class="input" (change)="setPreset($any($event.target).value)" aria-label="Source">
              @for (p of presets; track p.id) { <option [value]="p.id" [selected]="o['preset'] === p.id">{{ p.label }}</option> }
              <option value="custom" [selected]="o['preset'] === 'custom'">Custom URL (any JSON API){{ limited() ? ' · Pro' : '' }}</option>
            </select></label>

          @if (o['preset'] !== 'custom') {
            @if (o['preset'] === 'rate') {
              <label class="field"><span class="label">From currency</span>
                <input class="input mono" maxlength="3" [value]="o['base'] ?? 'USD'" (change)="setOpt('base', $any($event.target).value.toUpperCase())" aria-label="Currency code" /></label>
            } @else {
              <label class="field"><span class="label">Latitude</span>
                <input class="input mono" type="number" step="0.0001" min="-90" max="90" [value]="o['lat'] ?? 14.5995" (change)="setOpt('lat', +$any($event.target).value)" aria-label="Latitude" /></label>
              <label class="field"><span class="label">Longitude</span>
                <input class="input mono" type="number" step="0.0001" min="-180" max="180" [value]="o['lon'] ?? 120.9842" (change)="setOpt('lon', +$any($event.target).value)" aria-label="Longitude" /></label>
              <div class="field"><span class="label">&nbsp;</span>
                <button type="button" class="btn ghost sm" (click)="locate()"><jb-icon name="map" [size]="13" /> Use my location</button></div>
              @if (o['preset'] === 'quake') {
                <label class="field"><span class="label">Within (km)</span>
                  <input class="input mono" type="number" min="10" max="1000" [value]="o['km'] ?? 300" (change)="setOpt('km', +$any($event.target).value)" aria-label="Distance" /></label>
              }
            }
          } @else {
            @if (limited()) { <p class="msg bad span"><jb-icon name="crown" [size]="13" /> Custom URLs are part of Pro. Presets work on Free.</p> }
            <label class="field"><span class="label">Method</span>
              <select class="input" (change)="setOpt('method', $any($event.target).value)" aria-label="Method">
                <option value="GET" [selected]="o['method'] !== 'POST'">GET</option>
                <option value="POST" [selected]="o['method'] === 'POST'">POST</option>
              </select></label>
            <label class="field span2"><span class="label">URL <small class="faint">(https only)</small></span>
              <input class="input mono" [value]="o['url'] ?? ''" [placeholder]="ex.url" (change)="setOpt('url', $any($event.target).value.trim())" aria-label="URL" /></label>
            <div class="field span"><span class="label">Headers</span>
              @for (h of m.headers ?? []; track $index; let i = $index) {
                <div class="row">
                  <input class="input mono" [value]="h.name" placeholder="Authorization" (change)="setHeader(i, 'name', $any($event.target).value)" aria-label="Header name" />
                  <input class="input mono grow" [value]="h.value" [placeholder]="ex.bearer" (change)="setHeader(i, 'value', $any($event.target).value)" aria-label="Header value" />
                  <button type="button" class="btn ghost sm icon" (click)="removeHeader(i)" aria-label="Remove header"><jb-icon name="x" [size]="13" /></button>
                </div>
              }
              <button type="button" class="btn ghost sm add" (click)="addHeader()"><jb-icon name="plus" [size]="13" /> Header</button>
            </div>
            @if (o['method'] === 'POST') {
              <label class="field span"><span class="label">Body (JSON)</span>
                <textarea class="input mono" rows="3" [value]="o['body'] ?? ''" (change)="setOpt('body', $any($event.target).value)" aria-label="Body"></textarea></label>
            }
            <p class="help span">Keep keys out of the URL text: save them in <b>Settings → Secrets</b> and write <code>{{ ex.secret }}</code>. The server puts the value in; nobody can read it back.</p>
          }

          <label class="field"><span class="label">Fetch every</span>
            <select class="input" (change)="setOpt('every', +$any($event.target).value)" aria-label="How often">
              @for (n of everyChoices(); track n) { <option [value]="n" [selected]="every() === n">{{ label(n) }}</option> }
            </select></label>
        </div>
      </div>

      <div class="sec"><h5>JSON FIELDS → DATASTREAMS</h5>
        @if (suggest().length) {
          <div class="chips"><small class="faint">Add:</small>
            @for (f of suggest(); track f.path) { <button type="button" class="chip" (click)="addMap(f.path, f.label, f.unit)">+ {{ f.label }}</button> }
          </div>
        }
        @for (r of m.map ?? []; track $index; let i = $index) {
          <div class="row map">
            <input class="input mono grow" [value]="r.path" placeholder="current.temperature_2m" (change)="setMap(i, { path: $any($event.target).value.trim() })" aria-label="JSON path" />
            <span class="arrow">→</span>
            <select class="input ds" (change)="bindMap(i, $any($event.target).value)" aria-label="Datastream">
              @for (s of t.datastreams; track s.pin) { <option [value]="s.pin" [selected]="r.v === s.pin">V{{ s.pin }} · {{ s.name }}</option> }
              <option value="new">+ New datastream</option>
            </select>
            <input class="input mono sc" type="number" step="any" [value]="r.scale ?? ''" placeholder="× 1" title="Multiply by (for unit changes)" (change)="setMap(i, { scale: $any($event.target).value === '' ? undefined : +$any($event.target).value })" aria-label="Multiply by" />
            <button type="button" class="btn ghost sm icon" (click)="removeMap(i)" aria-label="Remove field"><jb-icon name="x" [size]="13" /></button>
          </div>
        } @empty { <p class="help">No fields yet: press <b>Test</b> and click a value in the reply, or type a path like <code>main.temp</code> or <code>items[0].price</code>.</p> }
        <div class="row actions">
          <button type="button" class="btn ghost sm" (click)="addMap('', 'Value')"><jb-icon name="plus" [size]="13" /> Field</button>
          <span class="grow"></span>
          @if (run(); as r) {
            <small class="faint" [class.bad]="r.fails > 0">Last fetch {{ ago(r.lastRunAt) }}: {{ r.status }}{{ r.ms !== null ? ' · ' + r.ms + ' ms' : '' }}</small>
          }
          <button type="button" class="btn primary sm" (click)="test()" [disabled]="testing()"><jb-icon name="play" [size]="13" /> {{ testing() ? 'Fetching…' : 'Test' }}</button>
        </div>

        @if (result(); as res) {
          <div class="result" [class.bad]="!res.ok">
            <div class="rhead"><b>{{ res.ok ? 'OK' : 'Failed' }}</b>
              <span class="faint">{{ res.http ? 'HTTP ' + res.http + ' · ' : '' }}{{ res.ms }} ms · {{ res.status }}</span></div>
            @if (valueList().length) {
              <div class="vals">@for (v of valueList(); track v.k) { <span class="mono"><b>{{ v.k }}</b> = {{ v.v }}</span> }</div>
            }
            @if (leaves().length) {
              <p class="help">Click a value to send it to a datastream:</p>
              <div class="tree mono">
                @for (l of leaves(); track l.path) {
                  @if (l.leaf) {
                    <button type="button" class="leaf" [style.padding-left.px]="8 + l.depth * 14" (click)="addMap(l.path, l.key)" [title]="l.path">
                      <span class="k">{{ l.key }}</span><span class="v">{{ l.value }}</span>
                      @if (mapped(l.path)) { <jb-icon name="check" [size]="12" /> }
                    </button>
                  } @else { <div class="node" [style.padding-left.px]="8 + l.depth * 14">{{ l.key }}</div> }
                }
              </div>
            } @else if (res.text) { <pre class="raw">{{ res.text }}</pre> }
          </div>
        }
      </div>
    } @else {
      <!-- Incoming webhook -->
      <div class="sec"><h5>WEBHOOK URL</h5>
        @if (limited()) { <p class="msg bad"><jb-icon name="crown" [size]="13" /> Incoming webhooks are part of Pro.</p> }
        @if (hook(); as h) {
          <div class="row"><input class="input mono grow" readonly [value]="h.url" aria-label="Webhook URL" />
            <button type="button" class="btn ghost sm" (click)="copy(h.url, 'URL')"><jb-icon name="copy" [size]="13" /> Copy</button></div>
          @if (h.lastAt) { <small class="faint">Last call {{ ago(h.lastAt) }}: {{ h.lastStatus }}</small> }
        } @else if (!saved()) {
          <p class="help">Save the project first, then make the URL here.</p>
        } @else {
          <p class="help">Make a private URL that other services can call.</p>
        }
        @if (secret(); as s) {
          <div class="secret"><p><b>Secret: copy it now.</b> It is shown only this once.</p>
            <div class="row"><input class="input mono grow" readonly [value]="s" aria-label="Webhook secret" />
              <button type="button" class="btn ghost sm" (click)="copy(s, 'Secret')"><jb-icon name="copy" [size]="13" /> Copy</button></div></div>
        }
        <div class="row actions">
          <button type="button" class="btn sm" [class.primary]="!hook()" (click)="setupHook()" [disabled]="busy() || limited() || !saved()">
            <jb-icon [name]="hook() ? 'refresh' : 'plus'" [size]="13" /> {{ hook() ? 'New secret' : 'Make URL and secret' }}</button>
        </div>
      </div>

      <div class="sec"><h5>WHAT IT DOES</h5>
        <div class="grid">
          <label class="field"><span class="label">When called</span>
            <select class="input" (change)="setMode($any($event.target).value)" aria-label="What it does">
              <option value="values" [selected]="o['mode'] !== 'sms'">Set datastreams from the JSON</option>
              <option value="sms" [selected]="o['mode'] === 'sms'">Send an SMS through a board</option>
            </select></label>
          <label class="field"><span class="label">Check each call</span>
            <select class="input" (change)="setOpt('check', $any($event.target).value)" aria-label="Check">
              <option value="signed" [selected]="(o['check'] ?? 'signed') === 'signed'">Signature (Standard Webhooks)</option>
              <option value="token" [selected]="o['check'] === 'token'">Secret in a header</option>
              @if (o['mode'] !== 'sms') { <option value="none" [selected]="o['check'] === 'none'">No check (anyone with the URL)</option> }
            </select></label>
        </div>
        <p class="help">{{ checkHelp() }}</p>

        @if (o['mode'] === 'sms') {
          <div class="chips"><small class="faint">Fill for:</small>
            <button type="button" class="chip" (click)="smsPreset('supabase')">Supabase Auth (Send SMS hook)</button>
            <button type="button" class="chip" (click)="smsPreset('plain')">Plain JSON ({{ ex.plain }})</button>
          </div>
          <div class="grid">
            <label class="field"><span class="label">Phone number</span>
              <input class="input mono" [value]="o['to'] ?? ex.phone" (change)="setOpt('to', $any($event.target).value)" aria-label="Phone number field" /></label>
            <label class="field span2"><span class="label">Message</span>
              <input class="input mono" [value]="o['text'] ?? ex.text" (change)="setOpt('text', $any($event.target).value)" aria-label="Message" /></label>
            <label class="field"><span class="label">Kind</span>
              <select class="input" (change)="setOpt('kind', $any($event.target).value)" aria-label="Kind">
                <option value="hook" [selected]="o['kind'] !== 'otp'">Message</option>
                <option value="otp" [selected]="o['kind'] === 'otp'">Login code (expires in 2 min)</option>
              </select></label>
          </div>
          <p class="help"><code>{{ ex.path }}</code> takes a value from the request's JSON. A device of this project with a <b>GSM module</b> (firmware 1.7 or newer) sends it during its next sync, usually within seconds. Limits: 5 texts an hour to the same number, 30 waiting.</p>
        } @else {
          @for (r of m.map ?? []; track $index; let i = $index) {
            <div class="row map">
              <input class="input mono grow" [value]="r.path" placeholder="data.temperature" (change)="setMap(i, { path: $any($event.target).value.trim() })" aria-label="JSON path" />
              <span class="arrow">→</span>
              <select class="input ds" (change)="bindMap(i, $any($event.target).value)" aria-label="Datastream">
                @for (s of t.datastreams; track s.pin) { <option [value]="s.pin" [selected]="r.v === s.pin">V{{ s.pin }} · {{ s.name }}</option> }
                <option value="new">+ New datastream</option>
              </select>
              <button type="button" class="btn ghost sm icon" (click)="removeMap(i)" aria-label="Remove field"><jb-icon name="x" [size]="13" /></button>
            </div>
          } @empty { <p class="help">Add the JSON fields to save, like <code>temperature</code> or <code>data.level</code>.</p> }
          <button type="button" class="btn ghost sm add" (click)="addMap('', 'Value')"><jb-icon name="plus" [size]="13" /> Field</button>
        }
        <label class="field reply"><span class="label">Reply <small class="faint">(what the caller gets back)</small></span>
          <input class="input mono" [value]="o['reply'] ?? '{}'" (change)="setOpt('reply', $any($event.target).value)" aria-label="Reply" /></label>
      </div>

      @if (hook(); as h) {
        <div class="sec"><h5>TRY IT</h5>
          <pre class="raw">{{ curl(h) }}</pre>
          @if (log().length) {
            <div class="log">@for (l of log(); track l.at) {
              <div><span class="mono" [class.bad]="l.status >= 300">{{ l.status }}</span> <span class="faint">{{ ago(l.at) }}</span> {{ l.note }}</div>
            }</div>
          }
          <button type="button" class="btn ghost sm" (click)="loadHook()"><jb-icon name="refresh" [size]="13" /> Recent calls</button>
        </div>
      }
    }`,
  styles: `
    :host { display: block; }
    .sec { border-top: 1px dashed var(--border); padding-top: 8px; margin-top: 8px; }
    h5 { margin: 0 0 6px; font: 700 10.5px var(--font-mono); letter-spacing: .12em; color: var(--text-faint); }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px 10px; }
    .field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .field .input { height: 32px; }
    textarea.input { height: auto !important; padding: 6px 8px; }
    .label { font-size: 11.5px; color: var(--text-muted); }
    .span { grid-column: 1 / -1; }
    .span2 { grid-column: span 2; }
    .row { display: flex; gap: 6px; align-items: center; margin-top: 6px; }
    .row .input { height: 32px; }
    .grow { flex: 1; min-width: 0; }
    .map .ds { width: 190px; flex: none; }
    .map .sc { width: 70px; flex: none; }
    .arrow { color: var(--text-faint); }
    .actions { margin-top: 8px; }
    .add { margin-top: 6px; }
    .help { margin: 6px 0 0; font-size: 11.5px; color: var(--text-faint); line-height: 1.45; }
    .help code, .msg code { font-size: 11px; }
    .msg { display: flex; gap: 5px; align-items: center; font-size: 12px; margin: 4px 0; }
    .bad { color: var(--c-warning); }
    .chips { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; margin: 2px 0 6px; }
    .chip { border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: var(--radius-sm); padding: 3px 10px; font-size: 12px; cursor: pointer; }
    .chip:hover { border-color: var(--c-primary); color: var(--c-primary); }
    .result { margin-top: 8px; border: 1px solid var(--border); border-radius: var(--radius-md); padding: 8px 10px; background: var(--surface); }
    .result.bad { border-color: color-mix(in srgb, var(--c-warning) 50%, transparent); }
    .rhead { display: flex; gap: 8px; align-items: baseline; font-size: 12.5px; flex-wrap: wrap; }
    .rhead b { color: var(--c-success); }
    .result.bad .rhead b { color: var(--c-warning); }
    .vals { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 6px; font-size: 12px; }
    .tree { max-height: 260px; overflow: auto; margin-top: 4px; border: 1px solid var(--border); border-radius: var(--radius-md); font-size: 12px; }
    .leaf, .node { display: flex; gap: 8px; width: 100%; padding: 3px 8px; border: 0; background: none; color: var(--text); text-align: left; font: inherit; align-items: center; }
    .leaf { cursor: pointer; }
    .leaf:hover { background: color-mix(in srgb, var(--c-primary) 10%, transparent); }
    .leaf .k, .node { color: var(--text-muted); }
    .leaf .v { color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
    .leaf jb-icon { color: var(--c-success); }
    .raw { margin: 6px 0; padding: 8px 10px; background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-md); font-size: 11.5px; overflow: auto; white-space: pre-wrap; word-break: break-all; max-height: 200px; }
    .secret { margin-top: 8px; padding: 8px 10px; border: 1px solid var(--c-primary); border-radius: var(--radius-md); }
    .secret p { margin: 0; font-size: 12.5px; }
    .reply { margin-top: 10px; max-width: 420px; }
    .log { font-size: 12px; display: flex; flex-direction: column; gap: 2px; margin: 6px 0; }
    @media (max-width: 640px) { .span2 { grid-column: 1 / -1; } .map .ds { width: 130px; } }
  `,
})
export class NetModule {
  readonly module = input.required<IoModule>();
  readonly template = input.required<Template>();
  readonly edit = output<Edit>();

  private readonly store = inject(IotStore);
  private readonly toast = inject(ToastService);
  protected readonly presets = PRESETS;
  /** Examples with braces (kept out of the template, where braces mean blocks). */
  protected readonly ex = {
    url: 'https://api.example.com/v1/data?key={{secret:MY_KEY}}', bearer: 'Bearer {{secret:API_TOKEN}}', secret: '{{secret:NAME}}',
    plain: '{ "phone": …, "text": … }', phone: '{{phone}}', text: '{{text}}', path: '{{path}}',
  };
  protected readonly label = everyLabel;
  protected readonly limited = this.store.limited;
  protected readonly opt = computed(() => (this.module().opt ?? {}) as Record<string, unknown>);
  protected readonly every = computed(() => Number(this.opt()['every'] ?? 15));
  protected readonly everyChoices = computed(() => EVERY.filter((n) => !this.limited() || n >= 15));
  /** Saved projects have an id the server knows (new ones aren't saved yet). */
  protected readonly saved = computed(() => this.store.templates().some((t) => t.id === this.template().id));

  protected readonly testing = signal(false);
  protected readonly result = signal<NetTestResult | null>(null);
  protected readonly runs = signal<NetRun[]>([]);
  protected readonly run = computed(() => this.runs().find((r) => r.moduleId === this.module().id && r.lastRunAt) ?? null);
  protected readonly hook = signal<HookInfo | null>(null);
  protected readonly secret = signal<string | null>(null);
  protected readonly log = signal<HookLogEntry[]>([]);
  protected readonly busy = signal(false);

  constructor() {
    effect(() => {
      const t = this.template(), m = this.module();
      if (!untracked(this.saved)) return;
      untracked(() => {
        if (m.type === 'webapi') this.store.netRuns(t.id).then((r) => this.runs.set(r)).catch(() => {});
        else this.loadHook();
      });
    });
  }

  /* ---------- edits ---------- */
  private change(fn: Edit) { this.edit.emit(fn); }
  protected setOpt(key: string, value: unknown) {
    this.change((m) => {
      m.opt = { ...(m.opt ?? {}) };
      if (value === undefined || value === '' || (typeof value === 'number' && Number.isNaN(value))) delete m.opt[key];
      else m.opt[key] = value as string | number | boolean;
    });
  }
  protected setPreset(id: string) {
    this.result.set(null);
    this.change((m) => {
      m.opt = { ...(m.opt ?? {}), preset: id };
      if (id === 'custom' && !m.opt['method']) m.opt['method'] = 'GET';
    });
  }
  protected locate() {
    if (!navigator.geolocation) { this.toast.error('Location', 'This browser can\'t share its location. Type the numbers instead.'); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => this.change((m) => { m.opt = { ...(m.opt ?? {}), lat: +p.coords.latitude.toFixed(4), lon: +p.coords.longitude.toFixed(4) }; }),
      () => this.toast.error('Location', 'Location was not shared. Type the numbers instead.'),
      { timeout: 10000 },
    );
  }
  protected addHeader() { this.change((m) => { m.headers = [...(m.headers ?? []), { name: '', value: '' }]; }); }
  protected setHeader(i: number, k: 'name' | 'value', v: string) { this.change((m) => { m.headers = (m.headers ?? []).map((h, j) => (j === i ? { ...h, [k]: v.trim() } : h)); }); }
  protected removeHeader(i: number) { this.change((m) => { m.headers = (m.headers ?? []).filter((_, j) => j !== i); if (!m.headers.length) delete m.headers; }); }

  protected readonly suggest = computed(() => {
    const p = PRESETS.find((x) => x.id === this.opt()['preset']);
    const have = new Set((this.module().map ?? []).map((r) => r.path));
    return (p?.fields ?? []).filter((f) => !have.has(f.path));
  });
  protected mapped(path: string) { return (this.module().map ?? []).some((r) => r.path === path); }
  protected addMap(path: string, name: string, unit?: string) {
    if (path && this.mapped(path)) return;
    const sample = path ? this.leafValue(path) : undefined;
    const text = sample !== undefined && sample !== '' && !Number.isFinite(Number(sample));
    this.change((m, t) => {
      const label = (name || 'Value').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()).slice(0, 28);
      const v = addDatastream(t, label, text ? { dataType: 'string' } : { dataType: 'double', min: 0, max: 100, decimals: 2, unit });
      m.map = [...(m.map ?? []), { path, v }];
    });
  }
  protected setMap(i: number, patch: { path?: string; scale?: number }) {
    this.change((m) => {
      m.map = (m.map ?? []).map((r, j) => {
        if (j !== i) return r;
        const n = { ...r, ...patch };
        if (n.scale === undefined || n.scale === 1 || Number.isNaN(n.scale)) delete n.scale;
        return n;
      });
    });
  }
  protected bindMap(i: number, value: string) {
    this.change((m, t) => {
      const v = value === 'new' ? addDatastream(t, 'Value', { dataType: 'double', min: 0, max: 100, decimals: 2 }) : +value;
      m.map = (m.map ?? []).map((r, j) => (j === i ? { ...r, v } : r));
    });
  }
  protected removeMap(i: number) { this.change((m) => { m.map = (m.map ?? []).filter((_, j) => j !== i); if (!m.map.length) delete m.map; }); }

  /* ---------- test ---------- */
  protected async test() {
    this.testing.set(true);
    try { this.result.set(await this.store.netTest(this.module())); }
    catch (e) { this.result.set({ ok: false, status: (e as Error).message, ms: 0, http: null, values: {}, json: null, text: null }); }
    finally { this.testing.set(false); }
  }
  protected readonly valueList = computed(() => {
    const vals = this.result()?.values ?? {};
    const names = new Map(this.template().datastreams.map((d) => ['V' + d.pin, d.name]));
    return Object.entries(vals).map(([k, v]) => ({ k: names.get(k) ? `${k} ${names.get(k)}` : k, v }));
  });
  /** The reply as a flat, clickable tree (first 300 lines). */
  protected readonly leaves = computed<Leaf[]>(() => {
    const out: Leaf[] = [];
    const walk = (v: unknown, path: string, key: string, depth: number) => {
      if (out.length > 300) return;
      if (Array.isArray(v)) {
        if (path) out.push({ path, key: `${key} [${v.length}]`, value: '', depth, leaf: false });
        if (path) out.push({ path: path + '.length', key: 'length', value: String(v.length), depth: depth + 1, leaf: true });
        v.forEach((x, i) => walk(x, `${path}[${i}]`, `[${i}]`, depth + 1));
      } else if (v && typeof v === 'object') {
        if (path) out.push({ path, key, value: '', depth, leaf: false });
        for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k, k, path ? depth + 1 : 0);
      } else {
        out.push({ path, key, value: v === null ? 'null' : typeof v === 'string' ? `"${v}"` : String(v), depth, leaf: true });
      }
    };
    const j = this.result()?.json;
    if (j !== null && j !== undefined) walk(j, '', '', 0);
    return out;
  });
  private leafValue(path: string) {
    const l = this.leaves().find((x) => x.path === path && x.leaf);
    return l ? l.value.replace(/^"|"$/g, '') : undefined;
  }

  /* ---------- webhook ---------- */
  protected setMode(mode: string) {
    this.change((m) => {
      m.opt = { ...(m.opt ?? {}), mode };
      if (mode === 'sms' && m.opt['check'] === 'none') m.opt['check'] = 'signed';
      if (mode === 'sms' && !m.opt['to']) Object.assign(m.opt, { to: '{{phone}}', text: '{{text}}' });
    });
  }
  protected smsPreset(kind: 'supabase' | 'plain') {
    this.change((m) => {
      m.opt = { ...(m.opt ?? {}), mode: 'sms' };
      if (kind === 'supabase') Object.assign(m.opt, { to: '{{user.phone}}', text: 'Your code is {{sms.otp}}', kind: 'otp', check: 'signed', reply: '{}' });
      else Object.assign(m.opt, { to: '{{phone}}', text: '{{text}}', kind: 'hook' });
    });
  }
  protected readonly checkHelp = computed(() => {
    const c = this.opt()['check'] ?? 'signed';
    if (c === 'signed') return 'The caller signs each request with the secret (webhook-id, webhook-timestamp, webhook-signature headers). Supabase Auth hooks, Svix, Resend and others do this.';
    if (c === 'token') return 'The caller sends the secret in the x-jb-token header (or Authorization: Bearer …).';
    return 'Anyone who knows the URL can call it. Fine for harmless values; never for SMS.';
  });
  protected async loadHook() {
    const hooks = await this.store.hookList(this.template().id).catch(() => [] as HookInfo[]);
    const h = hooks.find((x) => x.moduleId === this.module().id) ?? null;
    this.hook.set(h);
    if (h) this.log.set(await this.store.hookLog(h.id).catch(() => []));
  }
  protected async setupHook() {
    if (this.hook() && !confirm('Make a new secret? Services using the old one stop working until you give them the new one.')) return;
    this.busy.set(true);
    try {
      const r = await this.store.hookSetup(this.template().id, this.module().id);
      this.hook.set(r.hook);
      this.secret.set(r.secret);
    } catch (e) { this.toast.error('Webhook', (e as Error).message); }
    finally { this.busy.set(false); }
  }
  protected curl(h: HookInfo) {
    const o = this.opt();
    const body = o['mode'] === 'sms' ? '{"phone":"+639171234567","text":"Hello from a webhook"}' : '{"temperature":24.5}';
    const auth = o['check'] === 'token' ? ` \\\n  -H "x-jb-token: YOUR_SECRET"` : '';
    const note = (o['check'] ?? 'signed') === 'signed' ? '# Signed calls come from services that sign them (or a Standard Webhooks library).\n' : '';
    return `${note}curl -X POST "${h.url}" \\\n  -H "content-type: application/json"${auth} \\\n  -d '${body}'`;
  }
  protected copy(text: string, what: string) {
    navigator.clipboard.writeText(text).then(() => this.toast.success('Copied', `${what} copied.`), () => {});
  }
  protected ago(iso: string | null) {
    if (!iso) return 'never';
    const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    return s < 60 ? `${Math.max(s, 0)} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(iso).toLocaleDateString();
  }
}
