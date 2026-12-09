import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Datastream, HARDWARE, IoConfig, IoMode, IoPin, Template } from '../../core/models';
import { IO_MODES, chipPins, ioMode, isDht, isSensor, pinsVerified } from '../../core/esp32-pins';
import { Icon } from '../../shared/icon';

const COLORS = ['#22d3ee', '#8b5cf6', '#f472b6', '#34d399', '#fbbf24', '#f87171', '#60a5fa', '#a3e635'];

type Purpose = IoMode | 'humidity';
/** Chips the firmware is built without DS18B20 support for (OneWire library limitation). */
const NO_DS18B20 = ['ESP32-C5', 'ESP32-C6', 'ESP32-C61'];
const BASE: Record<Purpose, string> = {
  out: 'Output', in: 'Button', analog: 'Analog', pwm: 'Dimmer', servo: 'Servo',
  dht11: 'Temperature', dht22: 'Temperature', ds18b20: 'Temperature', humidity: 'Humidity',
};
/** Names this tab made itself (incl. older "GPIO 14 output" / "Input (GPIO 22)"): safe to rename or remove. */
const AUTO_NAME = /^(?:(?:Output|Input|Button|Analog|Dimmer|Servo|Temperature|Humidity)(?: \d+)?(?: \(GPIO \d+\))?|GPIO \d+ output)$/;

/**
 * "Hardware" tab of a project: what is wired to each GPIO. Boards running the
 * JBards universal firmware download this setup and apply it (no code, no reflash).
 */
@Component({
  selector: 'jb-hardware-panel',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let t = template();
    @if (!isEsp32()) {
      <div class="card notice"><jb-icon name="alert" [size]="18" />
        <div><b>Pin setup needs an ESP32 board running the JBards firmware.</b>
          <p class="text-sm muted">This project is set to {{ t.hardware }}. Pick your ESP32 chip below to use it; boards with your own code keep working as they are.</p></div></div>
    }
    <div class="card">
      <div class="card-title">
        <div><h3><jb-icon name="cpu" [size]="16" /> Pins</h3>
          <p class="text-sm muted">What is wired to each pin. Boards running the JBards firmware pick up changes within seconds after you save (they restart once to apply them).</p></div>
        <button class="btn primary sm" (click)="addPin()" [disabled]="!isEsp32()"><jb-icon name="plus" [size]="14" /> Add pin</button>
      </div>

      <div class="board">
        <label class="field"><span class="label">Board chip</span>
          <select class="input" (change)="setChip($any($event.target).value)" aria-label="Board chip">
            @if (!isEsp32()) { <option selected disabled>Choose…</option> }
            @for (h of chips; track h) { <option [value]="h" [selected]="h === t.hardware">{{ h }}</option> }
          </select></label>
        <label class="field"><span class="label">Status LED <small class="faint">(blinks while connecting)</small></span>
          <select class="input" (change)="setBoard('led', $any($event.target).value)" aria-label="Status LED">
            <option value="" [selected]="io().led === undefined">None</option>
            @for (g of chip().gpios; track g) { <option [value]="g" [selected]="io().led === g">GPIO {{ g }}</option> }
          </select></label>
        <label class="field"><span class="label">Setup button <small class="faint">(hold 5 s for WiFi setup)</small></span>
          <select class="input" (change)="setBoard('button', $any($event.target).value)" aria-label="Setup button">
            @for (g of chip().gpios; track g) { <option [value]="g" [selected]="(io().button ?? chip().boot) === g">GPIO {{ g }}{{ g === chip().boot ? ' (BOOT)' : '' }}</option> }
          </select></label>
      </div>
      @if (isEsp32() && !verified()) { <p class="text-sm warn"><jb-icon name="alert" [size]="14" /> Check your board's pinout: JBards IoT doesn't know which {{ t.hardware }} pins are reserved yet.</p> }

      <div class="table-wrap">
        <table class="table io">
          <thead><tr><th>GPIO</th><th>Used for</th><th>Datastream</th><th>Options</th><th></th></tr></thead>
          <tbody>
            @for (p of pins(); track $index; let i = $index) {
              <tr>
                <td><select class="input mono" (change)="setPin(i, { gpio: +$any($event.target).value })" aria-label="GPIO" [class.bad]="issues()[i].length">
                  @if (!chip().gpios.includes(p.gpio)) { <option [value]="p.gpio" selected>GPIO {{ p.gpio }}</option> }
                  @for (g of chip().gpios; track g) { <option [value]="g" [selected]="g === p.gpio">GPIO {{ g }}</option> }
                </select></td>
                <td><select class="input" (change)="setMode(i, $any($event.target).value)" aria-label="Used for">
                  @for (m of modes; track m.mode) { <option [value]="m.mode" [selected]="m.mode === p.mode">{{ m.label }}</option> }
                </select><div class="sub">{{ hint(p.mode) }}</div></td>
                <td>
                  <select class="input" (change)="setDs(i, 'v', $any($event.target).value)" [attr.aria-label]="isDht(p.mode) ? 'Temperature datastream' : 'Datastream'">
                    @for (d of t.datastreams; track d.pin) { <option [value]="d.pin" [selected]="d.pin === p.v">V{{ d.pin }} · {{ d.name }}</option> }
                    @if (!dsExists(p.v)) { <option [value]="p.v" selected>V{{ p.v }} (missing)</option> }
                    <option value="new">+ New datastream</option>
                  </select>
                  @if (isDht(p.mode)) {
                    <select class="input mt" (change)="setDs(i, 'v2', $any($event.target).value)" aria-label="Humidity datastream">
                      <option value="" [selected]="p.v2 === undefined">No humidity</option>
                      @for (d of t.datastreams; track d.pin) { <option [value]="d.pin" [selected]="d.pin === p.v2">V{{ d.pin }} · {{ d.name }}</option> }
                      <option value="new">+ New datastream</option>
                    </select>
                  }
                </td>
                <td class="opts">
                  @switch (p.mode) {
                    @case ('out') { <label class="check"><input type="checkbox" [checked]="!!p.inv" (change)="setPin(i, { inv: $any($event.target).checked })" /> On = LOW <small class="faint">(most relay boards)</small></label> }
                    @case ('in') {
                      <select class="input" (change)="setPin(i, { pull: $any($event.target).value })" aria-label="Pull resistor">
                        <option value="" [selected]="!p.pull">No pull resistor</option>
                        <option value="up" [selected]="p.pull === 'up'">Pull-up (button to GND)</option>
                        <option value="down" [selected]="p.pull === 'down'">Pull-down (button to 3.3V)</option>
                      </select>
                      <label class="check"><input type="checkbox" [checked]="!!p.inv" (change)="setPin(i, { inv: $any($event.target).checked })" /> Pressed reads LOW</label>
                    }
                    @case ('analog') {
                      <select class="input" (change)="setPin(i, { unit: $any($event.target).value })" aria-label="Unit">
                        <option value="raw" [selected]="(p.unit ?? 'raw') === 'raw'">Raw 0–4095</option>
                        <option value="pct" [selected]="p.unit === 'pct'">Percent 0–100</option>
                        <option value="mv" [selected]="p.unit === 'mv'">Millivolts</option>
                      </select>
                    }
                  }
                  @if (isSensor(p.mode)) {
                    <label class="every">every <input class="input mono" type="number" min="1" max="3600" [value]="p.every ?? 5" (change)="setPin(i, { every: +$any($event.target).value || 5 })" aria-label="Seconds between readings" /> s</label>
                  }
                </td>
                <td><button class="btn ghost sm icon" (click)="removePin(i)" aria-label="Remove pin"><jb-icon name="trash" [size]="14" /></button></td>
              </tr>
              @if (issues()[i].length || chip().notes[p.gpio]) {
                <tr class="msgrow"><td colspan="5">
                  @for (m of issues()[i]; track m) { <span class="msg bad"><jb-icon name="alert" [size]="13" /> {{ m }}</span> }
                  @if (chip().notes[p.gpio]; as n) { <span class="msg">GPIO {{ p.gpio }}: {{ n }}</span> }
                </td></tr>
              }
            } @empty {
              <tr><td colspan="5"><div class="empty"><jb-icon name="cpu" [size]="32" /><h3>No pins set up</h3>
                <p class="text-sm muted">Add a relay, button, sensor… and pick the datastream it uses.</p>
                <button class="btn primary" (click)="addPin()" [disabled]="!isEsp32()">Add the first pin</button></div></td></tr>
            }
          </tbody>
        </table>
      </div>
    </div>`,
  styles: `
    .notice { display: flex; gap: var(--sp-3); align-items: flex-start; margin-bottom: var(--sp-4); border-color: color-mix(in srgb, var(--c-warning) 40%, var(--border)); }
    .notice p { margin: 4px 0 0; }
    .card-title p { margin: 4px 0 0; }
    .board { display: grid; grid-template-columns: repeat(3, minmax(0, 220px)); gap: var(--sp-3); margin: var(--sp-3) 0; }
    .label small { text-transform: none; letter-spacing: 0; font-weight: 400; }
    .io .input { height: 34px; min-width: 120px; }
    .io td { vertical-align: top; }
    .io .mt { margin-top: 6px; }
    .io .opts { display: flex; flex-direction: column; gap: 6px; min-width: 210px; }
    .sub { font-size: 11px; color: var(--text-faint); margin-top: 4px; }
    .check { display: flex; align-items: center; gap: 6px; font-size: var(--fs-sm); cursor: pointer; }
    .check input { accent-color: var(--c-primary); }
    .every { display: flex; align-items: center; gap: 6px; font-size: var(--fs-sm); color: var(--text-muted); }
    .every .input { width: 80px; min-width: 0; }
    .input.bad { border-color: var(--c-danger); box-shadow: 0 0 0 1px var(--c-danger); }
    .msgrow td { padding-top: 0; border-top: 0; }
    .msg { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--text-muted); margin-right: var(--sp-3); }
    .msg.bad, .warn { color: var(--c-warning); }
    .warn { display: flex; align-items: center; gap: 6px; }
    @media (max-width: 860px) { .board { grid-template-columns: 1fr; } }
  `,
})
export class HardwarePanel {
  readonly template = input.required<Template>();
  /** Emits a change to apply to the project draft (the editor keeps undo + save). */
  readonly edit = output<(t: Template) => void>();

  protected readonly modes = IO_MODES;
  protected readonly chips = HARDWARE.filter((h) => h.startsWith('ESP32'));
  protected readonly isDht = isDht;
  protected readonly isSensor = isSensor;

  protected readonly isEsp32 = computed(() => this.template().hardware.startsWith('ESP32'));
  protected readonly chip = computed(() => chipPins(this.template().hardware));
  protected readonly verified = computed(() => pinsVerified(this.template().hardware));
  protected readonly io = computed<IoConfig>(() => this.template().io ?? {});
  protected readonly pins = computed(() => this.io().pins ?? []);

  /** Problems per pin row, shown under it. */
  protected readonly issues = computed(() => {
    const pins = this.pins(), chip = this.chip(), io = this.io(), ds = this.template().datastreams;
    return pins.map((p, i) => {
      const out: string[] = [];
      if (pins.some((q, j) => j !== i && q.gpio === p.gpio)) out.push('GPIO used twice');
      if (this.verified() && !chip.gpios.includes(p.gpio)) out.push(`Not a usable pin on ${this.template().hardware}`);
      if (ioMode(p.mode).output && chip.inputOnly.includes(p.gpio)) out.push('This pin can only read, not drive outputs');
      if (io.led === p.gpio) out.push('Also set as the status LED');
      if (p.mode === 'ds18b20' && NO_DS18B20.includes(this.template().hardware)) out.push(`DS18B20 isn't supported on ${this.template().hardware} yet`);
      if (io.button !== undefined && io.button === p.gpio || io.button === undefined && chip.boot === p.gpio) {
        if (p.mode !== 'in') out.push('Also the setup button');
      }
      if (!ds.some((d) => d.pin === p.v)) out.push(`Datastream V${p.v} doesn't exist`);
      if (pins.some((q, j) => j !== i && (q.v === p.v || q.v2 === p.v))) out.push(`V${p.v} is used by another pin`);
      return out;
    });
  });

  protected hint(m: IoMode) { return ioMode(m).hint; }
  protected dsExists(v: number) { return this.template().datastreams.some((d) => d.pin === v); }

  /* ---------- edits ---------- */
  private change(fn: (io: IoConfig, t: Template) => void) {
    this.edit.emit((t) => {
      t.io = structuredClone(t.io ?? {});
      t.io.pins ??= [];
      fn(t.io, t);
      this.tidyNames(t);
    });
  }

  /** Old automatic names carried a GPIO number that went stale: rename them by purpose ("Button 1"). */
  private tidyNames(t: Template) {
    for (const p of t.io?.pins ?? []) {
      for (const [v, purpose] of [[p.v, p.mode], [p.v2, 'humidity']] as [number | undefined, Purpose][]) {
        const d = t.datastreams.find((x) => x.pin === v);
        if (d && /GPIO/.test(d.name) && AUTO_NAME.test(d.name)) d.name = this.uniqueName(t, BASE[purpose], d);
      }
    }
  }

  protected setChip(hardware: string) { this.edit.emit((t) => (t.hardware = hardware)); }
  protected setBoard(key: 'led' | 'button', value: string) {
    this.change((io) => { if (value === '') delete io[key]; else io[key] = +value; });
  }

  protected addPin() {
    this.change((io, t) => {
      const chip = chipPins(t.hardware);
      const used = new Set([...io.pins!.map((p) => p.gpio), io.led, io.button ?? chip.boot]);
      const gpio = chip.gpios.find((g) => !used.has(g) && !chip.inputOnly.includes(g) && !chip.notes[g]) ?? chip.gpios.find((g) => !used.has(g)) ?? 0;
      const pin: IoPin = { gpio, mode: 'out', v: 0 };
      pin.v = this.newDatastream(t, 'out');
      io.pins!.push(pin);
    });
  }
  protected removePin(i: number) {
    this.change((io, t) => {
      const [p] = io.pins!.splice(i, 1);
      this.dropIfUnused(t, p.v);
      this.dropIfUnused(t, p.v2);
    });
  }
  protected setPin(i: number, patch: Partial<IoPin>) { this.change((io) => Object.assign(io.pins![i], patch)); }

  /**
   * New mode. The row's datastream is reused: a name this tab made is updated to the new
   * use ("Output 1" → "Button 1"); one you named yourself is kept if it fits, else a new one is made.
   */
  protected setMode(i: number, mode: IoMode) {
    this.change((io, t) => {
      const p = io.pins![i];
      const fresh: IoPin = { gpio: p.gpio, mode, v: p.v, label: p.label };
      if (mode === 'in') { fresh.pull = 'up'; fresh.inv = true; }
      if (isSensor(mode)) fresh.every = isDht(mode) ? 10 : 5;
      io.pins![i] = fresh;
      fresh.v = this.reuseOrNew(t, io, i, p.v, mode);
      if (isDht(mode)) fresh.v2 = this.reuseOrNew(t, io, i, p.v2, 'humidity');
      else this.dropIfUnused(t, p.v2);
    });
  }

  protected setDs(i: number, key: 'v' | 'v2', value: string) {
    this.change((io, t) => {
      const p = io.pins![i];
      if (value === '') { delete p[key]; return; }
      p[key] = value === 'new' ? this.newDatastream(t, key === 'v2' ? 'humidity' : p.mode) : +value;
    });
  }

  private fits(d: Datastream, mode: IoMode): boolean {
    const want = ioMode(mode).ds;
    const numeric = (x: string) => x === 'int' || x === 'double';
    const typeOk = want.dataType === 'bool' ? d.dataType === 'bool' || d.dataType === 'int' : numeric(d.dataType);
    return typeOk && (!want.writable || !!d.writable);
  }

  private spec(purpose: Purpose) {
    return purpose === 'humidity'
      ? { dataType: 'double' as const, min: 0, max: 100, unit: '%', decimals: 1, writable: false }
      : ioMode(purpose).ds;
  }

  /** "Button 1", "Button 2"…: the first number no other datastream uses. */
  private uniqueName(t: Template, base: string, self?: Datastream) {
    const taken = new Set(t.datastreams.filter((d) => d !== self).map((d) => d.name));
    let n = 1; while (taken.has(`${base} ${n}`)) n++;
    return `${base} ${n}`;
  }

  /** Is V`v` used by another pin row (than row `except`) or by a dashboard widget? */
  private inUse(t: Template, v: number, except = -1) {
    return (t.io?.pins ?? []).some((q, j) => j !== except && (q.v === v || q.v2 === v))
      || t.widgets.some((w) => w.pin === v || (w.pins ?? []).includes(v));
  }

  private reuseOrNew(t: Template, io: IoConfig, row: number, v: number | undefined, purpose: Purpose): number {
    const d = t.datastreams.find((x) => x.pin === v);
    const sharedWithPins = d && io.pins!.some((q, j) => j !== row && (q.v === d.pin || q.v2 === d.pin));
    if (d && !sharedWithPins && AUTO_NAME.test(d.name)) {
      const base = BASE[purpose];
      if (!d.name.startsWith(base + ' ') || /GPIO/.test(d.name)) d.name = this.uniqueName(t, base, d);
      Object.assign(d, this.spec(purpose));
      return d.pin;
    }
    if (d && purpose !== 'humidity' && this.fits(d, purpose)) return d.pin;
    return this.newDatastream(t, purpose);
  }

  /** Removes a datastream this tab made when nothing else uses it any more. */
  private dropIfUnused(t: Template, v: number | undefined) {
    if (v === undefined || this.inUse(t, v)) return;
    const i = t.datastreams.findIndex((d) => d.pin === v && AUTO_NAME.test(d.name));
    if (i >= 0) t.datastreams.splice(i, 1);
  }

  /** Adds a datastream suited to the use on the first free virtual pin; returns that pin. */
  private newDatastream(t: Template, purpose: Purpose): number {
    const used = new Set(t.datastreams.map((d) => d.pin));
    let pin = 0; while (used.has(pin)) pin++;
    t.datastreams.push({ pin, name: this.uniqueName(t, BASE[purpose]), ...this.spec(purpose), color: COLORS[pin % COLORS.length] });
    return pin;
  }
}
