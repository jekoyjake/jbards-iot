import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, input, signal } from '@angular/core';
import { Datastream, Device, Template } from '../../core/models';
import { IotStore } from '../../core/services/iot-store';
import { Icon } from '../../shared/icon';

type Gen = 'manual' | 'walk' | 'wave' | 'ramp';
interface Row { ds: Datastream; value: string; gen: Gen }
interface LogLine { at: number; dir: 'out' | 'in' | 'err'; text: string }

const GENS: { value: Gen; label: string }[] = [
  { value: 'manual', label: 'Manual' }, { value: 'walk', label: 'Random drift' },
  { value: 'wave', label: 'Wave (day/night)' }, { value: 'ramp', label: 'Ramp up' },
];

/** Virtual device: this browser tab acts as the board (same sync as real firmware), so dashboards, rules and automations can be tried without hardware. */
@Component({
  selector: 'jb-simulator',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="card stack">
      <div class="top">
        <div><h3><jb-icon name="cpu" [size]="16" /> Virtual device</h3>
          <p class="text-sm muted">This tab pretends to be the board: it sends sensor values and receives what the app sets, exactly like real firmware.
            Dashboards, history and automations react as usual. Keep the tab open; when you stop, the device goes offline within a minute.</p></div>
        <div class="ctl">
          <label class="text-sm muted">Send every
            <select class="input sm" [value]="every()" (change)="every.set(+$any($event.target).value)" aria-label="Send every">
              @for (s of [2, 5, 10, 30]; track s) { <option [value]="s" [selected]="every() === s">{{ s }} s</option> }
            </select></label>
          @if (running()) {
            <button class="btn danger" (click)="stop()"><jb-icon name="pause" [size]="14" /> Stop</button>
          } @else {
            <button class="btn primary" (click)="start()" [disabled]="!device().authToken"><jb-icon name="play" [size]="14" /> Start</button>
          }
        </div>
      </div>
      @if (running()) { <div class="live"><span class="dot"></span> Running as <b>{{ device().name }}</b> · {{ syncs() }} syncs{{ lastSync() ? ' · last ' + time(lastSync()!) : '' }}</div> }
      @if (onBoard(); as ob) {
        <p class="msg info"><jb-icon name="info" [size]="13" />
          <span>This project has {{ ob }}. They run on the real ESP32, not here, so they won't react to the simulator
            (for example, lowering a distance won't make the robot steer). The simulator only sends what you set below and shows what the app and server Automations send back.</span></p>
      }
      @if (error(); as e) { <p class="msg bad"><jb-icon name="alert" [size]="13" /> {{ e }}</p> }
    </div>

    <div class="grid2">
      <div class="card">
        <h4>Sensors <small class="faint">(the board sends these)</small></h4>
        @for (r of sensors(); track r.ds.pin) {
          <div class="row">
            <span class="pin mono">V{{ r.ds.pin }}</span>
            <span class="name">{{ r.ds.name }}@if (r.ds.unit) { <small class="faint"> {{ r.ds.unit }}</small> }</span>
            @if (r.ds.dataType === 'bool') {
              <label class="switch"><input type="checkbox" [checked]="r.value === '1'" (change)="set(r, $any($event.target).checked ? '1' : '0')" [attr.aria-label]="r.ds.name" /><span></span></label>
            } @else if (r.ds.dataType !== 'int' && r.ds.dataType !== 'double') {
              <input class="input sm grow" [value]="r.value" (change)="set(r, $any($event.target).value)" [attr.aria-label]="r.ds.name" />
            } @else {
              <input type="range" class="grow" [min]="r.ds.min ?? 0" [max]="r.ds.max ?? 100" [step]="step(r.ds)" [value]="r.value" (input)="set(r, $any($event.target).value, true)" [attr.aria-label]="r.ds.name" />
              <span class="val mono">{{ r.value }}</span>
              <select class="input sm gen" [value]="r.gen" (change)="setGen(r, $any($event.target).value)" aria-label="How it changes">
                @for (g of gens; track g.value) { <option [value]="g.value" [selected]="r.gen === g.value">{{ g.label }}</option> }
              </select>
            }
          </div>
        } @empty { <p class="text-sm faint">No sensor datastreams in this project.</p> }
      </div>

      <div class="card">
        <h4>Outputs <small class="faint">(set by the app, rules and automations)</small></h4>
        @for (r of outputs(); track r.ds.pin) {
          <div class="row">
            <span class="pin mono">V{{ r.ds.pin }}</span>
            <span class="name">{{ r.ds.name }}</span>
            @if (r.ds.dataType === 'bool') {
              <span class="led" [class.on]="r.value === '1'"></span><span class="mono val">{{ r.value === '1' ? 'ON' : r.value === '0' ? 'OFF' : '—' }}</span>
            } @else { <span class="mono val wide">{{ r.value || '—' }}</span> }
          </div>
        } @empty { <p class="text-sm faint">No control datastreams. Mark a datastream as "the app can set it" to see it here.</p> }

        <h4 class="logh">Traffic</h4>
        <div class="log mono">
          @for (l of log(); track $index) {
            <div [class]="l.dir"><span class="faint">{{ time(l.at) }}</span> {{ l.dir === 'out' ? '→' : l.dir === 'in' ? '←' : '!' }} {{ l.text }}</div>
          } @empty { <div class="faint">Press Start.</div> }
        </div>
      </div>
    </div>`,
  styles: `
    :host { display: block; }
    .top { display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
    .top h3 { margin: 0; display: flex; gap: 6px; align-items: center; }
    .top p { margin: 6px 0 0; max-width: 680px; }
    .ctl { display: flex; gap: 8px; align-items: center; }
    .ctl label { display: flex; gap: 6px; align-items: center; }
    .input.sm { height: 30px; padding: 0 8px; }
    .live { display: flex; gap: 8px; align-items: center; font-size: 13px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--c-success); animation: blink 1.2s infinite; }
    @keyframes blink { 50% { opacity: .3; } }
    .msg.bad { color: var(--c-warning); display: flex; gap: 6px; align-items: center; margin: 0; font-size: 13px; }
    .msg.info { display: flex; gap: 6px; align-items: flex-start; margin: 0; font-size: 13px; color: var(--text-muted); line-height: 1.45; }
    .msg.info jb-icon { margin-top: 2px; color: var(--c-secondary); flex: none; }
    .grid2 { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); gap: 12px; margin-top: 12px; }
    h4 { margin: 0 0 8px; font-size: 14px; }
    .row { display: flex; align-items: center; gap: 10px; padding: 6px 0; border-top: 1px dashed var(--border); }
    .row:first-of-type { border-top: 0; }
    .pin { font-size: 11px; color: var(--text-faint); width: 34px; flex: none; }
    .name { width: 150px; flex: none; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .grow { flex: 1; min-width: 60px; }
    input[type=range] { accent-color: var(--c-primary); }
    .val { width: 64px; text-align: right; font-size: 12.5px; flex: none; }
    .val.wide { width: auto; text-align: left; }
    .gen { width: 130px; flex: none; }
    .led { width: 14px; height: 14px; border-radius: 50%; background: var(--surface-strong); border: 1px solid var(--border-strong); }
    .led.on { background: var(--c-primary); border-color: var(--c-primary); }
    .logh { margin-top: 14px; }
    .log { max-height: 220px; overflow: auto; font-size: 11.5px; line-height: 1.6; background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 6px 8px; }
    .log .in { color: var(--c-secondary); } .log .err { color: var(--c-warning); }
    @media (max-width: 900px) { .grid2 { grid-template-columns: 1fr; } .name { width: 100px; } .gen { width: 110px; } }
  `,
})
export class Simulator implements OnDestroy {
  readonly device = input.required<Device>();
  readonly template = input.required<Template>();
  private readonly store = inject(IotStore);

  protected readonly gens = GENS;
  protected readonly every = signal(5);
  protected readonly running = signal(false);
  protected readonly syncs = signal(0);
  protected readonly error = signal<string | null>(null);
  protected readonly log = signal<LogLine[]>([]);
  protected readonly lastSync = signal<number | null>(null);
  /** Board-side logic the simulator can't run: "2 board rules and modules (Drive)". */
  protected readonly onBoard = computed(() => {
    const io = this.template().io ?? {};
    const rules = (io.rules ?? []).length;
    const mods = (io.modules ?? []).filter((m) => m.type !== 'webapi' && m.type !== 'webhook').map((m) => m.name?.trim() || m.type);
    const parts: string[] = [];
    if (rules) parts.push(`${rules} board rule${rules === 1 ? '' : 's'} (Logic)`);
    if (mods.length) parts.push(`module${mods.length === 1 ? '' : 's'} (${mods.slice(0, 3).join(', ')}${mods.length > 3 ? '…' : ''})`);
    return parts.join(' and ');
  });
  /** pin → row; set from the latest known values when the panel opens. */
  private readonly rows = signal<Map<number, Row>>(new Map());
  protected readonly sensors = computed(() => this.list().filter((r) => !r.ds.writable));
  protected readonly outputs = computed(() => this.list().filter((r) => r.ds.writable));
  private readonly list = computed(() => {
    const map = this.rows();
    return this.template().datastreams.map((ds) => map.get(ds.pin) ?? { ds, value: this.initial(ds), gen: 'manual' as Gen });
  });

  private timer: ReturnType<typeof setTimeout> | null = null;
  private since: string | null = null;
  private dirty = new Set<number>();
  private t0 = Date.now();

  private initial(ds: Datastream) {
    const live = this.store.state()[this.device().id]?.[ds.pin];
    if (live !== undefined) return live;
    if (ds.dataType === 'bool') return '0';
    if (ds.dataType !== 'int' && ds.dataType !== 'double') return '';
    return this.fmt(ds, ((ds.min ?? 0) + (ds.max ?? 100)) / 2);
  }
  private fmt(ds: Datastream, v: number) {
    const min = ds.min ?? 0, max = ds.max ?? 100;
    const c = Math.min(max, Math.max(min, v));
    return ds.dataType === 'int' ? String(Math.round(c)) : c.toFixed(ds.decimals ?? 1);
  }
  protected step(ds: Datastream) { return ds.dataType === 'int' ? 1 : Math.pow(10, -(ds.decimals ?? 1)); }

  private update(pin: number, patch: Partial<Row>) {
    const map = new Map(this.rows());
    const base = this.list().find((r) => r.ds.pin === pin)!;
    map.set(pin, { ...base, ...patch });
    this.rows.set(map);
  }
  protected set(r: Row, value: string, slider = false) {
    this.update(r.ds.pin, { value, ...(slider ? { gen: 'manual' as Gen } : {}) });
    this.dirty.add(r.ds.pin);
  }
  protected setGen(r: Row, gen: Gen) { this.update(r.ds.pin, { gen }); }

  /** Moves generated values one step. */
  private generate() {
    const secs = (Date.now() - this.t0) / 1000;
    for (const r of this.sensors()) {
      if (r.gen === 'manual' || !['int', 'double'].includes(r.ds.dataType)) continue;
      const min = r.ds.min ?? 0, max = r.ds.max ?? 100, span = max - min, cur = Number(r.value) || min;
      let v = cur;
      if (r.gen === 'walk') v = cur + (Math.random() - 0.5) * span * 0.06 + ((min + max) / 2 - cur) * 0.03;
      if (r.gen === 'wave') v = min + span * (0.5 + 0.4 * Math.sin((secs / 120) * 2 * Math.PI + r.ds.pin));
      if (r.gen === 'ramp') v = cur + span * 0.04 > max ? min : cur + span * 0.04;
      const next = this.fmt(r.ds, v);
      if (next !== r.value) { this.update(r.ds.pin, { value: next }); this.dirty.add(r.ds.pin); }
    }
  }

  protected start() {
    this.error.set(null);
    this.since = null;
    this.t0 = Date.now();
    for (const r of this.sensors()) this.dirty.add(r.ds.pin);   // first sync sends everything
    this.running.set(true);
    this.push('out', 'connected as ' + this.device().name);
    this.loop();
  }
  protected stop() {
    this.running.set(false);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.push('err', 'stopped (the device goes offline within a minute)');
  }
  ngOnDestroy() { if (this.timer) clearTimeout(this.timer); }

  private async loop() {
    if (!this.running()) return;
    this.generate();
    const values: Record<string, string> = {};
    for (const pin of this.dirty) {
      const r = this.list().find((x) => x.ds.pin === pin);
      if (r && !r.ds.writable) values['V' + pin] = r.value;
    }
    this.dirty.clear();
    try {
      const res = await this.store.simSync(this.device().authToken, values, this.since);
      this.since = res.serverTime;
      this.syncs.update((n) => n + 1);
      this.lastSync.set(Date.now());
      this.error.set(null);
      const sent = Object.entries(values);
      if (sent.length) this.push('out', sent.map(([k, v]) => `${k}=${v}`).join('  '));
      const got = Object.entries(res.pins).filter(([k]) => this.template().datastreams.some((d) => d.writable && 'V' + d.pin === k.toUpperCase()));
      for (const [k, v] of got) {
        const pin = Number(k.replace(/^V/i, ''));
        if (this.template().datastreams.some((d) => d.pin === pin)) this.update(pin, { value: v });
      }
      if (got.length) this.push('in', got.map(([k, v]) => `${k}=${v}`).join('  '));
    } catch (e) {
      this.error.set((e as Error).message);
      this.push('err', (e as Error).message);
    }
    if (this.running()) this.timer = setTimeout(() => this.loop(), this.every() * 1000);
  }

  private push(dir: LogLine['dir'], text: string) { this.log.update((l) => [{ at: Date.now(), dir, text }, ...l].slice(0, 40)); }
  protected time(t: number) { return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
}
