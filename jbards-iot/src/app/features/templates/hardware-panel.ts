import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { PRO_MODULES, WEBAPI_LIMIT } from '../../core/plans';
import { IotStore } from '../../core/services/iot-store';
import { Datastream, HARDWARE, IoConfig, IoMode, IoModule, IoPin, Template, WIDGET_CATALOG, WidgetType } from '../../core/models';
import { IO_MODES, UNO_MODULES, UNO_PWM, UNO_R4, boardLayout, chipPins, ioMode, isDht, isSensor, pinCaps, pinsVerified } from '../../core/esp32-pins';
import { ModuleDef, cameraBoard, hex2, moduleColor, moduleDef, moduleGpios, moduleName, moduleSpec, nextModuleId } from '../../core/modules-catalog';
import { Icon } from '../../shared/icon';
import { findSlot } from '../widgets/dashboard-grid';
import { BoardView, PinUse } from './board-view';
import { addDatastream, dropDsIfUnused } from './ds-util';
import { ModuleCard, PinOption } from './module-card';
import { ModulePicker } from './module-picker';

/** The dashboard widget that fits each pin use. */
const CONTROL_FOR: Record<IoMode, WidgetType> = {
  out: 'switch', in: 'led', analog: 'gauge', pwm: 'slider', servo: 'slider', dht11: 'gauge', dht22: 'gauge', ds18b20: 'gauge',
};

const COLORS = ['#ff5b1f', '#3d7bf7', '#2fb36f', '#f0b429', '#e5484d', '#8e6cf0', '#14b8a6', '#a3a098'];
const BUS_COLOR = { i2c: '#60a5fa', spi: '#a5b4fc' };

/** What a pin can be used for in the board view's side panel: a pin mode or the status LED (modules open the catalog). */
type Kind = IoMode | 'led';
const KINDS: { kind: Kind; label: string; hint: string; color: string; group: string }[] = [
  { kind: 'out', label: 'Output', hint: 'Relay, LED, buzzer', color: '#ff5b1f', group: 'Basic' },
  { kind: 'in', label: 'Input', hint: 'Button, switch, PIR', color: '#a78bfa', group: 'Basic' },
  { kind: 'analog', label: 'Analog input', hint: 'Potentiometer, soil, light', color: '#34d399', group: 'Basic' },
  { kind: 'pwm', label: 'Dimmer (PWM)', hint: 'LED brightness, fan speed', color: '#fbbf24', group: 'Basic' },
  { kind: 'servo', label: 'Servo', hint: 'Angle 0–180°', color: '#fb923c', group: 'Basic' },
  { kind: 'dht22', label: 'DHT22', hint: 'Temperature + humidity', color: '#f472b6', group: 'Sensors' },
  { kind: 'dht11', label: 'DHT11', hint: 'Temperature + humidity', color: '#f472b6', group: 'Sensors' },
  { kind: 'ds18b20', label: 'DS18B20', hint: 'Waterproof temperature', color: '#f472b6', group: 'Sensors' },
  { kind: 'led', label: 'Status LED', hint: 'Blinks while connecting', color: '#cbd5e1', group: 'Board' },
];
const KIND = Object.fromEntries(KINDS.map((k) => [k.kind, k])) as Record<Kind, (typeof KINDS)[number]>;
const GROUPS = ['Basic', 'Sensors', 'Board'];
const DRIVES: Kind[] = ['out', 'pwm', 'servo', 'dht11', 'dht22', 'ds18b20', 'led'];

type Purpose = IoMode | 'humidity';
/** Chips the firmware is built without DS18B20 support for (OneWire library limitation). */
const NO_DS18B20 = ['ESP32-C5', 'ESP32-C6', 'ESP32-C61'];
const BASE: Record<Purpose, string> = {
  out: 'Output', in: 'Button', analog: 'Analog', pwm: 'Dimmer', servo: 'Servo',
  dht11: 'Temperature', dht22: 'Temperature', ds18b20: 'Temperature', humidity: 'Humidity',
};
/** Names this tab made itself (incl. older "GPIO 14 output" / "Input (GPIO 22)"): safe to rename or remove. */
const AUTO_NAME = /^(?:(?:Output|Input|Button|Analog|Dimmer|Servo|Temperature|Humidity)(?: \d+)?(?: \(GPIO \d+\))?|GPIO \d+ output)$/;

/** A module's use of one GPIO. */
interface ModUse { m: IoModule; index: number; role: string; shared: boolean; }

/**
 * "Hardware" tab of a project: what is wired to each GPIO (board drawing or table), shared buses, and add-on modules.
 * Boards running the JBards universal firmware download this setup and apply it (no code, no reflash).
 */
@Component({
  selector: 'jb-hardware-panel',
  imports: [Icon, NgTemplateOutlet, BoardView, ModuleCard, ModulePicker],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let t = template();
    @if (!isEsp32()) {
      <div class="card notice"><jb-icon name="alert" [size]="18" />
        <div><b>Pin setup needs an ESP32 or an Arduino UNO R4 WiFi running the JBards firmware.</b>
          <p class="text-sm muted">This project is set to {{ t.hardware }}. Pick your board below to use it; boards with your own code keep working as they are.</p></div></div>
    }
    @if (missingControls().length) {
      <div class="card notice ctl"><jb-icon name="grid" [size]="18" />
        <div><b>Nothing on the dashboard uses {{ missingLabel() }} yet.</b>
          <p class="text-sm muted">Add matching widgets in one click: a Switch for an output, a Gauge for a sensor, a Terminal for a console…</p></div>
        <button class="btn primary sm" (click)="addControls()"><jb-icon name="plus" [size]="14" /> Add dashboard controls</button>
      </div>
    }

    <ng-template #dsTpl let-p let-i="i">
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
    </ng-template>
    <ng-template #optsTpl let-p let-i="i">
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
    </ng-template>

    <div class="card">
      <div class="card-title">
        <div><h3><jb-icon name="cpu" [size]="16" /> Pins</h3>
          <p class="text-sm muted">What is wired to each pin. Boards running the JBards firmware pick up changes within seconds after you save (they restart once to apply them).</p></div>
        <div class="titlebtns">
          <div class="seg" role="tablist" aria-label="Pin view">
            <button type="button" role="tab" [class.on]="view() === 'board'" [attr.aria-selected]="view() === 'board'" (click)="view.set('board')">Board view</button>
            <button type="button" role="tab" [class.on]="view() === 'table'" [attr.aria-selected]="view() === 'table'" (click)="view.set('table')">Table view</button>
          </div>
          @if (view() === 'table') { <button class="btn primary sm" (click)="addPin()" [disabled]="!isEsp32()"><jb-icon name="plus" [size]="14" /> Add pin</button> }
        </div>
      </div>

      <div class="board">
        <label class="field"><span class="label">Board chip</span>
          <select class="input" (change)="setChip($any($event.target).value)" aria-label="Board chip">
            @if (!isEsp32()) { <option selected disabled>Choose…</option> }
            @for (h of chips; track h) { <option [value]="h" [selected]="h === t.hardware">{{ h }}</option> }
          </select></label>
        @if (!isUno()) {
        <label class="field"><span class="label">Status LED <small class="faint">(blinks while connecting)</small></span>
          <select class="input" (change)="setBoard('led', $any($event.target).value)" aria-label="Status LED">
            <option value="" [selected]="io().led === undefined">None</option>
            @for (g of chip().gpios; track g) { <option [value]="g" [selected]="io().led === g">{{ gpioLabel(g) }}</option> }
          </select></label>
        @if (t.hardware === 'ESP32-CAM') {
          <p class="text-sm muted">ESP32-CAM has no setup button (IO0 is the camera clock). The setup hotspot opens by itself when the saved WiFi stops working.</p>
        } @else {
        <label class="field"><span class="label">Setup button <small class="faint">(hold 5 s for WiFi setup)</small></span>
          <select class="input" (change)="setBoard('button', $any($event.target).value)" aria-label="Setup button">
            @for (g of chip().gpios; track g) { <option [value]="g" [selected]="(io().button ?? chip().boot) === g">GPIO {{ g }}{{ g === chip().boot ? ' (BOOT)' : '' }}</option> }
          </select></label>
        }
        } @else {
          <p class="text-sm muted">UNO R4 WiFi light firmware: pins, Logic (up to 16 rules) and the LCD, OLED, HC-SR04 and buzzer modules.
            Pin names are the ones printed on the board (D2–D13, A0–A5).</p>
          @if (unoSize() > 4000) { <p class="text-sm warn"><jb-icon name="alert" [size]="14" /> This setup is big for the UNO R4's memory ({{ unoSize() }} of 4000 letters): remove some rules or long texts.</p> }
        }
      </div>
      @if (isEsp32() && !verified()) { <p class="text-sm warn"><jb-icon name="alert" [size]="14" /> Check your board's pinout: JBards IoT doesn't know which {{ t.hardware }} pins are reserved yet.</p> }

      @if (view() === 'board' && isEsp32()) {
        <div class="visual">
          <div>
            <p class="text-sm muted boardname">Board: <b>{{ layout().name }}</b></p>
            <jb-board-view [layout]="layout()" [chip]="chip()" [hardware]="t.hardware" [uses]="uses()" [selected]="selected()" (pick)="selected.set($event)" />
            <div class="legend">
              @for (k of legend; track k.label) { <span><i [style.background]="k.color"></i>{{ k.label }}</span> }
              <span><b class="bang">!</b> boot pin, take care</span>
            </div>
            @if (offBoard().length) {
              <p class="text-sm warn"><jb-icon name="alert" [size]="14" /> {{ offBoard().join(', ') }} {{ offBoard().length === 1 ? "isn't" : "aren't" }} {{ isUno() ? 'on the UNO R4 (left from the old board): pick a D or A pin for them in Table view.' : 'on this board drawing: see Table view.' }}</p>
            }
          </div>

          <aside class="side" aria-live="polite">
            @if (selected(); as g) {
              <div class="pinhead"><h3>GPIO {{ g }}</h3>@if (boardLabel(g); as bl) { <span class="lbl mono">{{ bl }}</span> }</div>
              @if (capsOf(g).length) { <div class="chips">@for (c of capsOf(g); track c) { <span class="chip mono">{{ c }}</span> }</div> }
              @for (n of notesOf(g); track n.text) { <div class="pnote" [class.warn]="n.warn"><jb-icon [name]="n.warn ? 'alert' : 'info'" [size]="13" /> <span>{{ n.text }}</span></div> }

              @if (rowOf(g); as row) {
                <div class="current">
                  <div class="k">CONNECTED</div>
                  <div class="v"><span class="dot" [style.background]="KIND[row.p.mode].color"></span>{{ modeLabel(row.p.mode) }}</div>
                  <label class="sub-field">Datastream<ng-container *ngTemplateOutlet="dsTpl; context: { $implicit: row.p, i: row.i }" /></label>
                  <div class="opts-col"><ng-container *ngTemplateOutlet="optsTpl; context: { $implicit: row.p, i: row.i }" /></div>
                  @for (m of issues()[row.i]; track m) { <p class="msg bad"><jb-icon name="alert" [size]="13" /> {{ m }}</p> }
                  <button class="btn ghost sm danger" (click)="freePin(g)"><jb-icon name="trash" [size]="14" /> Free this pin</button>
                </div>
              }
              @if (busAt(g); as bus) {
                <div class="current">
                  <div class="k">SHARED {{ bus.kind.toUpperCase() }} BUS · {{ bus.role }}</div>
                  <p class="text-sm muted">{{ bus.users.length ? 'Used by ' + bus.users.join(', ') : 'No module uses this bus yet' }}. Many modules can share it{{ bus.kind === 'i2c' ? ', each at its own address' : ', each with its own CS pin' }}.</p>
                </div>
              }
              @for (u of ownModulesAt(g); track u.m.id) {
                <div class="current">
                  <div class="k">CONNECTED</div>
                  <div class="v"><span class="dot" [style.background]="moduleColor(u.m)"></span>{{ moduleName(u.m) }} · {{ u.role }}</div>
                  <p class="text-sm muted">{{ defOf(u.m).label }}. Settings are under <b>Modules</b> below.</p>
                  <button class="btn ghost sm danger" (click)="removeModule(u.index)"><jb-icon name="trash" [size]="14" /> Remove the module</button>
                </div>
              }
              @if (io().led === g) {
                <div class="current">
                  <div class="k">CONNECTED</div>
                  <div class="v"><span class="dot" [style.background]="KIND.led.color"></span>Status LED</div>
                  <button class="btn ghost sm danger" (click)="freePin(g)"><jb-icon name="trash" [size]="14" /> Free this pin</button>
                </div>
              }

              <div class="choose">
                <div class="grp">{{ isUsed(g) ? 'CHANGE TO' : 'USE THIS PIN FOR' }}</div>
                @for (grp of groups; track grp) {
                  <div class="grp sub">{{ grp.toUpperCase() }}</div>
                  <div class="kinds">
                    @for (k of kindsIn(grp); track k.kind) {
                      @let why = blocked(g, k.kind);
                      <button type="button" class="kind" [class.sel]="currentKind(g) === k.kind" [style.--c]="k.color" [disabled]="!!why"
                              [title]="why || k.hint" (click)="assign(g, k.kind)">
                        {{ k.label }}<small>{{ why || k.hint }}</small>
                      </button>
                    }
                  </div>
                }
                <div class="grp sub">MODULES</div>
                @let mwhy = moduleBlocked(g);
                <button type="button" class="kind wide" [style.--c]="'#60a5fa'" [disabled]="!!mwhy" (click)="openPicker(g)">
                  Add a module on this pin…<small>{{ mwhy || 'Display, sensor, GPS, RFID, MP3, GSM, LoRa, custom UART / I2C / SPI…' }}</small>
                </button>
              </div>
            } @else {
              <div class="pick"><jb-icon name="cpu" [size]="28" /><b>Click a pin on the board</b>
                <p class="text-sm muted">Choose what's connected to it: a relay, button, sensor, or a module like a display, GPS or GSM.</p></div>
            }
          </aside>
        </div>
      } @else {
        <div class="table-wrap">
          <table class="table io">
            <thead><tr><th>GPIO</th><th>Used for</th><th>Datastream</th><th>Options</th><th></th></tr></thead>
            <tbody>
              @for (p of pins(); track $index; let i = $index) {
                <tr>
                  <td><select class="input mono" (change)="setPin(i, { gpio: +$any($event.target).value })" aria-label="GPIO" [class.bad]="issues()[i].length">
                    @if (!chip().gpios.includes(p.gpio)) { <option [value]="p.gpio" selected>GPIO {{ p.gpio }}</option> }
                    @for (g of chip().gpios; track g) { <option [value]="g" [selected]="g === p.gpio">{{ gpioLabel(g) }}</option> }
                  </select></td>
                  <td><select class="input" (change)="setMode(i, $any($event.target).value)" aria-label="Used for">
                    @for (m of modes; track m.mode) { <option [value]="m.mode" [selected]="m.mode === p.mode">{{ m.label }}</option> }
                  </select><div class="sub">{{ hint(p.mode) }}</div></td>
                  <td><ng-container *ngTemplateOutlet="dsTpl; context: { $implicit: p, i }" /></td>
                  <td class="opts"><ng-container *ngTemplateOutlet="optsTpl; context: { $implicit: p, i }" /></td>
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
      }
    </div>

    <!-- Modules -->
    <div class="card">
      <div class="card-title">
        <div><h3><jb-icon name="layers" [size]="16" /> Modules <span class="count">{{ modules().length }}</span></h3>
          <p class="text-sm muted">Displays, sensors, serial devices, radios, or any custom UART / I2C / SPI module. Use them in the <b>Logic</b> tab.</p></div>
        <div class="titlebtns"><button class="btn primary sm" (click)="openPicker(null)" [disabled]="!isEsp32()"><jb-icon name="plus" [size]="14" /> Add module</button></div>
      </div>

      @if (usesI2c() || usesSpi()) {
        <div class="buses">
          @if (usesI2c()) {
            <div class="bus" [style.--c]="busColor.i2c">
              <b>I2C bus</b><small>{{ busUsers('i2c').join(', ') }}</small>
              <label class="field"><span class="label">SDA</span><select class="input mono" (change)="setBus('i2c', 'sda', $any($event.target).value)" aria-label="I2C SDA">
                @for (o of busPinOptions(true); track o.g) { <option [value]="o.g" [selected]="io().i2c?.sda === o.g">{{ o.label }}</option> }</select></label>
              <label class="field"><span class="label">SCL</span><select class="input mono" (change)="setBus('i2c', 'scl', $any($event.target).value)" aria-label="I2C SCL">
                @for (o of busPinOptions(true); track o.g) { <option [value]="o.g" [selected]="io().i2c?.scl === o.g">{{ o.label }}</option> }</select></label>
              <label class="field"><span class="label">Speed</span><select class="input mono" (change)="setBus('i2c', 'khz', $any($event.target).value)" aria-label="I2C speed">
                <option value="100" [selected]="(io().i2c?.khz ?? 100) === 100">100 kHz (safe)</option><option value="400" [selected]="io().i2c?.khz === 400">400 kHz (fast)</option></select></label>
            </div>
          }
          @if (usesSpi()) {
            <div class="bus" [style.--c]="busColor.spi">
              <b>SPI bus</b><small>{{ busUsers('spi').join(', ') }}</small>
              <label class="field"><span class="label">SCK</span><select class="input mono" (change)="setBus('spi', 'sck', $any($event.target).value)" aria-label="SPI SCK">
                @for (o of busPinOptions(true); track o.g) { <option [value]="o.g" [selected]="io().spi?.sck === o.g">{{ o.label }}</option> }</select></label>
              <label class="field"><span class="label">MISO</span><select class="input mono" (change)="setBus('spi', 'miso', $any($event.target).value)" aria-label="SPI MISO">
                @for (o of busPinOptions(false); track o.g) { <option [value]="o.g" [selected]="io().spi?.miso === o.g">{{ o.label }}</option> }</select></label>
              <label class="field"><span class="label">MOSI</span><select class="input mono" (change)="setBus('spi', 'mosi', $any($event.target).value)" aria-label="SPI MOSI">
                @for (o of busPinOptions(true); track o.g) { <option [value]="o.g" [selected]="io().spi?.mosi === o.g">{{ o.label }}</option> }</select></label>
            </div>
          }
        </div>
        @for (msg of busIssues(); track msg) { <p class="msg bad"><jb-icon name="alert" [size]="13" /> {{ msg }}</p> }
      }

      @for (m of modules(); track m.id; let mi = $index) {
        <jb-module-card [module]="m" [template]="t" [pinOptions]="pinOptions()" [issues]="moduleIssues()[mi]" [startOpen]="m.id === justAdded()"
                        (edit)="editModule(mi, $event)" (remove)="removeModule(mi)" />
      } @empty {
        <p class="text-sm faint">No modules yet. Click <b>Add module</b>, or click a pin on the board and pick <b>Add a module on this pin</b>.</p>
      }
    </div>

    @if (wiring().length) {
      <div class="card">
        <div class="card-title"><div><h3><jb-icon name="workflow" [size]="16" /> How to wire it</h3>
          <p class="text-sm muted">Made from your pins and modules.</p></div></div>
        <div class="wiring">
          @for (w of wiring(); track w.title) {
            <div><h4><span class="dot" [style.background]="w.color"></span>{{ w.title }}</h4>
              <ul>@for (l of w.lines; track l) { <li>{{ l }}</li> }</ul></div>
          }
        </div>
      </div>
    }

    @if (picker(); as p) {
      <jb-module-picker [forPin]="p.pin" [blocked]="pickerBlocked" (pick)="addModule($event, p.pin)" (close)="picker.set(null)" />
    }`,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--sp-4); }
    .notice { display: flex; gap: var(--sp-3); align-items: flex-start; border-color: color-mix(in srgb, var(--c-warning) 40%, var(--border)); }
    .notice p { margin: 4px 0 0; }
    .notice.ctl { align-items: center; border-color: color-mix(in srgb, var(--c-primary) 40%, var(--border)); }
    .notice.ctl > div { flex: 1; }
    .card-title p { margin: 4px 0 0; }
    .count { font: 600 11px var(--font-mono); color: var(--text-faint); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 0 7px; margin-left: 4px; }
    .titlebtns { display: flex; gap: var(--sp-2); align-items: center; flex-wrap: wrap; justify-content: flex-end; }
    .seg { display: inline-flex; border: 1px solid var(--border-strong); border-radius: var(--radius-md); overflow: hidden; }
    .seg button { border: 0; background: transparent; color: var(--text-muted); padding: 6px 12px; font: 500 13px var(--font-body); cursor: pointer; }
    .seg button.on { background: color-mix(in srgb, var(--c-primary) 16%, transparent); color: var(--text); }
    .board { display: grid; grid-template-columns: repeat(3, minmax(0, 220px)); gap: var(--sp-3); margin: var(--sp-3) 0; }
    .label small { text-transform: none; letter-spacing: 0; font-weight: 400; }
    .io .input { height: 34px; min-width: 120px; }
    .io td { vertical-align: top; }
    .mt { margin-top: 6px; }
    .io .opts { display: flex; flex-direction: column; gap: 6px; min-width: 210px; }
    .sub { font-size: 11px; color: var(--text-faint); margin-top: 4px; }
    .check { display: flex; align-items: center; gap: 6px; font-size: var(--fs-sm); cursor: pointer; }
    .check input { accent-color: var(--c-primary); }
    .every { display: flex; align-items: center; gap: 6px; font-size: var(--fs-sm); color: var(--text-muted); }
    .every .input { width: 80px; min-width: 0; }
    .input.bad { border-color: var(--c-danger); box-shadow: 0 0 0 1px var(--c-danger); }
    .msgrow td { padding-top: 0; border-top: 0; }
    .msg { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--text-muted); margin: 0 var(--sp-3) 0 0; }
    .msg.bad, .warn { color: var(--c-warning); }
    .warn { display: flex; align-items: center; gap: 6px; }

    .visual { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: var(--sp-4); align-items: start; }
    .boardname { margin: 0 0 var(--sp-2); }
    .legend { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: var(--sp-2); font-size: 12px; color: var(--text-muted); }
    .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
    .bang { color: #fbbf24; margin-right: 4px; }
    .side { position: sticky; top: var(--sp-4); display: flex; flex-direction: column; gap: var(--sp-3); padding: var(--sp-3); border: 1px solid var(--border);
      border-radius: var(--r-lg); background: var(--bg-elev); max-height: calc(100vh - 2 * var(--sp-4)); overflow-y: auto; }
    .pinhead { display: flex; align-items: baseline; gap: var(--sp-2); }
    .pinhead h3 { margin: 0; font-size: 20px; }
    .lbl { font-size: 12px; color: var(--text-muted); border: 1px solid var(--border-strong); padding: 1px 8px; border-radius: var(--radius-sm); }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: var(--radius-sm); background: var(--surface-hover); color: var(--text-muted); border: 1px solid var(--border); }
    .pnote { display: flex; gap: 6px; align-items: flex-start; font-size: 12.5px; color: var(--text-muted); padding: 6px 8px; border-radius: var(--radius-md); background: var(--surface); }
    .pnote.warn { color: var(--c-warning); background: color-mix(in srgb, var(--c-warning) 8%, transparent); }
    .current { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: var(--radius-lg); background: var(--surface); border: 1px solid var(--border); }
    .current p { margin: 0; }
    .current .k, .grp { font: 700 10px var(--font-mono); letter-spacing: .14em; color: var(--text-faint); }
    .current .v { display: flex; align-items: center; gap: 8px; font-weight: 600; }
    .current .input { height: 34px; width: 100%; }
    .current .btn { align-self: flex-start; }
    .sub-field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--text-muted); }
    .opts-col { display: flex; flex-direction: column; gap: 6px; }
    .danger { color: var(--c-danger); }
    .dot { width: 10px; height: 10px; border-radius: 50%; flex: none; display: inline-block; }
    .choose { display: flex; flex-direction: column; gap: 6px; }
    .grp.sub { margin-top: 4px; font-size: 9.5px; }
    .kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    .kind { text-align: left; border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: var(--radius-md); padding: 7px 9px; cursor: pointer;
      font: 500 13px var(--font-body); box-shadow: inset 3px 0 0 var(--c); display: flex; flex-direction: column; gap: 2px; }
    .kind:hover:not(:disabled) { background: var(--surface-hover); }
    .kind small { color: var(--text-faint); font-size: 11px; line-height: 1.25; }
    .kind.sel { border-color: var(--c); background: color-mix(in srgb, var(--c) 12%, var(--surface)); }
    .kind:disabled { opacity: .5; cursor: not-allowed; }
    .kind:disabled small { color: var(--c-warning); }
    .pick { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 6px; padding: var(--sp-6) var(--sp-3); color: var(--text-muted); }
    .pick p { margin: 0; }

    .buses { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: var(--sp-3); margin-top: var(--sp-3); }
    .bus { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px 10px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-lg); box-shadow: inset 3px 0 0 var(--c); }
    .bus > b { grid-column: 1 / -1; font-size: 13px; }
    .bus > small { grid-column: 1 / -1; color: var(--text-faint); font-size: 11.5px; margin-top: -4px; }
    .bus .input { height: 32px; }
    .wiring { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: var(--sp-4); margin-top: var(--sp-2); }
    .wiring h4 { margin: 0 0 6px; display: flex; align-items: center; gap: 8px; font-size: 14px; }
    .wiring ul { margin: 0; padding-left: 18px; color: var(--text-muted); font-size: var(--fs-sm); display: flex; flex-direction: column; gap: 3px; }

    @media (max-width: 1100px) { .visual { grid-template-columns: 1fr; } .side { position: static; max-height: none; } }
    @media (max-width: 860px) { .board { grid-template-columns: 1fr; } }
  `,
})
export class HardwarePanel {
  readonly template = input.required<Template>();
  /** Emits a change to apply to the project draft (the editor keeps undo + save). */
  readonly edit = output<(t: Template) => void>();

  protected readonly modes = IO_MODES;
  protected readonly chips = HARDWARE.filter((h) => h.startsWith('ESP32') || h === UNO_R4);
  protected readonly isDht = isDht;
  protected readonly isSensor = isSensor;
  protected readonly KIND = KIND;
  protected readonly groups = GROUPS;
  protected readonly busColor = BUS_COLOR;
  protected readonly moduleColor = moduleColor;
  protected readonly moduleName = moduleName;
  protected readonly legend = [
    { label: 'Output', color: KIND.out.color }, { label: 'Input', color: KIND.in.color }, { label: 'Analog', color: KIND.analog.color },
    { label: 'Dimmer', color: KIND.pwm.color }, { label: 'Servo', color: KIND.servo.color }, { label: 'Sensors', color: KIND.dht22.color },
    { label: 'I2C bus', color: BUS_COLOR.i2c }, { label: 'SPI bus', color: BUS_COLOR.spi }, { label: 'Status LED', color: KIND.led.color },
  ];

  protected readonly view = signal<'board' | 'table'>('board');
  protected readonly selected = signal<number | null>(null);
  protected readonly picker = signal<{ pin: number | null } | null>(null);
  protected readonly justAdded = signal<string | null>(null);

  /** Boards that run a JBards firmware (ESP32 family, and the UNO R4 WiFi light firmware). */
  protected readonly isEsp32 = computed(() => this.template().hardware.startsWith('ESP32') || this.isUno());
  protected readonly isUno = computed(() => this.template().hardware === UNO_R4);
  /** Size of the setup the UNO R4 downloads (its 32 KB of RAM must hold it while it reads it). */
  protected readonly unoSize = computed(() => (this.isUno() ? JSON.stringify(this.io()).length : 0));
  protected readonly chip = computed(() => chipPins(this.template().hardware));
  protected readonly layout = computed(() => boardLayout(this.template().hardware));
  protected readonly verified = computed(() => pinsVerified(this.template().hardware));
  protected readonly io = computed<IoConfig>(() => this.template().io ?? {});
  protected readonly pins = computed(() => this.io().pins ?? []);
  protected readonly modules = computed(() => this.io().modules ?? []);
  protected readonly usesI2c = computed(() => this.modules().some((m) => moduleDef(m.type).bus === 'i2c'));
  protected readonly usesSpi = computed(() => this.modules().some((m) => moduleDef(m.type).bus === 'spi'));
  private readonly usbPins = computed(() => new Set([...this.layout().left, ...this.layout().right].filter((s) => s.usb).map((s) => s.g!)));

  /** Every GPIO modules use, with the module(s) and role. Bus pins list every module on the bus. */
  private readonly modUses = computed(() => {
    const map = new Map<number, ModUse[]>();
    const io = this.io();
    this.modules().forEach((m, index) => {
      for (const u of moduleGpios(io, m)) {
        const list = map.get(u.gpio) ?? [];
        list.push({ m, index, role: u.role, shared: u.shared });
        map.set(u.gpio, list);
      }
    });
    return map;
  });

  /** What each GPIO is used for, as drawn on the board. */
  protected readonly uses = computed(() => {
    const t = this.template();
    const map = new Map<number, PinUse>();
    const io = this.io();
    if (io.led !== undefined && !this.isUno()) map.set(io.led, { label: 'Status LED', color: KIND.led.color });   // the UNO firmware has no status LED
    if (this.usesI2c() && io.i2c) {
      map.set(io.i2c.sda, { label: 'I2C SDA', color: BUS_COLOR.i2c });
      map.set(io.i2c.scl, { label: 'I2C SCL', color: BUS_COLOR.i2c });
    }
    if (this.usesSpi() && io.spi) {
      map.set(io.spi.sck, { label: 'SPI SCK', color: BUS_COLOR.spi });
      map.set(io.spi.miso, { label: 'SPI MISO', color: BUS_COLOR.spi });
      map.set(io.spi.mosi, { label: 'SPI MOSI', color: BUS_COLOR.spi });
    }
    for (const [g, list] of this.modUses()) {
      const own = list.find((u) => !u.shared);
      if (own) map.set(g, { label: `${moduleName(own.m)} ${own.role}`, color: moduleColor(own.m) });
    }
    for (const p of this.pins()) {
      const name = t.datastreams.find((d) => d.pin === p.v)?.name ?? ioMode(p.mode).label;
      map.set(p.gpio, { label: name.length > 20 ? name.slice(0, 19) + '…' : name, color: KIND[p.mode].color });
    }
    return map;
  });

  /** Configured GPIOs that the board drawing doesn't show (e.g. GPIO 0 on a DevKit V1). */
  protected readonly offBoard = computed(() => {
    const shown = new Set([...this.layout().left, ...this.layout().right].map((s) => s.g));
    // A camera's own pins sit under the camera, not on the header.
    const cam = new Set(this.modules().filter((m) => m.type === 'camera').flatMap((m) => cameraBoard(m).gpios));
    return [...this.uses().keys()].filter((g) => !shown.has(g) && !cam.has(g)).sort((a, b) => a - b).map((g) => 'GPIO ' + g);
  });

  /** Pin lists for module settings: every GPIO, with what already uses it. */
  protected readonly pinOptions = computed<PinOption[]>(() => this.chip().gpios.map((g) => ({ g, label: this.gpioLabel(g) })));
  protected busPinOptions(drives: boolean) { return this.pinOptions().filter((o) => !drives || !this.chip().inputOnly.includes(o.g)); }

  /** Problems per pin row, shown under it. */
  protected readonly issues = computed(() => {
    const pins = this.pins(), chip = this.chip(), io = this.io(), ds = this.template().datastreams, mods = this.modUses();
    return pins.map((p, i) => {
      const out: string[] = [];
      if (pins.some((q, j) => j !== i && q.gpio === p.gpio)) out.push('GPIO used twice');
      if (this.verified() && !chip.gpios.includes(p.gpio)) out.push(`Not a usable pin on ${this.template().hardware}`);
      if (p.mode === 'analog' && chip.adc1 && !chip.adc1.includes(p.gpio)) out.push(this.isUno() ? 'Analog works on A0–A5 only' : `Can't read analog while WiFi is on: use ${chip.adc1Label}`);
      if (this.isUno() && p.mode === 'pwm' && !UNO_PWM.includes(p.gpio)) out.push('Dimming works on D3, D5, D6, D9, D10, D11 (marked ~)');
      if (this.isUno() && p.mode === 'in' && p.pull === 'down') out.push('The UNO R4 has no pull-down: use pull-up (button to GND)');
      if (ioMode(p.mode).output && chip.inputOnly.includes(p.gpio)) out.push('This pin can only read, not drive outputs');
      if (io.led === p.gpio) out.push('Also set as the status LED');
      const mu = mods.get(p.gpio);
      if (mu) out.push(`Also used by ${mu.map((u) => `${moduleName(u.m)} (${u.role})`).join(', ')}`);
      if (p.mode === 'ds18b20' && NO_DS18B20.includes(this.template().hardware)) out.push(`DS18B20 isn't supported on ${this.template().hardware} yet`);
      if (!this.isUno() && (io.button !== undefined && io.button === p.gpio || io.button === undefined && chip.boot === p.gpio)) {
        if (p.mode !== 'in') out.push('Also the setup button');
      }
      if (!ds.some((d) => d.pin === p.v)) out.push(`Datastream V${p.v} doesn't exist`);
      if (pins.some((q, j) => j !== i && (q.v === p.v || q.v2 === p.v))) out.push(`V${p.v} is used by another pin`);
      return out;
    });
  });

  /** Problems with the shared buses. */
  protected readonly busIssues = computed(() => {
    const io = this.io(), chip = this.chip(), out: string[] = [];
    const check = (name: string, pins: [string, number | undefined, boolean][]) => {
      const gs = pins.map((p) => p[1]).filter((g): g is number => g !== undefined && g >= 0);
      if (new Set(gs).size < gs.length) out.push(`${name}: two bus pins are the same GPIO`);
      for (const [role, g, drives] of pins) {
        if (g === undefined || g < 0) { out.push(`${name}: pick the ${role} pin`); continue; }
        if (drives && chip.inputOnly.includes(g)) out.push(`${name} ${role}: GPIO ${g} can only read`);
        if (this.pins().some((p) => p.gpio === g)) out.push(`${name} ${role}: GPIO ${g} is also set up as a pin`);
        if (io.led === g) out.push(`${name} ${role}: GPIO ${g} is also the status LED`);
        if (this.usbPins().has(g)) out.push(`${name} ${role}: GPIO ${g} is the USB serial pin`);
        const own = (this.modUses().get(g) ?? []).filter((u) => !u.shared);
        if (own.length) out.push(`${name} ${role}: GPIO ${g} is also ${moduleName(own[0].m)} ${own[0].role}`);
      }
    };
    if (this.usesI2c()) check('I2C', [['SDA', io.i2c?.sda, true], ['SCL', io.i2c?.scl, true]]);
    if (this.usesSpi()) check('SPI', [['SCK', io.spi?.sck, true], ['MISO', io.spi?.miso, false], ['MOSI', io.spi?.mosi, true]]);
    if (this.usesI2c() && this.usesSpi() && io.i2c && io.spi) {
      const both = [io.i2c.sda, io.i2c.scl].filter((g) => [io.spi!.sck, io.spi!.miso, io.spi!.mosi].includes(g));
      if (both.length) out.push(`GPIO ${both.join(', ')} is on both the I2C and the SPI bus`);
    }
    const bytes = JSON.stringify(io).length;
    if (bytes > 7900) out.push(`The setup is too large for the board (${bytes} of 7900 bytes): remove a module, some custom steps or Logic rules`);
    return [...new Set(out)];
  });

  /** Problems per module. */
  protected readonly moduleIssues = computed(() => {
    const chip = this.chip(), io = this.io(), mods = this.modules(), t = this.template();
    const uartMods = mods.filter((m) => moduleDef(m.type).bus === 'uart');
    return mods.map((m) => {
      const d = moduleSpec(m), out: string[] = [];
      if (d.type === '?') return [`"${m.type}" isn't known by this app version`];
      if (this.isUno() && !UNO_MODULES.has(m.type)) return ['The UNO R4 light firmware can\'t run this module: it needs an ESP32 board'];
      if (this.isUno() && m.type === 'oled' && m.opt?.['chip'] === 'sh1106') out.push('The UNO R4 drives SSD1306 OLEDs only');
      if (m.type === 'camera') {
        const b = cameraBoard(m), chipName = t.hardware === 'ESP32-CAM' ? 'ESP32-CAM' : t.hardware;
        const want = b.chip === 'ESP32' ? 'ESP32-CAM' : b.chip;
        if (want !== chipName) out.push(`${b.label} needs a project set to ${want} (this one is ${t.hardware}). A camera is its own board: other boards reach it with Automations`);
        if (mods.find((x) => x.type === 'camera') !== m) out.push('Only one camera per board');
        for (const g of b.gpios) if (this.pins().some((q) => q.gpio === g)) out.push(`GPIO ${g} belongs to the camera: move that pin`);
      }
      const own: number[] = [];
      for (const p of d.pins ?? []) {
        const g = m.pins?.[p.key];
        if (g === undefined) { if (!p.optional) out.push(`Pick the ${p.label} pin`); continue; }
        own.push(g);
        if (this.verified() && !chip.gpios.includes(g)) out.push(`${p.label}: GPIO ${g} isn't usable on ${t.hardware}`);
        if (p.drives && chip.inputOnly.includes(g)) out.push(`${p.label}: GPIO ${g} can only read; this pin must send`);
        if (this.usbPins().has(g)) out.push(`${p.label}: GPIO ${g} is the USB serial pin (breaks installing and logs)`);
        if (this.pins().some((q) => q.gpio === g)) out.push(`${p.label}: GPIO ${g} is also set up as a pin`);
        if (io.led === g) out.push(`${p.label}: GPIO ${g} is also the status LED`);
        const others = (this.modUses().get(g) ?? []).filter((u) => u.m.id !== m.id);
        if (others.length) out.push(`${p.label}: GPIO ${g} is also used by ${others.map((u) => `${moduleName(u.m)} ${u.role}`).join(', ')}`);
      }
      if (new Set(own).size < own.length) out.push('Two of its pins are the same GPIO');
      if (d.bus === 'uart' && uartMods.indexOf(m) >= (chip.uarts ?? 1)) {
        out.push(`${t.hardware} has ${chip.uarts ?? 1} free serial port${(chip.uarts ?? 1) > 1 ? 's' : ''}: remove a serial module`);
      }
      if (d.bus === 'i2c') {
        const a = m.addr ?? d.addrs?.[0] ?? 0;
        if (d.custom && !(a >= 0x08 && a <= 0x77)) out.push('Type the I2C address (0x08–0x77); the console command "scan" finds it');
        if (a && mods.some((o) => o !== m && moduleDef(o.type).bus === 'i2c' && (o.addr ?? moduleDef(o.type).addrs?.[0] ?? 0) === a)) out.push(`Another module uses address ${hex2(a)}: change one`);
      }
      if (d.type === 'espnow' && mods.filter((o) => o.type === 'espnow').length > 1) out.push('Only one ESP-NOW link per board');
      if (d.type === 'drive') {
        const pwm = this.pwmPins(), max = /^ESP32$/.test(t.hardware) ? 16 : /S2|S3/.test(t.hardware) ? 8 : 6;
        if (pwm > max) out.push(`${pwm} speed (PWM) pins, but ${t.hardware} has ${max} PWM channels: use fewer dimmer/servo pins or a DIR + PWM driver`);
        for (const s of m.sens ?? []) if (!t.datastreams.some((x) => x.pin === s.v)) out.push(`Avoid obstacles: V${s.v} isn't a datastream`);
      }
      if (d.custom && !(m.polls ?? []).length && !(m.listens ?? []).length && m.con === undefined && !(t.io?.rules ?? []).some((r) => r.do.some((a) => a.m === m.id))) {
        out.push('Does nothing yet: add a reading, a message, a console, or a Logic block that sends to it');
      }
      for (const p of m.polls ?? []) {
        if (!t.datastreams.some((s) => s.pin === p.v)) out.push(`A reading goes to V${p.v}, which doesn't exist`);
        if ((d.bus === 'uart' && m.proto !== 'modbus' || d.bus === 'spi') && !p.send.trim()) out.push('A reading has no command to send');
      }
      for (const s of [...(m.init ?? []), ...(m.polls ?? [])]) {
        if ((m.proto === 'raw' || d.bus !== 'uart') && s.send && !/^\s*(?:[0-9a-f]{2}|\{V\d+\})(?:\s+(?:[0-9a-f]{2}|\{V\d+\}))*\s*$/i.test(s.send)) out.push(`"${s.send}" isn't hex bytes like FF 01 86`);
      }
      if (d.link && !(m.share ?? []).length && !(m.recv ?? []).length) out.push('Pick what to send or receive, or use its Send block in Logic');
      if (d.logs && !(m.share ?? []).length) out.push('Pick the datastreams to save');
      return [...new Set(out)];
    });
  });

  /** Pin and module datastreams that no widget shows or controls, with the widget that suits each. */
  protected readonly missingControls = computed(() => {
    const t = this.template();
    const used = new Set(t.widgets.flatMap((w) => [w.pin, ...(w.pins ?? [])]));
    const out: { v: number; type: WidgetType }[] = [];
    const add = (v: number | undefined, type: WidgetType) => {
      if (v !== undefined && t.datastreams.some((d) => d.pin === v) && !used.has(v) && !out.some((o) => o.v === v)) out.push({ v, type });
    };
    for (const p of this.pins()) {
      add(p.v, CONTROL_FOR[p.mode]);
      if (isDht(p.mode)) add(p.v2, 'gauge');
    }
    for (const m of this.modules()) {
      for (const v of Object.values(m.out ?? {})) {
        const dt = t.datastreams.find((d) => d.pin === v)?.dataType;
        add(v, dt === 'location' ? 'map' : dt === 'string' || dt === 'int' ? 'label' : 'gauge');
      }
      for (const [k, v] of Object.entries(m.in ?? {})) add(v, k === 'color' ? 'color' : 'slider');
      add(m.con, 'terminal');
    }
    return out;
  });
  protected readonly missingLabel = computed(() => {
    const vs = this.missingControls().map((m) => 'V' + m.v);
    return vs.length > 3 ? `${vs.slice(0, 3).join(', ')} and ${vs.length - 3} more` : vs.length > 1 ? vs.slice(0, -1).join(', ') + ' and ' + vs.at(-1) : vs[0];
  });

  /** Step-by-step wiring, made from the pins and modules. */
  protected readonly wiring = computed(() => {
    const t = this.template(), io = this.io();
    const out: { title: string; color: string; lines: string[] }[] = [];
    const at = (g: number | undefined) => g === undefined || g < 0 ? '?' : `GPIO ${g}${this.boardLabel(g) && this.boardLabel(g) !== String(g) ? ` (${this.boardLabel(g)})` : ''}`;
    for (const m of this.modules()) {
      const d = moduleSpec(m);
      const lines: string[] = [];
      if (d.bus === 'i2c') lines.push(`SDA → ${at(io.i2c?.sda)}, SCL → ${at(io.i2c?.scl)}${m.addr ? ` · address ${hex2(m.addr)}` : ''}`);
      if (d.bus === 'spi') lines.push(`SCK → ${at(io.spi?.sck)}, MISO → ${at(io.spi?.miso)}, MOSI → ${at(io.spi?.mosi)}`);
      const own = (d.pins ?? []).filter((p) => m.pins?.[p.key] !== undefined).map((p) => `${p.label.split(' (')[0]} → ${at(m.pins![p.key])}`);
      if (own.length) lines.push(own.join(', '));
      if (m.type === 'custom_uart' && m.de !== undefined) lines.push(`RS485 DE + RE → ${at(m.de)}`);
      lines.push(...(d.wiring ?? []).filter((l) => !/→ (I2C|SPI) |→ its /.test(l)));
      if (d.power) lines.push('Power: ' + d.power);
      out.push({ title: `${moduleName(m)} · ${d.label}`, color: moduleColor(m), lines });
    }
    const lines: string[] = [];
    const five = this.layout().exact ? 'VIN (5V)' : '5V';
    for (const p of this.pins()) {
      const name = t.datastreams.find((d) => d.pin === p.v)?.name ?? ioMode(p.mode).label;
      const g = at(p.gpio);
      switch (p.mode) {
        case 'out': lines.push(`${name}: relay IN / LED + → ${g}, GND → GND`); break;
        case 'in': lines.push(`${name}: one leg → ${g}, other leg → ${p.pull === 'down' ? '3V3' : 'GND'}`); break;
        case 'analog': lines.push(`${name}: signal → ${g}, + → 3V3, − → GND`); break;
        case 'pwm': lines.push(`${name}: → ${g} (motors and LED strips need a transistor/MOSFET)`); break;
        case 'servo': lines.push(`${name}: signal (orange) → ${g}, red → ${five}, brown → GND`); break;
        case 'dht11': case 'dht22': lines.push(`${name}: DATA → ${g}, + → 3V3, − → GND`); break;
        case 'ds18b20': lines.push(`${name}: yellow → ${g}, red → 3V3, black → GND, 4.7 kΩ between yellow and red`); break;
      }
    }
    if (io.led !== undefined) lines.push(`Status LED: ${at(io.led)} (built-in on most boards)`);
    if (lines.length) out.unshift({ title: 'Pins', color: KIND.out.color, lines });
    return out;
  });

  /* ---------- labels ---------- */
  protected hint(m: IoMode) { return ioMode(m).hint; }
  protected modeLabel(m: IoMode) { return KIND[m].label; }
  protected defOf(m: IoModule) { return moduleDef(m.type); }
  protected dsExists(v: number) { return this.template().datastreams.some((d) => d.pin === v); }
  protected boardLabel(g: number) { return [...this.layout().left, ...this.layout().right].find((s) => s.g === g)?.label ?? ''; }
  protected capsOf(g: number) { return pinCaps(this.chip(), g); }
  /** "GPIO 21 · I2C SDA" in pin lists, or what already uses it ("GPIO 21 · OLED SDA"). */
  protected gpioLabel(g: number) {
    const use = this.uses().get(g)?.label;
    const tag = use ?? pinCaps(this.chip(), g)[0];
    if (this.isUno()) return `${this.boardLabel(g)}${tag && tag !== this.boardLabel(g) ? ' · ' + tag : ''}`;
    const bl = this.layout().exact ? this.boardLabel(g) : '';
    return `GPIO ${g}${bl && bl !== `D${g}` ? ` (${bl})` : ''}${tag ? ' · ' + tag : ''}`;
  }
  protected notesOf(g: number) {
    const chip = this.chip();
    const out: { text: string; warn: boolean }[] = [];
    const n = chip.notes[g];
    if (n) out.push({ text: n, warn: /boot|USB|PSRAM/i.test(n) });
    if (this.usbPins().has(g)) out.push({ text: 'Wired to the USB chip: using it breaks Serial Monitor and installing firmware.', warn: true });
    const adc = chip.caps?.[g]?.adc;
    if (adc?.startsWith('ADC2')) out.push({ text: 'Analog (ADC2) doesn\'t work while WiFi is on.', warn: false });
    if (chip.inputOnly.includes(g)) out.push({ text: 'Input only: good for buttons and analog sensors, not for relays or LEDs.', warn: false });
    return out;
  }
  protected rowOf(g: number) {
    const i = this.pins().findIndex((p) => p.gpio === g);
    return i < 0 ? null : { p: this.pins()[i], i };
  }
  protected ownModulesAt(g: number) { return (this.modUses().get(g) ?? []).filter((u) => !u.shared); }
  protected busAt(g: number) {
    const io = this.io();
    if (this.usesI2c() && io.i2c && (io.i2c.sda === g || io.i2c.scl === g)) return { kind: 'i2c', role: io.i2c.sda === g ? 'SDA' : 'SCL', users: this.busUsers('i2c') };
    if (this.usesSpi() && io.spi && [io.spi.sck, io.spi.miso, io.spi.mosi].includes(g)) {
      return { kind: 'spi', role: io.spi.sck === g ? 'SCK' : io.spi.miso === g ? 'MISO' : 'MOSI', users: this.busUsers('spi') };
    }
    return null;
  }
  protected busUsers(k: 'i2c' | 'spi') { return this.modules().filter((m) => moduleDef(m.type).bus === k).map(moduleName); }
  protected isUsed(g: number) { return this.uses().has(g); }
  protected currentKind(g: number): Kind | null {
    const row = this.rowOf(g);
    if (row) return row.p.mode;
    return this.io().led === g ? 'led' : null;
  }
  protected kindsIn(group: string) { return KINDS.filter((k) => k.group === group); }

  /** Why GPIO `g` can't be used for `kind` ("" = it can). */
  protected blocked(g: number, kind: Kind): string {
    const chip = this.chip(), hw = this.template().hardware;
    if (this.usbPins().has(g)) return 'Used by the USB cable (Serial Monitor and installing)';
    if (this.verified() && !chip.gpios.includes(g)) return `Not usable on ${hw}`;
    if (this.busAt(g)) return 'Shared bus pin: move the bus first (Modules)';
    if (DRIVES.includes(kind) && chip.inputOnly.includes(g)) return 'This pin can only read, not send';
    if (kind === 'analog' && chip.adc1 && !chip.adc1.includes(g)) return `No analog with WiFi on: use ${chip.adc1Label}`;
    if (kind === 'ds18b20' && NO_DS18B20.includes(hw)) return `Not supported on ${hw} yet`;
    return '';
  }
  protected moduleBlocked(g: number): string {
    if (this.usbPins().has(g)) return 'Used by the USB cable (Serial Monitor and installing)';
    if (this.verified() && !this.chip().gpios.includes(g)) return `Not usable on ${this.template().hardware}`;
    return '';
  }
  /** Why a module can't be added from the catalog ("" = it can). */
  private readonly store = inject(IotStore);
  protected readonly pickerBlocked = (d: ModuleDef): string => {
    const atPin = this.picker()?.pin;
    if (d.bus === 'cloud') {
      if (atPin !== null && atPin !== undefined) return 'Uses no pin: add it with "Add module"';
      if (this.store.limited() && d.type === 'webapi' && this.modules().filter((m) => m.type === 'webapi').length >= WEBAPI_LIMIT.free) return `Free plan: ${WEBAPI_LIMIT.free} Web API modules per project`;
      return this.store.limited() && PRO_MODULES.has(d.type) ? 'Pro plan: upgrade to add this module' : '';
    }
    if (this.isUno() && !UNO_MODULES.has(d.type)) return 'Needs an ESP32 board (the UNO R4 runs LCD, OLED, HC-SR04 and buzzer)';
    if (d.type === 'camera' && !['ESP32-CAM', 'ESP32-S3'].includes(this.template().hardware))
      return 'A camera is its own board: make a project for the ESP32-CAM. Other boards can ask it for a photo with an Automation';
    if (this.store.limited() && PRO_MODULES.has(d.type)) return 'Pro plan: upgrade to add this module';
    const chip = this.chip(), mods = this.modules();
    if (d.bus === 'uart' && mods.filter((m) => moduleDef(m.type).bus === 'uart').length >= (chip.uarts ?? 1)) {
      return `No free serial port: ${this.template().hardware} has ${chip.uarts ?? 1}`;
    }
    if ((d.type === 'espnow' || d.type === 'ds3231') && mods.some((m) => m.type === d.type)) return 'Already added';
    const pin = this.picker()?.pin;
    if (pin !== null && pin !== undefined && (d.pins ?? []).length && !(d.pins ?? []).some((p) => !p.drives || !chip.inputOnly.includes(pin))) return 'Needs a pin that can send';
    return '';
  };

  /* ---------- edits ---------- */
  private change(fn: (io: IoConfig, t: Template) => void) {
    this.edit.emit((t) => {
      t.io = structuredClone(t.io ?? {});
      t.io.pins ??= [];
      fn(t.io, t);
      if (t.io.modules && !t.io.modules.length) delete t.io.modules;
      const bus = (k: 'i2c' | 'spi') => (t.io!.modules ?? []).some((m) => moduleDef(m.type).bus === k);
      if (!bus('i2c')) delete t.io.i2c;
      if (!bus('spi')) delete t.io.spi;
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

  /** Takes whatever uses GPIO `g` off it: a pin row, modules with an own pin there, or the status LED. */
  private freeGpio(io: IoConfig, t: Template, g: number) {
    const i = io.pins!.findIndex((p) => p.gpio === g);
    if (i >= 0) {
      const [p] = io.pins!.splice(i, 1);
      this.dropIfUnused(t, p.v);
      this.dropIfUnused(t, p.v2);
    }
    for (const m of [...(io.modules ?? [])]) {
      if (moduleGpios(io, m).some((u) => u.gpio === g && !u.shared)) this.dropModule(io, t, m);
    }
    if (io.led === g) delete io.led;
  }

  /** Board view: use GPIO `g` for a pin mode or the status LED. */
  protected assign(g: number, kind: Kind) {
    if (this.blocked(g, kind) || this.currentKind(g) === kind) return;
    const row = this.rowOf(g);
    if (row && kind !== 'led') { this.setMode(row.i, kind); return; }   // keeps its datastream when it fits
    this.change((io, t) => {
      this.freeGpio(io, t, g);
      if (kind === 'led') { io.led = g; return; }
      const pin: IoPin = { gpio: g, mode: kind, v: 0 };
      if (kind === 'in') { pin.pull = 'up'; pin.inv = true; }
      if (isSensor(kind)) pin.every = isDht(kind) ? 10 : 5;
      pin.v = this.newDatastream(t, kind);
      if (isDht(kind)) pin.v2 = this.newDatastream(t, 'humidity');
      io.pins!.push(pin);
    });
  }
  protected freePin(g: number) { this.change((io, t) => this.freeGpio(io, t, g)); }

  /* ---------- modules ---------- */
  protected openPicker(pin: number | null) { this.picker.set({ pin }); }

  /** GPIOs taken by anything (pins, modules, buses, LED, button, USB). */
  private takenGpios(io: IoConfig) {
    const chip = this.chip();
    const s = new Set<number>([...(io.pins ?? []).map((p) => p.gpio), ...this.usbPins()]);
    if (io.led !== undefined) s.add(io.led);
    s.add(io.button ?? chip.boot);
    for (const m of io.modules ?? []) for (const u of moduleGpios(io, m)) s.add(u.gpio);
    if (io.i2c) { s.add(io.i2c.sda); s.add(io.i2c.scl); }
    if (io.spi) { s.add(io.spi.sck); s.add(io.spi.miso); s.add(io.spi.mosi); }
    return s;
  }
  /** A free GPIO: the preferred ones first, then pins without boot / USB notes, then any. */
  private freeGpioFor(io: IoConfig, drives: boolean, prefer: (number | undefined)[] = []) {
    const chip = this.chip(), taken = this.takenGpios(io);
    const ok = (g: number) => chip.gpios.includes(g) && !taken.has(g) && (!drives || !chip.inputOnly.includes(g));
    return prefer.find((g): g is number => g !== undefined && ok(g)) ?? chip.gpios.find((g) => ok(g) && !chip.notes[g]) ?? chip.gpios.find(ok);
  }

  /** Adds a module from the catalog: picks pins (GPIO `pin` first, if given), sets up its bus and its datastreams. */
  protected addModule(type: string, at: number | null) {
    this.picker.set(null);
    const pin = moduleDef(type).bus === 'cloud' ? null : at;
    const d = moduleDef(type), chip = this.chip();
    let id = '';
    this.change((io, t) => {
      io.modules ??= [];
      const m: IoModule = { id: nextModuleId(io.modules), type };
      id = m.id;
      const spec = moduleSpec(m);
      if (d.addrs?.length) m.addr = d.addrs[0];
      if (d.custom && d.bus === 'i2c') m.addr = 0x40;
      if (d.bus === 'uart') m.baud = d.baud ?? 9600;
      if (d.every) m.every = d.every;
      if (type === 'custom_uart') { m.proto = 'line'; m.eol = '\r\n'; }
      if (d.link) m.group = 'home';
      if (type === 'webapi') {
        m.opt = { preset: 'weather', every: this.store.limited() ? 15 : 10, lat: 14.5995, lon: 120.9842 };
        m.map = [
          { path: 'current.temperature_2m', v: addDatastream(t, 'Outside temperature', { dataType: 'double', min: -10, max: 50, unit: '°C', decimals: 1 }) },
          { path: 'current.relative_humidity_2m', v: addDatastream(t, 'Outside humidity', { dataType: 'double', min: 0, max: 100, unit: '%', decimals: 0 }) },
        ];
      }
      if (type === 'webhook') m.opt = { mode: 'values', check: 'signed', reply: '{}' };

      // A clicked pin that's taken by a pin row / other module is freed first.
      const onBus = pin !== null && ((io.i2c && [io.i2c.sda, io.i2c.scl].includes(pin)) || (io.spi && [io.spi.sck, io.spi.miso, io.spi.mosi].includes(pin)));
      if (pin !== null && !onBus) this.freeGpio(io, t, pin);

      // Buses: the chip's usual pins when free (the clicked pin becomes SDA / SCK for a module with no own pins).
      const clickedForBus = pin !== null && !onBus && !(spec.pins ?? []).length;
      if (d.bus === 'i2c' && !io.i2c) {
        const a = this.freeGpioFor(io, true, [clickedForBus && pin !== chip.i2c?.scl ? pin : undefined, chip.i2c?.sda]);
        if (a !== undefined) {
          io.i2c = { sda: a, scl: a };
          const b = this.freeGpioFor(io, true, [clickedForBus && pin === chip.i2c?.scl ? pin : undefined, chip.i2c?.scl]);
          if (b !== undefined) io.i2c.scl = b; else delete io.i2c;
        }
      }
      if (d.bus === 'spi' && !io.spi) {
        const pre = { sck: chip.spi?.sck, miso: chip.spi?.miso, mosi: chip.spi?.mosi };
        const spi: { sck: number; miso: number; mosi: number } = { sck: -1, miso: -1, mosi: -1 };
        io.spi = spi;
        for (const k of ['sck', 'mosi', 'miso'] as const) {
          const g = this.freeGpioFor(io, k !== 'miso', [k === 'sck' && clickedForBus ? pin! : undefined, pre[k]]);
          if (g === undefined) break;
          spi[k] = g;
        }
        if (spi.sck < 0 || spi.miso < 0 || spi.mosi < 0) delete io.spi;
      }

      // Own pins: the clicked pin takes the first role it suits; the rest are picked.
      io.modules.push(m);
      m.pins = {};
      const roles = spec.pins ?? [];
      const first = pin === null || onBus ? undefined : roles.find((r) => !r.drives || !chip.inputOnly.includes(pin));
      if (first && pin !== null) m.pins[first.key] = pin;
      this.fillPins(io, m);

      for (const r of spec.readings ?? []) {
        if (!r.auto) continue;
        (m.out ??= {})[r.key] = addDatastream(t, r.label, { dataType: r.dataType ?? 'double', min: r.min, max: r.max, unit: r.unit, decimals: r.decimals });
      }
      for (const r of spec.inputs ?? []) {
        if (!r.auto) continue;
        (m.in ??= {})[r.key] = addDatastream(t, r.label.split(' (')[0], { dataType: r.dataType ?? 'double', min: r.min, max: r.max, unit: r.unit, decimals: r.decimals, writable: true });
      }
      // A camera gets its dashboard widget right away (photos and live view).
      if (spec.type === 'camera' && !t.widgets.some((w) => w.type === 'camera')) {
        const y = t.widgets.reduce((a, w) => Math.max(a, w.y + w.h), 0);
        t.widgets.push({ id: crypto.randomUUID(), type: 'camera', title: 'Camera', pins: [m.in?.['shot'] ?? -1, m.in?.['live'] ?? -1], x: 0, y, w: 6, h: 6 });
      }
    });
    this.justAdded.set(id);
    if (pin !== null) this.selected.set(pin);
  }

  /** Speed (PWM) pins in use: dimmer and servo pins, plus motor driver speed pins. */
  private pwmPins() {
    let n = this.pins().filter((p) => p.mode === 'pwm' || p.mode === 'servo').length;
    for (const m of this.modules()) {
      if (m.type !== 'drive') continue;
      const style = String(m.opt?.['driver'] ?? 'l298n');
      for (const k of Object.keys(m.pins ?? {})) {
        if (k.endsWith('e') || (['drv8833', 'l9110s', 'mx1508', 'bts7960'].includes(style) && /[12]$/.test(k))) n++;
      }
    }
    return n;
  }
  /** Picks free GPIOs for the module's required pins that aren't set yet. */
  private fillPins(io: IoConfig, m: IoModule) {
    const chip = this.chip();
    m.pins ??= {};
    for (const r of moduleSpec(m).pins ?? []) {
      if (m.pins[r.key] !== undefined || r.optional) continue;
      const prefer = r.key === 'rx' ? [chip.uart?.rx] : r.key === 'tx' ? [chip.uart?.tx] : r.key === 'cs' ? [chip.spi?.cs] : [];
      const g = this.freeGpioFor(io, !!r.drives, prefer);
      if (g !== undefined) m.pins[r.key] = g;
    }
    if (!Object.keys(m.pins).length) delete m.pins;
  }
  protected editModule(mi: number, fn: (m: IoModule, t: Template) => void) {
    this.change((io, t) => {
      const m = io.modules![mi];
      const before = JSON.stringify(moduleSpec(m).pins?.map((p) => p.key));
      fn(m, t);
      if (JSON.stringify(moduleSpec(m).pins?.map((p) => p.key)) !== before) {   // another driver / wheel layout
        this.fillPins(io, m);
        for (const r of moduleSpec(m).inputs ?? []) {
          if (!r.auto || m.in?.[r.key] !== undefined) continue;
          (m.in ??= {})[r.key] = addDatastream(t, r.label.split(' (')[0], { dataType: r.dataType ?? 'double', min: r.min, max: r.max, decimals: r.decimals, writable: true });
        }
      }
    });
  }
  protected removeModule(mi: number) { this.change((io, t) => this.dropModule(io, t, io.modules![mi])); }
  /** Removes a module and the datastreams it made that nothing else uses. */
  private dropModule(io: IoConfig, t: Template, m: IoModule) {
    io.modules = (io.modules ?? []).filter((x) => x !== m);
    const d = moduleSpec(m);
    const bases = [...(d.readings ?? []), ...(d.inputs ?? [])].map((r) => r.label.split(' (')[0]).concat('Console', 'Reading', 'Message');
    const vs = [...Object.values(m.out ?? {}), ...Object.values(m.in ?? {}), m.con, ...(m.polls ?? []).map((p) => p.v), ...(m.listens ?? []).map((l) => l.v)];
    for (const v of vs) dropDsIfUnused(t, v, bases);
  }
  protected setBus(kind: 'i2c' | 'spi', key: string, value: string) {
    this.change((io) => {
      if (kind === 'i2c') io.i2c ??= { sda: -1, scl: -1 };
      else io.spi ??= { sck: -1, miso: -1, mosi: -1 };
      (io[kind] as unknown as Record<string, number>)[key] = +value;
    });
  }

  /** Put a matching widget on the dashboard for each pin / module datastream that has none. */
  protected addControls() {
    const missing = this.missingControls();
    this.edit.emit((t) => {
      for (const m of missing) {
        const spec = WIDGET_CATALOG.find((c) => c.type === m.type) ?? WIDGET_CATALOG.find((c) => c.type === 'label')!;
        const { x, y } = findSlot(t.widgets, spec.w, spec.h);
        t.widgets.push({ id: crypto.randomUUID(), type: spec.type, title: t.datastreams.find((d) => d.pin === m.v)?.name ?? spec.label, pin: m.v, x, y, w: spec.w, h: spec.h });
      }
    });
  }

  protected setChip(hardware: string) {
    this.selected.set(null);
    this.edit.emit((t) => (t.hardware = hardware));
    // A board without a camera of its own lets go of a camera (and its pins).
    if (!['ESP32-CAM', 'ESP32-S3'].includes(hardware) && (this.io().modules ?? []).some((m) => m.type === 'camera'))
      this.change((io, t) => {
        t.widgets = t.widgets.filter((w) => w.type !== 'camera');
        for (const m of (io.modules ?? []).filter((x) => x.type === 'camera')) this.dropModule(io, t, m);
      });
    // The ESP32-CAM's camera is part of the board: it comes with it (photos, live view, "Take photo" in Logic).
    if (hardware === 'ESP32-CAM' && !(this.io().modules ?? []).some((m) => m.type === 'camera')) this.addModule('camera', null);
  }
  protected setBoard(key: 'led' | 'button', value: string) {
    this.change((io) => { if (value === '') delete io[key]; else io[key] = +value; });
  }

  protected addPin() {
    this.change((io, t) => {
      const gpio = this.freeGpioFor(io, true) ?? 0;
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

  private uniqueName(t: Template, base: string, self?: Datastream) {
    const taken = new Set(t.datastreams.filter((d) => d !== self).map((d) => d.name));
    let n = 1; while (taken.has(`${base} ${n}`)) n++;
    return `${base} ${n}`;
  }

  /** Is V`v` used by another pin row (than row `except`), a module, a dashboard widget, or a Logic rule? */
  private inUse(t: Template, v: number, except = -1) {
    return (t.io?.pins ?? []).some((q, j) => j !== except && (q.v === v || q.v2 === v))
      || (t.io?.modules ?? []).some((m) => Object.values(m.out ?? {}).includes(v) || Object.values(m.in ?? {}).includes(v) || m.con === v || (m.polls ?? []).some((p) => p.v === v))
      || t.widgets.some((w) => w.pin === v || (w.pins ?? []).includes(v))
      || (t.io?.rules ?? []).some((r) => r.when?.v === v || (r.if ?? []).some((c) => c.v === v) || r.do.some((a) => a.v === v || (a.text ?? '').includes(`{V${v}}`)));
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
