import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { CustomPoll, CustomProto, CustomStep, IoConfig, IoModule, Template } from '../../core/models';
import { ModReading, SENSOR_DIRS, hex2, moduleColor, moduleDef, moduleSpec } from '../../core/modules-catalog';
import { Icon } from '../../shared/icon';
import { NetModule } from './net-module';
import { addDatastream } from './ds-util';

export interface PinOption { g: number; label: string; }
type Edit = (m: IoModule, t: Template) => void;

const PROTOS: { value: CustomProto; label: string; hint: string }[] = [
  { value: 'at', label: 'AT commands', hint: 'Send AT+…, wait for OK / ERROR (GSM, WiFi, Bluetooth, LoRa E32 modules)' },
  { value: 'line', label: 'Text lines', hint: 'Plain text lines, like TEMP=24.5 (Arduino boards, GPS, many sensors)' },
  { value: 'raw', label: 'Raw bytes (hex)', hint: 'Binary frames, like FF 01 86 00 00 00 00 00 79 (MH-Z19, fingerprint…)' },
  { value: 'modbus', label: 'Modbus RTU', hint: 'Industrial sensors and meters over RS485 / TTL: read registers' },
];
const TYPES = ['u8', 's8', 'u16', 's16', 'u32', 's32', 'f32'] as const;

/** Settings of one add-on module (Hardware tab → Modules), including the custom module builder. */
@Component({
  selector: 'jb-module-card',
  imports: [Icon, NetModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let m = module(); @let d = def(); @let t = template();
    <div class="mod" [style.--c]="color()" [class.open]="open()">
      <div class="head">
        <button type="button" class="tog" (click)="open.set(!open())" [attr.aria-expanded]="open()" [attr.aria-label]="(open() ? 'Close ' : 'Open ') + d.label">
          <jb-icon [name]="d.icon" [size]="16" />
        </button>
        <input class="input name" [value]="m.name ?? ''" [placeholder]="d.short" maxlength="24" (change)="set({ name: $any($event.target).value.trim() || undefined })" aria-label="Module name" />
        <span class="type">{{ d.label }} <span class="mono faint">· {{ m.id }}</span></span>
        @if (issues().length) { <span class="badge warn" [title]="issues().join('\\n')"><jb-icon name="alert" [size]="12" /> {{ issues().length }}</span> }
        <button class="btn ghost sm icon" (click)="remove.emit()" [attr.aria-label]="'Remove ' + d.label"><jb-icon name="trash" [size]="14" /></button>
      </div>

      @if (open()) {
        <p class="hint">{{ d.hint }}</p>
        @for (msg of issues(); track msg) { <p class="msg bad"><jb-icon name="alert" [size]="13" /> {{ msg }}</p> }

        @if (d.bus === 'cloud') { <jb-net-module [module]="m" [template]="t" (edit)="edit.emit($event)" /> } @else {
        <!-- Connection -->
        <div class="sec"><h5>CONNECTION</h5>
          <div class="grid">
            @if (d.bus === 'i2c') {
              <div class="field"><span class="label">Bus</span><div class="ro">I2C · SDA GPIO {{ io().i2c?.sda ?? '?' }}, SCL GPIO {{ io().i2c?.scl ?? '?' }}</div></div>
              @if (d.custom || !d.addrs?.length) {
                <label class="field"><span class="label">Address <small class="faint">(hex)</small></span>
                  <input class="input mono" [value]="hex(m.addr ?? 0)" (change)="set({ addr: parseNum($any($event.target).value) })" aria-label="I2C address" placeholder="0x40" /></label>
              } @else {
                <label class="field"><span class="label">Address</span>
                  <select class="input mono" (change)="set({ addr: +$any($event.target).value })" aria-label="I2C address">
                    @for (a of d.addrs; track a) { <option [value]="a" [selected]="(m.addr ?? d.addrs![0]) === a">{{ a === 0 ? 'Find automatically' : hex(a) }}</option> }
                  </select></label>
              }
            }
            @if (d.bus === 'spi') {
              <div class="field"><span class="label">Bus</span><div class="ro">SPI · SCK {{ io().spi?.sck ?? '?' }}, MISO {{ io().spi?.miso ?? '?' }}, MOSI {{ io().spi?.mosi ?? '?' }}</div></div>
            }
            @if (d.bus === 'radio') { <div class="field"><span class="label">Radio</span><div class="ro">The board's own WiFi radio</div></div> }
            @for (p of d.pins ?? []; track p.key) {
              <label class="field"><span class="label">{{ p.label }}@if (p.optional) { <small class="faint"> (optional)</small> }</span>
                <select class="input mono" (change)="setPin(p.key, $any($event.target).value)" [attr.aria-label]="p.label">
                  @if (p.optional || m.pins?.[p.key] === undefined) { <option value="" [selected]="m.pins?.[p.key] === undefined">{{ p.optional ? 'Not connected' : 'Pick a pin…' }}</option> }
                  @for (o of pinOptions(); track o.g) { <option [value]="o.g" [selected]="m.pins?.[p.key] === o.g">{{ o.label }}</option> }
                </select></label>
            }
            @if (d.bus === 'uart') {
              <label class="field"><span class="label">Speed</span>
                <select class="input mono" (change)="set({ baud: +$any($event.target).value })" aria-label="Baud rate">
                  @for (b of bauds; track b) { <option [value]="b" [selected]="(m.baud ?? d.baud ?? 9600) === b">{{ b }} baud{{ b === d.baud ? ' (usual)' : '' }}</option> }
                </select></label>
            }
            @if (m.type === 'custom_uart') {
              <label class="field"><span class="label">Data format</span>
                <select class="input mono" (change)="set({ frame: $any($event.target).value })" aria-label="Data format">
                  @for (f of frames; track f) { <option [value]="f" [selected]="(m.frame ?? '8N1') === f">{{ f }}{{ f === '8N1' ? ' (usual)' : '' }}</option> }
                </select></label>
              <label class="field"><span class="label">RS485 DE/RE <small class="faint">(optional)</small></span>
                <select class="input mono" (change)="set({ de: $any($event.target).value === '' ? undefined : +$any($event.target).value })" aria-label="RS485 driver enable pin">
                  <option value="" [selected]="m.de === undefined">Not used (TTL)</option>
                  @for (o of pinOptions(); track o.g) { <option [value]="o.g" [selected]="m.de === o.g">{{ o.label }}</option> }
                </select></label>
            }
            @if (m.type === 'custom_spi') {
              <label class="field"><span class="label">SPI mode</span>
                <select class="input mono" (change)="set({ mode: +$any($event.target).value })" aria-label="SPI mode">
                  @for (x of [0, 1, 2, 3]; track x) { <option [value]="x" [selected]="(m.mode ?? 0) === x">Mode {{ x }}{{ x === 0 ? ' (usual)' : '' }}</option> }
                </select></label>
              <label class="field"><span class="label">Clock (kHz)</span>
                <input class="input mono" type="number" min="10" max="40000" [value]="m.khz ?? 1000" (change)="set({ khz: +$any($event.target).value || 1000 })" aria-label="SPI clock" /></label>
            }
          </div>
        </div>
        }

        <!-- Settings -->
        @if (d.options?.length) {
          <div class="sec"><h5>SETTINGS</h5><div class="grid">
            @for (o of d.options; track o.key) {
              @let val = m.opt?.[o.key] ?? o.def;
              @switch (o.type) {
                @case ('select') {
                  <label class="field"><span class="label">{{ o.label }}</span>
                    <select class="input" (change)="setOpt(o.key, $any($event.target).value, typeof o.def === 'number')" [attr.aria-label]="o.label">
                      @for (c of o.choices; track c.value) { <option [value]="c.value" [selected]="val == c.value">{{ c.label }}</option> }
                    </select>@if (o.hint) { <small class="faint">{{ o.hint }}</small> }</label>
                }
                @case ('bool') {
                  <label class="check field"><input type="checkbox" [checked]="!!val" (change)="setOpt(o.key, $any($event.target).checked)" /> {{ o.label }}</label>
                }
                @case ('number') {
                  <label class="field"><span class="label">{{ o.label }}</span>
                    <input class="input mono" type="number" [attr.min]="o.min" [attr.max]="o.max" [attr.step]="o.step ?? 1" [value]="val" (change)="setOpt(o.key, $any($event.target).valueAsNumber)" [attr.aria-label]="o.label" />
                    @if (o.hint) { <small class="faint">{{ o.hint }}</small> }</label>
                }
                @default {
                  <label class="field wide"><span class="label">{{ o.label }}</span>
                    <input class="input mono" [value]="val" (change)="setOpt(o.key, $any($event.target).value)" [attr.aria-label]="o.label" />
                    @if (o.hint) { <small class="faint">{{ o.hint }}</small> }</label>
                }
              }
            }
          </div></div>
        }

        <!-- Readings and inputs -->
        @if (d.readings?.length) {
          <div class="sec"><h5>READINGS → DATASTREAMS</h5>
            <div class="grid">
              @for (r of d.readings; track r.key) {
                <label class="field"><span class="label">{{ r.label }}@if (r.unit) { <small class="faint"> ({{ r.unit }})</small> }</span>
                  <select class="input" (change)="bindOut(r, $any($event.target).value)" [attr.aria-label]="r.label + ' datastream'">
                    <option value="" [selected]="m.out?.[r.key] === undefined">Not used</option>
                    @for (s of t.datastreams; track s.pin) { <option [value]="s.pin" [selected]="m.out?.[r.key] === s.pin">V{{ s.pin }} · {{ s.name }}</option> }
                    <option value="new">+ New datastream</option>
                  </select></label>
              }
              @if (d.every !== undefined && d.every > 0) {
                <label class="field"><span class="label">Read every <small class="faint">(seconds)</small></span>
                  <input class="input mono" type="number" [attr.min]="d.type === 'hcsr04' ? 0.05 : 0.2" max="3600" step="any" [value]="m.every ?? d.every" (change)="set({ every: +$any($event.target).value || d.every })" aria-label="Seconds between readings" /></label>
              }
            </div>
          </div>
        }
        @if (d.inputs?.length) {
          <div class="sec"><h5>FOLLOWS A DATASTREAM <small class="faint">(a dashboard widget or a rule changes it)</small></h5>
            <div class="grid">
              @for (r of d.inputs; track r.key) {
                <label class="field"><span class="label">{{ r.label }}</span>
                  <select class="input" (change)="bindIn(r, $any($event.target).value)" [attr.aria-label]="r.label">
                    <option value="" [selected]="m.in?.[r.key] === undefined">Nothing</option>
                    @for (s of t.datastreams; track s.pin) { <option [value]="s.pin" [selected]="m.in?.[r.key] === s.pin">V{{ s.pin }} · {{ s.name }}</option> }
                    <option value="new">+ New datastream</option>
                  </select></label>
              }
            </div>
          </div>
        }

        <!-- Drive: avoid obstacles -->
        @if (canAvoid()) {
          <div class="sec"><h5>AVOID OBSTACLES <small class="faint">(one or more distance sensors)</small></h5>
            @for (s of m.sens ?? []; track $index; let i = $index) {
              <div class="row">
                <select class="input grow" (change)="setSens(i, { v: +$any($event.target).value })" aria-label="Distance datastream">
                  @for (x of numStreams(); track x.pin) { <option [value]="x.pin" [selected]="s.v === x.pin">V{{ x.pin }} · {{ x.name }}{{ x.unit ? ' (' + x.unit + ')' : '' }}</option> }
                </select>
                <span>points</span>
                <select class="input" (change)="setSens(i, { dir: $any($event.target).value })" aria-label="Where it points">
                  @for (o of dirs; track o.value) { <option [value]="o.value" [selected]="s.dir === o.value">{{ o.label }}</option> }
                </select>
                <button class="btn ghost sm icon" (click)="removeSens(i)" aria-label="Remove sensor"><jb-icon name="x" [size]="12" /></button>
              </div>
            }
            <button class="btn ghost sm" (click)="addSens()" [disabled]="!numStreams().length"><jb-icon name="plus" [size]="13" /> Add a distance sensor</button>
            @if (slowSensors().length) {
              <p class="msg bad"><jb-icon name="alert" [size]="13" /> {{ slowNames() }} {{ slowSensors().length > 1 ? 'read' : 'reads' }} too slowly to steer by.
                <button class="btn ghost sm" (click)="speedUp()">Read every 0.1 s</button></p>
            }
            <p class="help">Any distance reading works (HC-SR04, VL53L0X, IR…), in cm. Front sensors stop it and pick the side with more room; side sensors steer it away; a back sensor checks before reversing.
              Turn it on with the "Avoid obstacles" datastream (a switch widget), a rule, or the Avoid obstacles block. The board decides by itself, about 20 times a second, even offline.</p>
          </div>
        }

        <!-- Radio link / logging -->
        @if (d.link || d.logs) {
          <div class="sec"><h5>{{ d.logs ? 'WHAT TO SAVE' : 'LINK' }}</h5>
            @if (d.link) {
              <label class="field narrow"><span class="label">Group name</span>
                <input class="input mono" [value]="m.group ?? 'home'" maxlength="16" (change)="set({ group: $any($event.target).value.trim() || 'home' })" aria-label="Group name" />
                <small class="faint">Boards with the same group name hear each other.</small></label>
              <div class="how">
                <b>How it works:</b> put this module on two or more boards, with the same group name.
                One board <b>sends</b> a value (say its Temperature, V0); the others <b>receive</b> it into one of their own datastreams.
                Example: board A sends V0 · Temperature → board B receives "their V0" into its V3 · Outside temp, and can show it or use it in Logic.
                Works without WiFi or internet, about 100 m apart. For text messages, use the <b>Send</b> block in Logic.
              </div>
            }
            <div class="label sub">{{ d.logs ? 'Datastreams written to each row' : 'Send these to the other boards when they change' }}</div>
            @if (!t.datastreams.length) {
              <p class="faint text-sm">This project has no datastreams yet. Add one in the <b>Datastreams</b> tab (or set up a pin or sensor), then tick it here to send it.</p>
            }
            <div class="chips">
              @for (s of t.datastreams; track s.pin) {
                <label class="chip" [class.on]="(m.share ?? []).includes(s.pin)"><input type="checkbox" [checked]="(m.share ?? []).includes(s.pin)" (change)="toggleShare(s.pin)" /> V{{ s.pin }} · {{ s.name }}</label>
              }
            </div>
            @if (d.link) {
              <div class="label sub">Receive from the other boards</div>
              <p class="faint text-sm">Each row: the other board's datastream number → which of this board's datastreams it goes into.</p>
              @for (r of m.recv ?? []; track $index; let i = $index) {
                <div class="row">
                  <span>their V</span><input class="input mono num" type="number" min="0" max="63" [value]="r.from" (change)="setRecv(i, { from: +$any($event.target).value })" aria-label="Their datastream" />
                  <span>→ my</span>
                  <select class="input" (change)="setRecv(i, { to: +$any($event.target).value })" aria-label="My datastream">
                    @for (s of t.datastreams; track s.pin) { <option [value]="s.pin" [selected]="r.to === s.pin">V{{ s.pin }} · {{ s.name }}</option> }
                  </select>
                  <button class="btn ghost sm icon" (click)="removeRecv(i)" aria-label="Remove"><jb-icon name="x" [size]="12" /></button>
                </div>
              }
              <button class="btn ghost sm" (click)="addRecv()" [disabled]="!t.datastreams.length" [title]="t.datastreams.length ? '' : 'Add a datastream first: received values go into one'"><jb-icon name="plus" [size]="13" /> Receive a value</button>
              @if (!t.datastreams.length) { <small class="faint">Add a datastream first: a received value needs a place to go.</small> }
            }
          </div>
        }

        <!-- Custom builder -->
        @if (d.custom) {
          @if (m.type === 'custom_uart') {
            <div class="sec"><h5>HOW IT TALKS</h5>
              <div class="protos">
                @for (p of protos; track p.value) {
                  <button type="button" class="proto" [class.on]="proto() === p.value" (click)="set({ proto: p.value })"><b>{{ p.label }}</b><small>{{ p.hint }}</small></button>
                }
              </div>
              @if (proto() === 'at' || proto() === 'line') {
                <label class="field narrow"><span class="label">Line ending</span>
                  <select class="input mono" (change)="set({ eol: $any($event.target).value })" aria-label="Line ending">
                    @for (e of eols; track e.value) { <option [value]="e.value" [selected]="(m.eol ?? (proto() === 'at' ? '\\r' : '\\r\\n')) === e.value">{{ e.label }}</option> }
                  </select></label>
              }
            </div>
          }

          @if (proto() !== 'modbus') {
            <div class="sec"><h5>AT START <small class="faint">(sent once, in order)</small></h5>
              @for (s of m.init ?? []; track $index; let i = $index) {
                <div class="row">
                  @if (m.type === 'custom_i2c') {
                    <span>reg</span><input class="input mono reg" [value]="s.reg === undefined ? '' : hex(s.reg)" placeholder="none" (change)="setStep(i, { reg: parseOpt($any($event.target).value) })" aria-label="Register" />
                  }
                  <input class="input mono grow" [value]="s.send" [placeholder]="sendHint()" (change)="setStep(i, { send: $any($event.target).value })" aria-label="Send" />
                  @if (proto() === 'at' || proto() === 'line') {
                    <span>wait for</span><input class="input mono exp" [value]="s.expect ?? ''" placeholder="OK" (change)="setStep(i, { expect: $any($event.target).value || undefined })" aria-label="Expected reply" />
                  }
                  <input class="input mono num" type="number" min="0" max="60000" [value]="s.ms ?? (m.type === 'custom_uart' ? 1000 : 10)" (change)="setStep(i, { ms: +$any($event.target).value })" aria-label="Milliseconds" /><span>ms</span>
                  <button class="btn ghost sm icon" (click)="removeStep(i)" aria-label="Remove"><jb-icon name="x" [size]="12" /></button>
                </div>
              }
              <button class="btn ghost sm" (click)="addStep()"><jb-icon name="plus" [size]="13" /> Add a start command</button>
            </div>
          }

          <div class="sec"><h5>READINGS <small class="faint">(ask every N seconds, put the number in a datastream)</small></h5>
            @for (p of m.polls ?? []; track $index; let i = $index) {
              <div class="poll">
                <div class="row">
                  <span>Every</span><input class="input mono num" type="number" min="0.2" step="any" [value]="p.every" (change)="setPoll(i, { every: +$any($event.target).value || 5 })" aria-label="Seconds" /><span>s</span>
                  @switch (bus()) {
                    @case ('modbus') {
                      <span>device</span><input class="input mono num" type="number" min="1" max="247" [value]="p.id ?? 1" (change)="setPoll(i, { id: +$any($event.target).value })" aria-label="Modbus device address" />
                      <select class="input" (change)="setPoll(i, { fn: +$any($event.target).value === 4 ? 4 : 3 })" aria-label="Register kind">
                        <option value="3" [selected]="(p.fn ?? 3) === 3">holding reg (03)</option><option value="4" [selected]="p.fn === 4">input reg (04)</option></select>
                      <input class="input mono reg" [value]="p.reg ?? 0" (change)="setPoll(i, { reg: parseNum($any($event.target).value) })" aria-label="Register" placeholder="0" />
                    }
                    @case ('i2c') {
                      <span>read reg</span><input class="input mono reg" [value]="p.reg === undefined ? '' : hex(p.reg)" placeholder="none" (change)="setPoll(i, { reg: parseOpt($any($event.target).value) })" aria-label="Register" />
                      <input class="input mono num" type="number" min="1" max="32" [value]="p.len ?? 2" (change)="setPoll(i, { len: +$any($event.target).value })" aria-label="Bytes" /><span>bytes</span>
                    }
                    @default {
                      <span>send</span><input class="input mono grow" [value]="p.send" [placeholder]="sendHint()" (change)="setPoll(i, { send: $any($event.target).value })" aria-label="Command" />
                      @if (bus() === 'raw' || bus() === 'spi') { <input class="input mono num" type="number" min="1" max="64" [value]="p.len ?? 9" (change)="setPoll(i, { len: +$any($event.target).value })" aria-label="Reply bytes" /><span>bytes back</span> }
                    }
                  }
                  <button class="btn ghost sm icon" (click)="removePoll(i)" aria-label="Remove reading"><jb-icon name="x" [size]="12" /></button>
                </div>
                <div class="row">
                  @if (bus() === 'text') {
                    <span>number after</span><input class="input mono grow" [value]="p.find ?? ''" placeholder="+CSQ: {n},   (empty = first number)" (change)="setPoll(i, { find: $any($event.target).value || undefined })" aria-label="Where the number is" />
                  } @else {
                    @if (bus() !== 'modbus') { <span>from byte</span><input class="input mono num" type="number" min="0" max="63" [value]="p.at ?? 0" (change)="setPoll(i, { at: +$any($event.target).value })" aria-label="First byte" /> }
                    <select class="input mono" (change)="setPoll(i, { type: $any($event.target).value })" aria-label="Number type">
                      @for (ty of types; track ty) { @if (bus() !== 'modbus' || ty.length > 2) { <option [value]="ty" [selected]="(p.type ?? (bus() === 'modbus' ? 'u16' : 'u16')) === ty">{{ typeLabel(ty) }}</option> } }
                    </select>
                    <label class="check"><input type="checkbox" [checked]="!!p.le" (change)="setPoll(i, { le: $any($event.target).checked || undefined })" /> {{ bus() === 'modbus' ? 'low word first' : 'low byte first' }}</label>
                    @if (bus() === 'i2c' || bus() === 'spi') {
                      <span>&gt;&gt;</span><input class="input mono num" type="number" min="0" max="31" [value]="p.shift ?? 0" (change)="setPoll(i, { shift: +$any($event.target).value || undefined })" aria-label="Shift right" />
                    }
                  }
                </div>
                <div class="row">
                  <span>× </span><input class="input mono num" type="number" step="any" [value]="p.scale ?? 1" (change)="setPoll(i, { scale: $any($event.target).valueAsNumber })" aria-label="Scale" />
                  <span>+ </span><input class="input mono num" type="number" step="any" [value]="p.add ?? 0" (change)="setPoll(i, { add: $any($event.target).valueAsNumber || undefined })" aria-label="Offset" />
                  <span>decimals</span><input class="input mono num" type="number" min="0" max="6" [value]="p.dec ?? 2" (change)="setPoll(i, { dec: +$any($event.target).value })" aria-label="Decimals" />
                  <span>→</span>
                  <select class="input grow" (change)="setPollV(i, $any($event.target).value)" aria-label="Datastream">
                    @for (s of t.datastreams; track s.pin) { <option [value]="s.pin" [selected]="p.v === s.pin">V{{ s.pin }} · {{ s.name }}</option> }
                    <option value="new">+ New datastream</option>
                  </select>
                </div>
              </div>
            }
            <button class="btn ghost sm" (click)="addPoll()"><jb-icon name="plus" [size]="13" /> Add a reading</button>
            <p class="help">{{ pollHelp() }}</p>
          </div>

          @if (m.type === 'custom_uart' && proto() !== 'modbus') {
            <div class="sec"><h5>WHEN IT SAYS SOMETHING BY ITSELF <small class="faint">(also usable as a Logic trigger)</small></h5>
              @for (l of m.listens ?? []; track $index; let i = $index) {
                <div class="row">
                  <span>contains</span><input class="input mono grow" [value]="l.match" placeholder="RING   or   TEMP={n}" (change)="setListen(i, { match: $any($event.target).value })" aria-label="Text" />
                  <span>→</span>
                  <select class="input" (change)="setListenV(i, $any($event.target).value)" aria-label="Datastream">
                    <option value="" [selected]="l.v === undefined">Only a Logic trigger</option>
                    @for (s of t.datastreams; track s.pin) { <option [value]="s.pin" [selected]="l.v === s.pin">V{{ s.pin }} · {{ s.name }}</option> }
                    <option value="new">+ New datastream</option>
                  </select>
                  <button class="btn ghost sm icon" (click)="removeListen(i)" aria-label="Remove"><jb-icon name="x" [size]="12" /></button>
                </div>
              }
              <button class="btn ghost sm" (click)="addListen()"><jb-icon name="plus" [size]="13" /> Add a message</button>
              <p class="help">{{ '{n}' }} takes the number at that spot (TEMP={{ '{n}' }} → 24.5); without it the datastream gets 1.</p>
            </div>
          }
        }

        <!-- Console -->
        @if (d.console) {
          <div class="sec"><h5>CONSOLE <small class="faint">(test it live from a Terminal widget)</small></h5>
            <div class="grid">
              <label class="field"><span class="label">Console datastream</span>
                <select class="input" (change)="bindCon($any($event.target).value)" aria-label="Console datastream">
                  <option value="" [selected]="m.con === undefined">No console</option>
                  @for (s of textStreams(); track s.pin) { <option [value]="s.pin" [selected]="m.con === s.pin">V{{ s.pin }} · {{ s.name }}</option> }
                  <option value="new">+ New text datastream</option>
                </select></label>
              <p class="help span">What you type in the Terminal goes to the module {{ d.bus === 'uart' ? 'as is' : '(hex bytes; "scan" lists I2C addresses)' }}; its replies come back. Logs also show in the Serial Monitor.</p>
            </div>
          </div>
        }

        @if (d.power) { <p class="msg"><jb-icon name="bolt" [size]="13" /> {{ d.power }}</p> }
      }
    </div>`,
  styles: `
    .how { margin: 4px 0 10px; padding: 8px 12px; border-radius: var(--radius-md); font-size: 13px; line-height: 1.5; color: var(--text-muted);
      background: color-mix(in srgb, var(--c-primary, #ff5b1f) 7%, transparent); }
    .mod { border: 1px solid var(--border); border-radius: var(--radius-lg); box-shadow: inset 3px 0 0 var(--c); margin-top: var(--sp-3); }
    .head { display: flex; align-items: center; gap: 8px; padding: 8px 10px; }
    .tog { border: 0; background: color-mix(in srgb, var(--c) 18%, transparent); color: var(--c); width: 30px; height: 30px; border-radius: var(--radius-md); cursor: pointer; display: grid; place-items: center; flex: none; }
    .name { width: 150px; height: 30px; font-weight: 600; }
    .type { flex: 1; font-size: 12.5px; color: var(--text-muted); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .badge.warn { display: inline-flex; gap: 3px; align-items: center; font-size: 11px; padding: 1px 7px; border-radius: var(--radius-sm); color: var(--c-warning); background: color-mix(in srgb, var(--c-warning) 12%, transparent); }
    .mod.open { padding-bottom: 10px; }
    .mod.open > :not(.head) { margin-left: 14px; margin-right: 14px; }
    .hint { margin: 0 0 6px; font-size: 12.5px; color: var(--text-muted); }
    .sec { border-top: 1px dashed var(--border); padding-top: 8px; margin-top: 8px; }
    h5 { margin: 0 0 6px; font: 700 10px var(--font-mono); letter-spacing: .14em; color: var(--text-faint); }
    h5 small { letter-spacing: 0; font-weight: 400; text-transform: none; font-family: var(--font-body); }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 8px 12px; align-items: start; }
    .field { display: flex; flex-direction: column; gap: 3px; }
    .field.wide, .span { grid-column: 1 / -1; }
    .field.narrow { max-width: 260px; }
    .field small { font-size: 11px; line-height: 1.3; }
    .label small { text-transform: none; letter-spacing: 0; font-weight: 400; }
    .label.sub { margin: 8px 0 4px; }
    .input { height: 32px; }
    .ro { font-size: 12.5px; color: var(--text-muted); padding: 7px 0; }
    .check { display: flex; flex-direction: row; align-items: center; gap: 6px; font-size: 12.5px; cursor: pointer; white-space: nowrap; }
    .check input { accent-color: var(--c-primary); }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { font-size: 12px; padding: 3px 9px; border-radius: var(--radius-sm); border: 1px solid var(--border); cursor: pointer; display: inline-flex; gap: 5px; align-items: center; }
    .chip input { display: none; }
    .chip.on { border-color: var(--c); background: color-mix(in srgb, var(--c) 22%, transparent); font-weight: 600; }
    .chip.on::before { content: '✓'; font-weight: 800; color: var(--c); }
    .chip:not(.on) { color: var(--text-muted); }
    .row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 6px; font-size: 12.5px; color: var(--text-muted); }
    .row .input { width: auto; min-width: 0; }
    .row .grow { flex: 1 1 180px; }
    .row .num { width: 76px; }
    .row .reg { width: 80px; }
    .row .exp { width: 110px; }
    .poll { border: 1px solid var(--border); border-radius: var(--radius-md); padding: 8px 8px 2px; margin-bottom: 8px; background: var(--surface); }
    .protos { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 6px; margin-bottom: 8px; }
    .proto { text-align: left; border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: var(--radius-md); padding: 7px 9px; cursor: pointer; display: flex; flex-direction: column; gap: 2px; font: 500 13px var(--font-body); }
    .proto small { color: var(--text-faint); font-size: 11px; line-height: 1.3; }
    .proto.on { border-color: var(--c); background: color-mix(in srgb, var(--c) 12%, var(--surface)); }
    .help { margin: 6px 0 0; font-size: 11.5px; color: var(--text-faint); line-height: 1.4; }
    .msg { display: flex; align-items: flex-start; gap: 5px; font-size: 12px; color: var(--text-muted); margin: 6px 0 0; }
    .msg.bad { color: var(--c-warning); }
  `,
})
export class ModuleCard {
  readonly module = input.required<IoModule>();
  readonly template = input.required<Template>();
  readonly pinOptions = input.required<PinOption[]>();
  readonly issues = input<string[]>([]);
  readonly startOpen = input(false);
  readonly edit = output<Edit>();
  readonly remove = output<void>();

  protected readonly open = signal(false);
  protected readonly protos = PROTOS;
  protected readonly types = TYPES;
  protected readonly bauds = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
  protected readonly frames = ['8N1', '8E1', '8O1', '8N2', '7E1', '7O1'];
  protected readonly eols = [{ value: '\r\n', label: 'CR LF (\\r\\n)' }, { value: '\r', label: 'CR (\\r)' }, { value: '\n', label: 'LF (\\n)' }, { value: '', label: 'None' }];

  protected readonly def = computed(() => moduleSpec(this.module()));
  protected readonly dirs = SENSOR_DIRS;
  /** Drive module: can it avoid obstacles (anything but a single motor)? */
  protected readonly canAvoid = computed(() => this.module().type === 'drive' && (this.module().opt?.['layout'] ?? 'diff2') !== 'single');
  protected readonly numStreams = computed(() => this.template().datastreams.filter((d) => d.dataType === 'int' || d.dataType === 'double'));
  /** Distance sensors that read too slowly to steer by. */
  protected readonly slowSensors = computed(() => {
    const io = this.io(), out: { id: string; name: string; every: number }[] = [];
    for (const s of this.module().sens ?? []) {
      const src = (io.modules ?? []).find((x) => Object.values(x.out ?? {}).includes(s.v));
      const every = src ? src.every ?? moduleDef(src.type).every ?? 5 : 0;
      if (src && every > 0.2 && !out.some((o) => o.id === src.id)) out.push({ id: src.id, name: src.name?.trim() || moduleDef(src.type).short, every });
    }
    return out;
  });
  protected readonly color = computed(() => moduleColor(this.module()));
  protected readonly io = computed<IoConfig>(() => this.template().io ?? {});
  protected readonly proto = computed<CustomProto>(() => this.module().proto ?? 'line');
  /** How readings are asked for: text replies, raw bytes, Modbus, I2C registers or SPI bytes. */
  protected readonly bus = computed(() => {
    const m = this.module();
    if (m.type === 'custom_i2c') return 'i2c';
    if (m.type === 'custom_spi') return 'spi';
    const p = this.proto();
    return p === 'raw' ? 'raw' : p === 'modbus' ? 'modbus' : 'text';
  });
  protected readonly textStreams = computed(() => this.template().datastreams.filter((d) => d.dataType === 'string'));

  ngOnInit() { this.open.set(this.startOpen()); }

  protected hex(n: number) { return hex2(n); }
  protected parseNum(s: string) { const n = s.trim().toLowerCase().startsWith('0x') ? parseInt(s, 16) : Number(s); return Number.isFinite(n) ? n : 0; }
  protected parseOpt(s: string) { return s.trim() === '' ? undefined : this.parseNum(s); }
  protected typeLabel(t: string) {
    return ({ u8: '1 byte', s8: '1 byte ±', u16: '2 bytes', s16: '2 bytes ±', u32: '4 bytes', s32: '4 bytes ±', f32: 'float' } as Record<string, string>)[t];
  }
  protected sendHint() {
    switch (this.bus()) {
      case 'i2c': return 'hex bytes: 01 80';
      case 'spi': return 'hex bytes: 9F 00 00';
      case 'raw': return 'hex bytes: FF 01 86 00 00 00 00 00 79';
      default: return this.proto() === 'at' ? 'AT+CSQ' : 'READ';
    }
  }
  protected pollHelp() {
    switch (this.bus()) {
      case 'text': return 'Example: send AT+CSQ, reply "+CSQ: 18,0", number after "+CSQ: {n}," → 18. {V2} in a command sends the value of V2.';
      case 'raw': return 'Example (MH-Z19): send FF 01 86 00 00 00 00 00 79, 9 bytes back, from byte 2, 2 bytes → CO₂ ppm.';
      case 'modbus': return 'Example (soil sensor): device 1, holding reg 0, 2 bytes, × 0.1 → moisture %. CRC is added and checked for you.';
      case 'i2c': return 'Example (LM75 temperature): read reg 0x00, 2 bytes, >> 5, × 0.125 → °C. 1-byte ± and 2-byte ± numbers can be negative.';
      default: return 'Example (MAX31855): send 00 00 00 00, 4 bytes back, from byte 0, 2 bytes ±, >> 2, × 0.25 → °C.';
    }
  }

  /* ---------- edits ---------- */
  private change(fn: Edit) { this.edit.emit(fn); }
  protected set(patch: Partial<IoModule>) {
    this.change((m) => {
      Object.assign(m, patch);
      for (const k of Object.keys(patch) as (keyof IoModule)[]) if (m[k] === undefined) delete m[k];
    });
  }
  protected setPin(key: string, value: string) {
    this.change((m) => {
      m.pins ??= {};
      if (value === '') delete m.pins[key]; else m.pins[key] = +value;
    });
  }
  protected setOpt(key: string, value: string | number | boolean, numeric = false) {
    this.change((m) => {
      m.opt ??= {};
      m.opt[key] = numeric && typeof value === 'string' ? +value : (typeof value === 'number' && Number.isNaN(value) ? 0 : value);
      if (moduleDef(m.type).dyn) {   // pins of another driver / wheel layout: drop the ones that no longer exist
        const keep = new Set((moduleSpec(m).pins ?? []).map((p) => p.key));
        for (const k of Object.keys(m.pins ?? {})) if (!keep.has(k)) delete m.pins![k];
        const ins = new Set((moduleSpec(m).inputs ?? []).map((p) => p.key));
        for (const k of Object.keys(m.in ?? {})) if (!ins.has(k)) delete m.in![k];
      }
    });
  }

  /* ---------- drive: distance sensors ---------- */
  protected addSens() {
    this.change((m, t) => {
      const used = new Set((m.sens ?? []).map((s) => s.v));
      const dist = (t.io?.modules ?? []).flatMap((x) => Object.values(x.out ?? {})).filter((v) => {
        const d = t.datastreams.find((s) => s.pin === v);
        return d && (d.unit === 'cm' || d.unit === 'mm' || /dist/i.test(d.name));
      });
      const v = dist.find((x) => !used.has(x)) ?? this.numStreams().find((x) => !used.has(x.pin))?.pin ?? this.numStreams()[0].pin;
      const taken = new Set((m.sens ?? []).map((s) => s.dir));
      const dir = (['f', 'l', 'r', 'fl', 'fr', 'b'] as const).find((d) => !taken.has(d)) ?? 'f';
      (m.sens ??= []).push({ v, dir });
      m.in ??= {};
      if (m.in['mode'] === undefined) m.in['mode'] = addDatastream(t, 'Avoid obstacles', { dataType: 'bool', min: 0, max: 1, writable: true });
    });
  }
  protected setSens(i: number, patch: Partial<{ v: number; dir: 'f' | 'fl' | 'fr' | 'l' | 'r' | 'b' }>) { this.change((m) => Object.assign(m.sens![i], patch)); }
  protected removeSens(i: number) { this.change((m) => { m.sens!.splice(i, 1); if (!m.sens!.length) delete m.sens; }); }
  protected readonly slowNames = computed(() => this.slowSensors().map((s) => `${s.name} (every ${s.every} s)`).join(', '));
  protected speedUp() {
    const ids = new Set(this.slowSensors().map((s) => s.id));
    this.change((_m, t) => { for (const x of t.io?.modules ?? []) if (ids.has(x.id)) x.every = 0.1; });
  }
  private newDs(t: Template, r: ModReading, writable = false) {
    return addDatastream(t, r.label, { dataType: r.dataType ?? 'double', min: r.min, max: r.max, unit: r.unit, decimals: r.decimals, writable });
  }
  protected bindOut(r: ModReading, value: string) {
    this.change((m, t) => {
      m.out ??= {};
      if (value === '') delete m.out[r.key];
      else m.out[r.key] = value === 'new' ? this.newDs(t, r) : +value;
    });
  }
  protected bindIn(r: ModReading, value: string) {
    this.change((m, t) => {
      m.in ??= {};
      if (value === '') delete m.in[r.key];
      else m.in[r.key] = value === 'new' ? this.newDs(t, r, true) : +value;
    });
  }
  protected bindCon(value: string) {
    this.change((m, t) => {
      if (value === '') delete m.con;
      else m.con = value === 'new' ? addDatastream(t, 'Console', { dataType: 'string', writable: true }) : +value;
    });
  }
  protected toggleShare(v: number) {
    this.change((m) => {
      const s = new Set(m.share ?? []);
      if (s.has(v)) s.delete(v); else s.add(v);
      m.share = [...s].sort((a, b) => a - b);
    });
  }
  protected addRecv() { this.change((m, t) => (m.recv ??= []).push({ from: 0, to: t.datastreams[0]?.pin ?? 0 })); }
  protected setRecv(i: number, patch: Partial<{ from: number; to: number }>) { this.change((m) => Object.assign(m.recv![i], patch)); }
  protected removeRecv(i: number) { this.change((m) => m.recv!.splice(i, 1)); }

  protected addStep() {
    this.change((m) => (m.init ??= []).push(m.type === 'custom_uart' ? { send: this.proto() === 'at' ? 'AT' : '', expect: this.proto() === 'at' ? 'OK' : undefined, ms: 1000 } : { send: '', reg: m.type === 'custom_i2c' ? 0 : undefined, ms: 10 }));
  }
  protected setStep(i: number, patch: Partial<CustomStep>) {
    this.change((m) => { Object.assign(m.init![i], patch); for (const k of Object.keys(patch) as (keyof CustomStep)[]) if (m.init![i][k] === undefined) delete m.init![i][k]; });
  }
  protected removeStep(i: number) { this.change((m) => m.init!.splice(i, 1)); }

  protected addPoll() {
    this.change((m, t) => {
      const base: CustomPoll = { every: 5, send: '', v: 0, scale: 1, dec: 2 };
      if (this.bus() === 'modbus') Object.assign(base, { id: 1, fn: 3, reg: 0, type: 'u16' });
      if (this.bus() === 'i2c') Object.assign(base, { reg: 0, len: 2, type: 'u16' });
      if (this.bus() === 'raw' || this.bus() === 'spi') Object.assign(base, { len: this.bus() === 'raw' ? 9 : 2, at: 0, type: 'u16' });
      base.v = addDatastream(t, 'Reading', { dataType: 'double', min: 0, max: 100, decimals: 2 });
      (m.polls ??= []).push(base);
    });
  }
  protected setPoll(i: number, patch: Partial<CustomPoll>) {
    this.change((m) => {
      const p = m.polls![i];
      Object.assign(p, patch);
      if (p.scale !== undefined && Number.isNaN(p.scale)) p.scale = 1;
      for (const k of Object.keys(patch) as (keyof CustomPoll)[]) if (p[k] === undefined) delete p[k];
    });
  }
  protected setPollV(i: number, value: string) {
    this.change((m, t) => (m.polls![i].v = value === 'new' ? addDatastream(t, 'Reading', { dataType: 'double', min: 0, max: 100, decimals: 2 }) : +value));
  }
  protected removePoll(i: number) { this.change((m) => m.polls!.splice(i, 1)); }

  protected addListen() { this.change((m) => (m.listens ??= []).push({ match: '' })); }
  protected setListen(i: number, patch: { match: string }) { this.change((m) => Object.assign(m.listens![i], patch)); }
  protected setListenV(i: number, value: string) {
    this.change((m, t) => {
      const l = m.listens![i];
      if (value === '') delete l.v;
      else l.v = value === 'new' ? addDatastream(t, 'Message', { dataType: 'double', min: 0, max: 100, decimals: 2 }) : +value;
    });
  }
  protected removeListen(i: number) { this.change((m) => m.listens!.splice(i, 1)); }
}
