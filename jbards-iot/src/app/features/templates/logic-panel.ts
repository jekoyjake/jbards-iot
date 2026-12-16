import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import {
  BoardRule, CompareOp, Datastream, IoConfig, IoPin, RuleAction, RuleActionType, RuleCondition, RuleTrigger, RuleTriggerType, Template,
} from '../../core/models';
import { ioMode } from '../../core/esp32-pins';
import { ModCommand, displayCols, displayLines, moduleDef, moduleName, moduleSpec } from '../../core/modules-catalog';
import { Icon } from '../../shared/icon';

type Group = 'when' | 'if' | 'then';
interface PaletteItem { group: Group; kind: string; label: string; icon: string; hint: string; m?: string; cmd?: string; }
type Drag =
  | { src: 'palette'; item: PaletteItem }
  | { src: 'action'; rule: number; idx: number }
  | { src: 'cond'; rule: number; idx: number };
type Over = { rule: number; zone: 'when' | 'if' | 'then' | 'new'; idx?: number } | null;

/** Must match MAX_SETUP_BYTES in the firmware and the server's limit on io_config. */
const MAX_BYTES = 7900;

const PALETTE: PaletteItem[] = [
  { group: 'when', kind: 'on', label: 'Turns ON', icon: 'power', hint: 'Button pressed, switch turned on' },
  { group: 'when', kind: 'off', label: 'Turns OFF', icon: 'power', hint: 'Button released, switch turned off' },
  { group: 'when', kind: 'change', label: 'Changes', icon: 'refresh', hint: 'Any change, either way' },
  { group: 'when', kind: 'above', label: 'Goes above', icon: 'thermo', hint: 'A reading rises past a number' },
  { group: 'when', kind: 'below', label: 'Drops below', icon: 'droplet', hint: 'A reading falls past a number' },
  { group: 'when', kind: 'every', label: 'Every…', icon: 'refresh', hint: 'Repeats on a timer' },
  { group: 'when', kind: 'time', label: 'At a time', icon: 'clock', hint: 'Daily at HH:MM (needs the clock from the internet once)' },
  { group: 'when', kind: 'boot', label: 'Board starts', icon: 'play', hint: 'Once, every time the board powers on' },
  { group: 'when', kind: 'msg', label: 'A module says…', icon: 'terminal', hint: 'An SMS arrives, a card is scanned, a remote button, a serial message…' },
  { group: 'if', kind: 'cond', label: 'Only if…', icon: 'selector', hint: 'Extra check that must be true' },
  { group: 'then', kind: 'on', label: 'Turn ON', icon: 'power', hint: 'Switch an output on' },
  { group: 'then', kind: 'off', label: 'Turn OFF', icon: 'power', hint: 'Switch an output off' },
  { group: 'then', kind: 'toggle', label: 'Toggle', icon: 'refresh', hint: 'ON becomes OFF, OFF becomes ON' },
  { group: 'then', kind: 'pulse', label: 'ON for a while', icon: 'zap', hint: 'On, then off by itself after some seconds' },
  { group: 'then', kind: 'set', label: 'Set a value', icon: 'sliders', hint: 'Dimmer level, servo angle, any number' },
  { group: 'then', kind: 'wait', label: 'Wait', icon: 'clock', hint: 'Pause before the next block' },
];

const GROUP_TITLE: Record<Group, string> = { when: 'When', if: 'Only if', then: 'Then do' };

/**
 * Logic tab: drag-and-drop rules that the JBards firmware runs on the board itself,
 * so they keep working without WiFi or internet. Stored in io_config.rules and
 * delivered to boards together with the pin setup.
 */
@Component({
  selector: 'jb-logic-panel',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!isEsp32()) {
      <div class="card notice"><jb-icon name="alert" [size]="18" />
        <div><b>On-board logic needs an ESP32 board running the JBards firmware.</b>
          <p class="text-sm muted">Pick your ESP32 chip in the Hardware tab first.</p></div></div>
    } @else if (!pins().length) {
      <div class="card notice"><jb-icon name="info" [size]="18" />
        <div><b>Set up your pins first.</b>
          <p class="text-sm muted">Rules use what's wired to the board: add your buttons, relays and sensors in the Hardware tab, then come back here.</p></div></div>
    }

    <div class="intro card">
      <jb-icon name="workflow" [size]="20" />
      <div>
        <b>These rules run on the board itself, so they keep working without WiFi or internet.</b>
        <p class="text-sm muted">Drag blocks from the left into a rule, or tap a block to add it to the selected rule. Save, and boards pick the rules up within seconds. For notifications, webhooks or controlling other devices, use <b>Automations</b>.</p>
      </div>
      <div class="size" [class.full]="sizePct() > 90" [title]="bytes() + ' of ' + MAX_BYTES + ' bytes'">
        <span class="text-xs faint">Board memory</span>
        <div class="bar"><i [style.width.%]="sizePct()"></i></div>
        <span class="text-xs mono">{{ sizePct() }}%</span>
      </div>
    </div>

    <div class="layout">
      <aside class="palette card" aria-label="Blocks">
        @for (g of groups; track g) {
          <div class="pg">
            <div class="ph {{ g }}">{{ GROUP_TITLE[g] }}</div>
            @for (p of paletteOf(g); track p.group + p.kind + (p.m ?? '') + (p.cmd ?? '')) {
              @if (p.m && p.cmd === firstCmd(p.m)) { <div class="pmod">{{ modName(p.m) }}</div> }
              <button type="button" class="pitem {{ g }}" draggable="true" [title]="p.hint"
                      (dragstart)="startDrag($event, { src: 'palette', item: p })" (dragend)="endDrag()" (click)="tapAdd(p)">
                <jb-icon [name]="p.icon" [size]="14" /> {{ p.label }}
              </button>
            }
          </div>
        }
        @if (contacts().length || hasGsm()) {
          <div class="pg">
            <div class="ph then">CONTACTS</div>
            @for (n of contacts(); track n) {
              <div class="ctc"><jb-icon name="user" [size]="13" /> <span class="grow">{{ n }}</span><button type="button" (click)="removeContact(n)" [attr.aria-label]="'Remove ' + n">×</button></div>
            } @empty { <p class="faint small">None yet. Add one from a Send SMS block (+ who → + New contact).</p> }
            <p class="faint small">Numbers are set per device: Devices → the device → Settings.</p>
          </div>
        }
      </aside>

      <div class="rules">
        @for (r of rules(); track r.id; let ri = $index) {
          <article class="rule card" [class.selected]="selectedId() === r.id" [class.off]="!r.on" (click)="selectedId.set(r.id)">
            <header>
              <label class="switch" (click)="$event.stopPropagation()">
                <input type="checkbox" [checked]="r.on" (change)="setRule(ri, { on: $any($event.target).checked })" [attr.aria-label]="'Enable ' + r.name" />
                <span></span>
              </label>
              <input class="name" [value]="r.name" (change)="setRule(ri, { name: $any($event.target).value || 'Rule' })" aria-label="Rule name" maxlength="31" />
              <span class="badge"><jb-icon name="cpu" [size]="12" /> runs on board</span>
              <button type="button" class="btn ghost sm icon" (click)="removeRule(ri)" aria-label="Delete rule"><jb-icon name="trash" [size]="14" /></button>
            </header>

            <!-- WHEN -->
            <div class="zone when" [class.over]="isOver(ri, 'when')"
                 (dragover)="dragOver($event, ri, 'when')" (dragleave)="over.set(null)" (drop)="drop($event, ri, 'when')">
              <span class="zl">WHEN</span>
              @if (r.when; as w) {
                <div class="blk when">
                  <jb-icon [name]="triggerIcon(w.type)" [size]="14" />
                  @switch (w.type) {
                    @case ('every') {
                      <span>Every</span>
                      <input class="input mono num" type="number" min="1" [value]="everyAmount(w.secs)" (change)="setEvery(ri, $any($event.target).valueAsNumber, everyUnit(w.secs))" aria-label="How often" />
                      <select class="input" (change)="setEvery(ri, everyAmount(w.secs), +$any($event.target).value)" aria-label="Unit">
                        <option value="1" [selected]="everyUnit(w.secs) === 1">seconds</option>
                        <option value="60" [selected]="everyUnit(w.secs) === 60">minutes</option>
                        <option value="3600" [selected]="everyUnit(w.secs) === 3600">hours</option>
                      </select>
                    }
                    @case ('time') {
                      <span>At</span>
                      <input class="input mono" type="time" [value]="w.at ?? '07:00'" (change)="setWhen(ri, { at: $any($event.target).value })" aria-label="Time" />
                      <span class="days">
                        @for (d of dayNames; track $index) {
                          <button type="button" [class.on]="(w.days ?? allDays).includes($index)" (click)="toggleDay(ri, $index)" [attr.aria-pressed]="(w.days ?? allDays).includes($index)">{{ d }}</button>
                        }
                      </span>
                    }
                    @case ('boot') { <span>The board starts (power on or restart)</span> }
                    @case ('msg') {
                      <select class="input ds" (change)="setWhen(ri, { m: $any($event.target).value })" aria-label="Module">
                        @if (!modById(w.m)) { <option selected disabled>Pick a module…</option> }
                        @for (m of talkers(); track m.id) { <option [value]="m.id" [selected]="m.id === w.m">{{ modName(m.id) }}</option> }
                      </select>
                      <span>says something with</span>
                      <input class="input mono text" [value]="w.text ?? ''" placeholder="anything" maxlength="60" (change)="setWhen(ri, { text: $any($event.target).value })" aria-label="Text it contains" />
                      @if (modById(w.m); as mm) { <span class="break"></span><span class="faint small">{{ saysHint(mm.type) }}@if (mm.type === 'gsm' && mm.opt?.['only'] !== false) { Only SMS and calls from the device's contacts count (Hardware tab → SIM800L → "Only obey my contacts"). }</span> }
                    }
                    @default {
                      <select class="input ds" (change)="setWhen(ri, { v: +$any($event.target).value })" aria-label="Datastream">
                        @if (!streamOf(w.v)) { <option selected disabled>Pick a datastream…</option> }
                        @for (s of streams(); track s.pin) { <option [value]="s.pin" [selected]="s.pin === w.v">{{ dsLabel(s) }}</option> }
                      </select>
                      <span>{{ triggerVerb(w.type) }}</span>
                      @if (w.type === 'above' || w.type === 'below') {
                        <input class="input mono num" type="number" step="any" [value]="w.x ?? 0" (change)="setWhen(ri, { x: $any($event.target).valueAsNumber })" aria-label="Threshold" />
                      }
                    }
                  }
                  <button type="button" class="x" (click)="setRuleWhen(ri, null)" aria-label="Remove trigger"><jb-icon name="x" [size]="12" /></button>
                </div>
              } @else {
                <span class="zhint">Drop a <b>When</b> block here</span>
              }
            </div>

            <!-- ONLY IF -->
            <div class="zone if" [class.over]="isOver(ri, 'if')" [class.compact]="!(r.if ?? []).length && dragGroup() !== 'if'"
                 (dragover)="dragOver($event, ri, 'if')" (dragleave)="over.set(null)" (drop)="drop($event, ri, 'if')">
              <span class="zl">ONLY IF</span>
              @for (c of r.if ?? []; track $index; let ci = $index) {
                <div class="blk if" draggable="true" (dragstart)="startDrag($event, { src: 'cond', rule: ri, idx: ci })" (dragend)="endDrag()">
                  <select class="input ds" (change)="setCond(ri, ci, { v: +$any($event.target).value })" aria-label="Datastream">
                    @if (!streamOf(c.v)) { <option selected disabled>Pick a datastream…</option> }
                    @for (s of streams(); track s.pin) { <option [value]="s.pin" [selected]="s.pin === c.v">{{ dsLabel(s) }}</option> }
                  </select>
                  @if (isBool(c.v)) {
                    <select class="input" (change)="setCond(ri, ci, { op: '==', x: +$any($event.target).value })" aria-label="State">
                      <option value="1" [selected]="c.x === 1">is ON</option><option value="0" [selected]="c.x !== 1">is OFF</option></select>
                  } @else {
                    <select class="input mono op" (change)="setCond(ri, ci, { op: $any($event.target).value })" aria-label="Comparison">
                      @for (o of ops; track o) { <option [value]="o" [selected]="o === c.op">{{ o }}</option> }</select>
                    <input class="input mono num" type="number" step="any" [value]="c.x" (change)="setCond(ri, ci, { x: $any($event.target).valueAsNumber })" aria-label="Value" />
                  }
                  <button type="button" class="x" (click)="removeCond(ri, ci)" aria-label="Remove condition"><jb-icon name="x" [size]="12" /></button>
                </div>
              }
              @if (!(r.if ?? []).length) { <span class="zhint">Optional: drop <b>Only if</b> here</span> }
            </div>

            <!-- THEN -->
            <div class="zone then" [class.over]="isOver(ri, 'then')"
                 (dragover)="dragOver($event, ri, 'then', r.do.length)" (dragleave)="over.set(null)" (drop)="drop($event, ri, 'then')">
              <span class="zl">THEN</span>
              <ol class="acts">
                @for (a of r.do; track $index; let ai = $index) {
                  <li class="blk then" [class.insert]="isOver(ri, 'then', ai)" draggable="true"
                      (dragstart)="startDrag($event, { src: 'action', rule: ri, idx: ai })" (dragend)="endDrag()"
                      (dragover)="dragOver($event, ri, 'then', ai); $event.stopPropagation()" (drop)="drop($event, ri, 'then', ai); $event.stopPropagation()">
                    <span class="grip" aria-hidden="true"><jb-icon name="move" [size]="12" /></span>
                    <span class="n mono">{{ ai + 1 }}</span>
                    @switch (a.type) {
                      @case ('cmd') {
                        @let c = cmdOf(a);
                        @let mm = modById(a.m);
                        <span>{{ c?.verb ?? 'Send to' }}</span>
                        <span class="mchip">{{ mm ? modName(mm.id) : 'missing module' }}</span>
                        @if (c?.arg === 'phone' || c?.arg === 'call') {
                          <span>to</span>
                          @for (who of recips(a); track $index; let k = $index) {
                            @if (who.startsWith('@')) {
                              <span class="rchip" [class.bad]="!contacts().includes(who.slice(1))" [title]="contacts().includes(who.slice(1)) ? 'Each device has its own number for ' + who.slice(1) + ' (Devices → the device → Settings)' : 'This contact was removed'">{{ who.slice(1) }}<button type="button" (click)="dropRecip(ri, ai, k)" aria-label="Remove">×</button></span>
                            } @else if (who === SENDER) {
                              <span class="rchip" title="Replies to the number that sent the SMS or called">the sender<button type="button" (click)="dropRecip(ri, ai, k)" aria-label="Remove">×</button></span>
                            } @else {
                              <span class="rchip num"><input class="input mono phone" type="tel" [value]="who" placeholder="+639171234567" maxlength="20" (change)="setRecip(ri, ai, k, cleanNumber($any($event.target).value))" aria-label="Phone number" /><button type="button" (click)="dropRecip(ri, ai, k)" aria-label="Remove">×</button></span>
                            }
                          }
                          @if (c?.arg === 'phone' || !recips(a).length) {
                            <select class="input ins" (change)="addRecip(ri, ai, $any($event.target))" aria-label="Add who to send to">
                              <option value="" selected>+ who</option>
                              @for (n of contacts(); track n) { @if (!recips(a).includes('@' + n)) { <option [value]="'@' + n">{{ n }}</option> } }
                              @if (canReply(r) && !recips(a).includes(SENDER)) { <option [value]="SENDER">The sender (reply)</option> }
                              <option value="#">A phone number…</option>
                              <option value="+">+ New contact…</option>
                            </select>
                          }
                        }
                        @switch (c?.arg) {
                          @case ('x') {
                            <input class="input mono num" type="number" step="any" [attr.min]="c!.min" [attr.max]="c!.max" [value]="a.x ?? c!.def ?? 0" (change)="setAct(ri, ai, { x: $any($event.target).valueAsNumber })" [attr.aria-label]="c!.argLabel ?? 'Value'" />
                            @if (c!.argLabel) { <span class="faint">{{ c!.argLabel }}</span> }
                          }
                          @case ('color') {
                            <input class="input color" type="color" [value]="a.text ?? '#ff8800'" (change)="setAct(ri, ai, { text: $any($event.target).value })" aria-label="Colour" />
                            <span class="mono faint">{{ a.text }}</span>
                          }
                          @case ('call') {
                            <span>for</span><input class="input mono num" type="number" min="5" max="120" [value]="a.x ?? 20" (change)="setAct(ri, ai, { x: $any($event.target).valueAsNumber })" aria-label="Seconds" /><span>s</span>
                          }
                          @case ('none') {}
                          @default {
                            @if (c?.arg === 'line') {
                              <span>line</span>
                              <select class="input" (change)="setAct(ri, ai, { line: +$any($event.target).value })" aria-label="Line">
                                @for (n of linesOf(a.m); track n) { <option [value]="n" [selected]="(a.line ?? 1) === n">{{ n }}</option> }
                              </select>
                            }
                            @if (c?.arg === 'reg') {
                              <span>reg</span>
                              <input class="input mono num" [value]="a.reg === undefined ? '' : '0x' + a.reg.toString(16).toUpperCase().padStart(2, '0')" placeholder="0x00" (change)="setAct(ri, ai, { reg: parseNum($any($event.target).value) })" aria-label="Register" />
                            }
                            <span class="break"></span>
                            <input class="input text" [class.mono]="c?.arg !== 'phone'" [value]="a.text ?? ''" [attr.maxlength]="c?.arg === 'phone' ? 160 : 200" [placeholder]="textHint(c)"
                                   (change)="setAct(ri, ai, { text: $any($event.target).value })" aria-label="Text" />
                            <select class="input ins" (change)="insertValue(ri, ai, $any($event.target))" aria-label="Insert a live value">
                              <option value="" selected>+ value</option>
                              @for (s of streams(); track s.pin) { <option [value]="s.pin">V{{ s.pin }} · {{ s.name }}</option> }
                            </select>
                            @if (c?.arg === 'phone') { <span class="count mono">{{ (a.text ?? '').length }}/160</span> }
                            @else if (c?.cmd === 'show') {
                              <span class="count mono" [class.over]="preview(a.text).length > colsOf(a.m)" [title]="'About what the screen shows (' + colsOf(a.m) + ' characters)'">{{ preview(a.text) }}</span>
                            }
                          }
                        }
                      }
                      @case ('wait') {
                        <span>Wait</span>
                        <input class="input mono num" type="number" min="0.1" step="any" [value]="a.secs ?? 1" (change)="setAct(ri, ai, { secs: $any($event.target).valueAsNumber })" aria-label="Seconds" />
                        <span>seconds</span>
                      }
                      @default {
                        <span>{{ a.type === 'set' && isBool(a.v) ? 'Turn' : actionVerb(a.type) }}</span>
                        <select class="input ds" (change)="setAct(ri, ai, { v: +$any($event.target).value })" aria-label="Output">
                          @if (!streamOf(a.v)) { <option selected disabled>Pick an output…</option> }
                          @for (s of targets(); track s.pin) { <option [value]="s.pin" [selected]="s.pin === a.v">{{ dsLabel(s) }}</option> }
                        </select>
                        @if (a.type === 'set' || a.type === 'pulse') {
                          @if (isBool(a.v)) {
                            <select class="input" (change)="setAct(ri, ai, { x: +$any($event.target).value })" aria-label="State">
                              <option value="1" [selected]="(a.x ?? 1) === 1">ON</option><option value="0" [selected]="(a.x ?? 1) !== 1">OFF</option></select>
                          } @else {
                            <span>to</span>
                            <input class="input mono num" type="number" step="any" [value]="a.x ?? 0" (change)="setAct(ri, ai, { x: $any($event.target).valueAsNumber })" aria-label="Value" />
                          }
                        }
                        @if (a.type === 'pulse') {
                          <span>for</span>
                          <input class="input mono num" type="number" min="0.1" step="any" [value]="a.secs ?? 5" (change)="setAct(ri, ai, { secs: $any($event.target).valueAsNumber })" aria-label="Seconds" />
                          <span>s, then OFF</span>
                        }
                      }
                    }
                    <button type="button" class="x" (click)="removeAct(ri, ai)" aria-label="Remove block"><jb-icon name="x" [size]="12" /></button>
                  </li>
                }
              </ol>
              @if (!r.do.length) { <span class="zhint">Drop <b>Then</b> blocks here: they run top to bottom</span> }
            </div>

            @for (msg of issues()[ri]; track msg) { <p class="issue"><jb-icon name="alert" [size]="13" /> {{ msg }}</p> }
          </article>
        }

        <div class="newrule" [class.over]="isOver(-1, 'new')" (dragover)="dragOver($event, -1, 'new')" (dragleave)="over.set(null)" (drop)="drop($event, -1, 'new')">
          <button type="button" class="btn primary" (click)="addRule()" [disabled]="!isEsp32()"><jb-icon name="plus" [size]="14" /> New rule</button>
          <span class="text-sm faint">or drop a <b>When</b> block here</span>
        </div>

        @if (!rules().length) {
          <div class="example card">
            <b>Example:</b> <span class="muted">When <i>Button 1</i> turns ON → Toggle <i>Output 1</i>. Press once = on, press again = off, with or without internet.</span>
            <button type="button" class="btn sm" (click)="addExample()" [disabled]="!isEsp32()">Add this example</button>
          </div>
        }
      </div>
    </div>`,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--sp-4); }
    .notice { display: flex; gap: var(--sp-3); align-items: flex-start; border-color: color-mix(in srgb, var(--c-warning) 40%, var(--border)); }
    .notice p { margin: 4px 0 0; }
    .intro { display: flex; gap: var(--sp-3); align-items: center; }
    .intro > div:nth-child(2) { flex: 1; }
    .intro p { margin: 4px 0 0; }
    .size { display: flex; flex-direction: column; gap: 4px; align-items: flex-end; min-width: 120px; }
    .size .bar { width: 120px; height: 6px; border-radius: 3px; background: var(--surface-hover); overflow: hidden; }
    .size .bar i { display: block; height: 100%; background: var(--c-primary); }
    .size.full .bar i { background: var(--c-warning); }

    .layout { display: grid; grid-template-columns: 220px 1fr; gap: var(--sp-4); align-items: start; }
    .palette { position: sticky; top: var(--sp-4); display: flex; flex-direction: column; gap: var(--sp-3); padding: var(--sp-3); }
    .pg { display: flex; flex-direction: column; gap: 6px; }
    .ph { font: 700 11px var(--font-mono); letter-spacing: .14em; text-transform: uppercase; color: var(--text-faint); padding: 2px 4px; }
    .pitem { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: var(--radius-md); cursor: grab; text-align: left;
      border: 1px solid var(--border); background: var(--surface); color: var(--text); font: 500 13px var(--font-body); }
    .pitem:hover { background: var(--surface-hover); }
    .pitem:active { cursor: grabbing; }
    .when { --g: var(--c-primary); } .if { --g: var(--c-warning); } .then { --g: var(--c-secondary); }
    .pitem, .blk { box-shadow: inset 3px 0 0 var(--g); }
    .ph.when, .ph.if, .ph.then { color: var(--g); }

    .rules { display: flex; flex-direction: column; gap: var(--sp-3); min-width: 0; }
    .rule { display: flex; flex-direction: column; gap: var(--sp-2); padding: var(--sp-3) var(--sp-4); cursor: default; }
    .rule.selected { border-color: var(--c-primary); }
    .rule.off { opacity: .6; }
    .rule header { display: flex; align-items: center; gap: var(--sp-2); }
    .name { flex: 1; min-width: 0; background: transparent; border: 1px solid transparent; border-radius: var(--radius-md); padding: 4px 8px; color: var(--text); font: 600 15px var(--font-body); }
    .name:hover, .name:focus { border-color: var(--border-strong); outline: none; }
    .badge { display: inline-flex; align-items: center; gap: 4px; font: 600 11px var(--font-mono); color: var(--c-success, #34d399); padding: 2px 8px; border-radius: var(--radius-sm);
      background: color-mix(in srgb, var(--c-success, #34d399) 14%, transparent); white-space: nowrap; }
    .switch { position: relative; width: 34px; height: 20px; flex: none; }
    .switch input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; z-index: 1; }
    .switch span { position: absolute; inset: 0; border-radius: 99px; background: var(--border-strong); transition: background var(--dur-fast); }
    .switch span::after { content: ''; position: absolute; top: 3px; left: 3px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform var(--dur-fast); }
    .switch input:checked + span { background: var(--c-primary); }
    .switch input:checked + span::after { transform: translateX(14px); }

    .zone { position: relative; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 8px 8px 8px 74px; min-height: 48px;
      border: 1px dashed transparent; border-radius: var(--radius-lg); background: var(--bg-elev); transition: border-color var(--dur-fast), background var(--dur-fast); }
    .zone.compact { min-height: 34px; padding-top: 4px; padding-bottom: 4px; }
    .zone.over { border-color: var(--g); background: color-mix(in srgb, var(--g) 8%, var(--bg-elev)); }
    .zl { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); font: 700 10px var(--font-mono); letter-spacing: .14em; color: var(--g); }
    .zone.then .zl { top: 16px; transform: none; }
    .zhint { font-size: var(--fs-xs); color: var(--text-faint); }
    .blk { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px 8px 6px 12px; border-radius: var(--radius-md); background: var(--surface);
      border: 1px solid var(--border); font-size: 13px; position: relative; }
    .blk .input { height: 30px; padding: 0 8px; font-size: 13px; width: auto; flex: 0 1 auto; min-width: 0; }
    .blk .ds { max-width: 260px; }
    .blk .num { width: 84px; }
    .blk .op { width: 64px; }
    .blk .phone { width: 150px; }
    .ctc { display: flex; align-items: center; gap: 6px; font-size: 12.5px; padding: 4px 6px; border: 1px solid var(--border); border-radius: var(--radius-md); }
    .ctc button { border: 0; background: none; color: var(--text-faint); cursor: pointer; font-size: 15px; line-height: 1; }
    .ctc .grow { flex: 1; }
    .rchip { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 600; padding: 2px 4px 2px 9px; border-radius: var(--radius-sm); border: 1px solid var(--c-primary); color: var(--c-primary); }
    .rchip.num { padding: 0 4px 0 0; border-color: var(--border-strong); }
    .rchip.bad { border-color: var(--c-danger); color: var(--c-danger); }
    .rchip button { border: 0; background: none; color: inherit; cursor: pointer; font-size: 14px; line-height: 1; padding: 0 3px; }
    .blk .text { flex: 1 1 220px; min-width: 160px; }
    .blk .ins { width: 92px; }
    .blk .break { flex-basis: 100%; height: 0; }
    .pmod { font: 700 9.5px var(--font-mono); letter-spacing: .1em; color: var(--text-faint); margin: 6px 2px 0; text-transform: uppercase; }
    .mchip { font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: var(--radius-sm); border: 1px solid var(--border-strong); }
    .blk .color { width: 44px; padding: 2px; }
    .small { font-size: 11.5px; }
    .count { font-size: 11px; color: var(--text-faint); white-space: pre; }
    .count.over { color: var(--c-warning); }
    .x { display: grid; place-items: center; width: 22px; height: 22px; border-radius: var(--radius-md); border: 0; background: transparent; color: var(--text-faint); cursor: pointer; margin-left: 2px; }
    .x:hover { background: var(--surface-hover); color: var(--text); }
    .acts { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; width: 100%; }
    .acts .blk { cursor: grab; }
    .acts .blk.insert { box-shadow: inset 3px 0 0 var(--g), 0 -3px 0 0 var(--g); }
    .grip { color: var(--text-faint); display: grid; place-items: center; }
    .n { width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center; font-size: 11px; background: color-mix(in srgb, var(--g) 18%, transparent); color: var(--g); flex: none; }
    .days { display: inline-flex; gap: 3px; }
    .days button { width: 30px; height: 28px; border-radius: var(--radius-md); border: 1px solid var(--border-strong); background: var(--surface); color: var(--text-muted); cursor: pointer; font: 600 11px var(--font-body); }
    .days button.on { background: color-mix(in srgb, var(--c-primary) 18%, transparent); border-color: var(--c-primary); color: var(--text); }
    .issue { margin: 0; display: flex; align-items: center; gap: 6px; font-size: var(--fs-xs); color: var(--c-warning); }

    .newrule { --g: var(--c-primary); display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-3); border: 1px dashed var(--border-strong); border-radius: var(--r-lg); }
    .newrule.over { border-color: var(--g); background: color-mix(in srgb, var(--g) 8%, transparent); }
    .example { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); font-size: var(--fs-sm); }

    @media (max-width: 900px) {
      .layout { grid-template-columns: 1fr; }
      .palette { position: static; flex-direction: row; flex-wrap: wrap; }
      .pg { flex-direction: row; flex-wrap: wrap; align-items: center; }
      .intro { flex-wrap: wrap; }
    }
  `,
})
export class LogicPanel {
  readonly template = input.required<Template>();
  readonly edit = output<(t: Template) => void>();

  protected readonly MAX_BYTES = MAX_BYTES;
  protected readonly GROUP_TITLE = GROUP_TITLE;
  protected readonly groups: Group[] = ['when', 'if', 'then'];
  protected readonly ops: CompareOp[] = ['>', '>=', '<', '<=', '==', '!='];
  protected readonly dayNames = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  protected readonly allDays = [0, 1, 2, 3, 4, 5, 6];

  protected readonly selectedId = signal<string | null>(null);
  protected readonly over = signal<Over>(null);
  private readonly drag = signal<Drag | null>(null);
  protected readonly dragGroup = computed(() => {
    const d = this.drag();
    return !d ? null : d.src === 'palette' ? d.item.group : d.src === 'cond' ? 'if' : 'then';
  });

  protected readonly isEsp32 = computed(() => this.template().hardware.startsWith('ESP32'));
  protected readonly io = computed<IoConfig>(() => this.template().io ?? {});
  protected readonly pins = computed(() => this.io().pins ?? []);
  protected readonly rules = computed(() => this.io().rules ?? []);
  protected readonly modules = computed(() => this.io().modules ?? []);
  /** Modules that say things by themselves (SMS, cards, remote codes, serial lines, radio messages). */
  protected readonly hasGsm = computed(() => this.modules().some((m) => m.type === 'gsm'));
  protected readonly talkers = computed(() => this.modules().filter((m) => moduleDef(m.type).events));
  /** Palette: the fixed blocks, plus each module's commands. */
  private readonly palette = computed<PaletteItem[]>(() => {
    const out = PALETTE.filter((p) => p.kind !== 'msg' || this.talkers().length);
    for (const m of this.modules()) {
      const d = moduleSpec(m);
      for (const c of d.commands ?? []) out.push({ group: 'then', kind: 'cmd', m: m.id, cmd: c.cmd, label: c.label, icon: d.icon, hint: c.hint ?? `${moduleName(m)}: ${c.label}` });
    }
    return out;
  });
  protected readonly streams = computed(() => [...this.template().datastreams].sort((a, b) => a.pin - b.pin));
  /** What actions can drive: output pins, and datastreams no pin feeds (virtual ones, e.g. a dashboard LED). */
  protected readonly targets = computed(() => this.streams().filter((s) => !this.isDeviceOwned(s.pin)));
  protected readonly bytes = computed(() => JSON.stringify(this.io()).length);
  protected readonly sizePct = computed(() => Math.min(100, Math.round((this.bytes() / MAX_BYTES) * 100)));

  protected readonly issues = computed(() => this.rules().map((r) => {
    const out: string[] = [];
    if (!r.when) out.push('Add a When block: it decides when this rule runs');
    else if (r.when.type === 'msg' && !this.modById(r.when.m)) out.push('Pick the module to listen to in the When block');
    else if (needsStream(r.when.type) && !this.streamOf(r.when.v)) out.push('Pick the datastream to watch in the When block');
    else if (r.when.type === 'time' && (r.when.days ?? this.allDays).length === 0) out.push('Pick at least one day');
    if (!r.do.length) out.push('Add at least one Then block');
    for (const a of r.do) {
      if (a.type === 'cmd') {
        const m = this.modById(a.m), c = this.cmdOf(a);
        if (!m) { out.push('A module block uses a module that was removed in the Hardware tab'); continue; }
        if (!c) { out.push(`${moduleName(m)} doesn't know the command "${a.cmd}"`); continue; }
        if (c.arg === 'phone' || c.arg === 'call') {
          const who = this.recips(a);
          if (!who.length) out.push(`Pick who to ${c.arg === 'call' ? 'ring' : 'text'}: a contact or a phone number`);
          for (const x of who) {
            if (x.startsWith('@') && !this.contacts().includes(x.slice(1))) out.push(`The contact "${x.slice(1)}" was removed`);
            else if (x === SENDER && !this.canReply(r)) out.push('"The sender" only works when the rule starts with "SIM800L says…"');
            else if (!x.startsWith('@') && x !== SENDER && !/^\+?\d{7,15}$/.test(x)) out.push('Type the phone number, like +639171234567');
          }
        }
        if (['text', 'line', 'phone', 'reg'].includes(c.arg) && !(a.text ?? '').trim()) out.push(`Type the text for "${c.label}"`);
        if (c.arg === 'reg' && a.reg === undefined) out.push('Type the register to write');
        if ((c.arg === 'phone' || c.arg === 'call') && (r.when?.type === 'every' || r.when?.type === 'change')) out.push('This can send many SMS / calls: the board allows at most 10 an hour');
        continue;
      }
      if (a.type === 'wait') continue;
      if (!this.streamOf(a.v)) out.push('A Then block has no output picked');
      else if (this.isDeviceOwned(a.v!)) out.push(`V${a.v} is read from a pin (input or sensor): rules can't set it`);
    }
    for (const c of r.if ?? []) if (!this.streamOf(c.v)) out.push('An Only if block has no datastream picked');
    if (r.when && needsStream(r.when.type) && r.do.some((a) => a.v === r.when!.v && a.type !== 'wait')) {
      out.push(`This rule changes V${r.when.v}, the same datastream it watches: check it can't loop`);
    }
    return [...new Set(out)];
  }));

  /* ---------- labels ---------- */
  protected paletteOf(g: Group) { return this.palette().filter((p) => p.group === g); }
  protected modById(id: string | undefined) { return this.modules().find((m) => m.id === id); }
  protected modName(id: string) { const m = this.modById(id); return m ? moduleName(m) : id; }
  protected firstCmd(id: string) { const m = this.modById(id); return m ? moduleSpec(m).commands?.[0]?.cmd : undefined; }
  protected cmdOf(a: RuleAction): ModCommand | undefined {
    const m = this.modById(a.m);
    return m ? moduleSpec(m).commands?.find((c) => c.cmd === a.cmd) : undefined;
  }
  protected linesOf(id: string | undefined) { const m = this.modById(id); return Array.from({ length: m ? displayLines(m) : 1 }, (_, i) => i + 1); }
  protected colsOf(id: string | undefined) { const m = this.modById(id); return m ? displayCols(m) : 16; }
  protected saysHint(type: string) { return `It says ${moduleDef(type).events}. Leave the text empty to react to anything.`; }
  protected textHint(c: ModCommand | undefined) {
    if (!c) return '';
    if (c.arg === 'phone') return 'Message, e.g. Door opened! Temp {V2} C';
    if (c.arg === 'reg') return 'hex bytes: 01 {V2}';
    return c.hint ?? 'Text with live values like {V2}';
  }
  protected parseNum(s: string) { const n = s.trim().toLowerCase().startsWith('0x') ? parseInt(s, 16) : Number(s); return Number.isFinite(n) ? n : 0; }
  /** Roughly what a display shows: {V2} → "00.0" placeholders. */
  protected preview(text: string | undefined) {
    return (text ?? '').replace(/\{V(\d+)\}/g, (_, v) => (this.streamOf(+v)?.dataType === 'bool' ? '1' : '00.0'));
  }
  protected readonly SENDER = SENDER;
  protected readonly contacts = computed(() => this.io().contacts ?? []);
  /** Who an SMS / call goes to: "@Owner", "<sender>" or a number, comma separated in `to`. */
  protected recips(a: RuleAction) { return a.to ? a.to.split(',') : []; }
  /** "Reply to the sender" needs a rule started by an SMS / call. */
  protected canReply(r: BoardRule) { return r.when?.type === 'msg' && this.modById(r.when.m)?.type === 'gsm'; }
  private setRecips(ri: number, ai: number, list: string[]) {
    this.change((rules) => { rules[ri].do[ai].to = list.join(','); });
  }
  protected setRecip(ri: number, ai: number, k: number, value: string) {
    const list = this.recips(this.rules()[ri].do[ai]);
    if (value) list[k] = value; else list.splice(k, 1);
    this.setRecips(ri, ai, list);
  }
  protected dropRecip(ri: number, ai: number, k: number) {
    const list = this.recips(this.rules()[ri].do[ai]);
    list.splice(k, 1);
    this.setRecips(ri, ai, list);
  }
  protected addRecip(ri: number, ai: number, sel: HTMLSelectElement) {
    const v = sel.value;
    sel.value = '';
    if (!v) return;
    const a = this.rules()[ri].do[ai];
    const list = this.recips(a);
    const isCall = this.cmdOf(a)?.arg === 'call';
    const put = (x: string) => this.setRecips(ri, ai, isCall ? [x] : [...list, x]);
    if (v === '#') { put('+'); return; }
    if (v !== '+') { put(v); return; }
    const name = (prompt('Name of the new contact (e.g. Owner, Caretaker, Technician).\nEach device gets its own number for it: Devices → the device → Settings.') ?? '').trim();
    if (!name) return;
    if (!/^[A-Za-z][A-Za-z0-9 _-]{0,15}$/.test(name)) { alert('Use letters, numbers and spaces, up to 16 characters, starting with a letter.'); return; }
    if (this.contacts().some((n) => n.toLowerCase() === name.toLowerCase())) { put('@' + this.contacts().find((n) => n.toLowerCase() === name.toLowerCase())); return; }
    if (this.contacts().length >= 8) { alert('A project can have up to 8 contacts.'); return; }
    this.change((rules, io) => {
      io.contacts = [...(io.contacts ?? []), name];
      const act = rules[ri].do[ai];
      act.to = (isCall ? ['@' + name] : [...this.recips(act), '@' + name]).join(',');
    });
  }
  protected removeContact(name: string) {
    const used = this.rules().some((r) => r.do.some((a) => this.recips(a).includes('@' + name)));
    if (used && !confirm(`"${name}" is used in Send SMS / Ring blocks. Remove it anyway?`)) return;
    this.change((_, io) => { io.contacts = (io.contacts ?? []).filter((n) => n !== name); if (!io.contacts.length) delete io.contacts; });
  }
  protected cleanNumber(n: string) { return n.replace(/[\s()-]/g, ''); }
  /** "+ value" picker: adds {Vn} to the block's text. */
  protected insertValue(ri: number, ai: number, sel: HTMLSelectElement) {
    const v = sel.value;
    sel.value = '';
    if (v === '') return;
    this.change((rules) => { const a = rules[ri].do[ai]; const t = a.text ?? ''; a.text = t + (t && !t.endsWith(' ') ? ' ' : '') + `{V${v}}`; });
  }
  protected streamOf(v: number | undefined): Datastream | undefined { return v === undefined ? undefined : this.template().datastreams.find((d) => d.pin === v); }
  protected isBool(v: number | undefined) { return this.streamOf(v)?.dataType === 'bool'; }
  private pinFor(v: number): IoPin | undefined { return this.pins().find((p) => p.v === v || p.v2 === v); }
  private isDeviceOwned(v: number) { const p = this.pinFor(v); return !!p && !ioMode(p.mode).output; }
  protected dsLabel(s: Datastream) {
    const p = this.pinFor(s.pin);
    return `V${s.pin} · ${s.name}${p ? ` · GPIO ${p.gpio}` : ''}`;
  }
  protected triggerIcon(t: RuleTriggerType) { return PALETTE.find((p) => p.group === 'when' && p.kind === t)?.icon ?? 'zap'; }
  protected triggerVerb(t: RuleTriggerType) {
    return ({ on: 'turns ON', off: 'turns OFF', change: 'changes', above: 'goes above', below: 'drops below' } as Record<string, string>)[t] ?? '';
  }
  protected actionVerb(t: RuleActionType) { return ({ set: 'Set', toggle: 'Toggle', pulse: 'Turn', wait: 'Wait' } as Record<string, string>)[t]; }
  protected everyUnit(secs = 60) { return secs % 3600 === 0 ? 3600 : secs % 60 === 0 ? 60 : 1; }
  protected everyAmount(secs = 60) { return secs / this.everyUnit(secs); }

  /* ---------- drag and drop ---------- */
  protected startDrag(e: DragEvent, d: Drag) {
    e.stopPropagation();
    this.drag.set(d);
    e.dataTransfer?.setData('text/plain', d.src === 'palette' ? d.item.label : 'block');
    if (e.dataTransfer) e.dataTransfer.effectAllowed = d.src === 'palette' ? 'copy' : 'move';
  }
  protected endDrag() { this.drag.set(null); this.over.set(null); }
  protected isOver(rule: number, zone: NonNullable<Over>['zone'], idx?: number) {
    const o = this.over();
    return !!o && o.rule === rule && o.zone === zone && (idx === undefined || o.idx === idx);
  }
  private accepts(zone: NonNullable<Over>['zone']) {
    const g = this.dragGroup();
    return zone === 'new' ? g === 'when' : g === zone;
  }
  protected dragOver(e: DragEvent, rule: number, zone: NonNullable<Over>['zone'], idx?: number) {
    if (!this.accepts(zone)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = this.drag()?.src === 'palette' ? 'copy' : 'move';
    const o = this.over();
    if (!o || o.rule !== rule || o.zone !== zone || o.idx !== idx) this.over.set({ rule, zone, idx });
  }
  protected drop(e: DragEvent, rule: number, zone: NonNullable<Over>['zone'], idx?: number) {
    const d = this.drag();
    const ok = !!d && this.accepts(zone);
    this.endDrag();
    if (!d || !ok) return;
    e.preventDefault();
    if (zone === 'new' && d.src === 'palette') {
      const id = this.newId();
      this.change((rules) => rules.push({ id, name: this.nextName(rules), on: true, when: this.makeTrigger(d.item.kind as RuleTriggerType), do: [] }));
      this.selectedId.set(id);
      return;
    }
    const at = idx ?? Number.MAX_SAFE_INTEGER;
    this.change((rules) => {
      const r = rules[rule];
      if (!r) return;
      if (d.src === 'palette') {
        if (zone === 'when') r.when = this.makeTrigger(d.item.kind as RuleTriggerType);
        else if (zone === 'if') (r.if ??= []).push(this.makeCond());
        else r.do.splice(at, 0, this.makeAction(d.item));
      } else if (d.src === 'action' && zone === 'then') {
        const [moved] = rules[d.rule].do.splice(d.idx, 1);
        const target = d.rule === rule && d.idx < at ? at - 1 : at;
        r.do.splice(target, 0, moved);
      } else if (d.src === 'cond' && zone === 'if') {
        const [moved] = rules[d.rule].if!.splice(d.idx, 1);
        (r.if ??= []).push(moved);
      }
    });
    this.selectedId.set(this.rules()[rule]?.id ?? null);
  }

  /** Tap a palette block (phones, keyboards): add it to the selected rule, or start a new rule. */
  protected tapAdd(p: PaletteItem) {
    const rules = this.rules();
    let ri = rules.findIndex((r) => r.id === this.selectedId());
    if (ri < 0) ri = rules.length - 1;
    if (ri < 0 || (p.group === 'when' && rules[ri].when)) {
      if (p.group !== 'when') { this.addRule(); ri = this.rules().length - 1; }
      else {
        const id = this.newId();
        this.change((list) => list.push({ id, name: this.nextName(list), on: true, when: this.makeTrigger(p.kind as RuleTriggerType), do: [] }));
        this.selectedId.set(id);
        return;
      }
    }
    this.change((list) => {
      const r = list[ri];
      if (p.group === 'when') r.when = this.makeTrigger(p.kind as RuleTriggerType);
      else if (p.group === 'if') (r.if ??= []).push(this.makeCond());
      else r.do.push(this.makeAction(p));
    });
    this.selectedId.set(this.rules()[ri]?.id ?? null);
  }

  /* ---------- edits ---------- */
  private change(fn: (rules: BoardRule[], io: IoConfig, t: Template) => void) {
    this.edit.emit((t) => {
      t.io = structuredClone(t.io ?? {});
      t.io.rules ??= [];
      t.io.tz = -new Date().getTimezoneOffset();
      fn(t.io.rules, t.io, t);
    });
  }
  protected addRule() {
    const id = this.newId();
    this.change((rules) => rules.push({ id, name: this.nextName(rules), on: true, when: null, do: [] }));
    this.selectedId.set(id);
  }
  protected addExample() {
    const input = this.pins().find((p) => p.mode === 'in');
    const out = this.pins().find((p) => p.mode === 'out');
    const id = this.newId();
    this.change((rules) => rules.push({
      id, name: 'Button toggles output', on: true,
      when: { type: 'on', v: input?.v ?? this.streams()[0]?.pin },
      do: [{ type: 'toggle', v: out?.v ?? this.targets()[0]?.pin }],
    }));
    this.selectedId.set(id);
  }
  protected removeRule(ri: number) { this.change((rules) => rules.splice(ri, 1)); }
  protected setRule(ri: number, patch: Partial<BoardRule>) { this.change((rules) => Object.assign(rules[ri], patch)); }
  protected setRuleWhen(ri: number, when: RuleTrigger | null) { this.change((rules) => (rules[ri].when = when)); }
  protected setWhen(ri: number, patch: Partial<RuleTrigger>) {
    this.change((rules) => {
      const w = rules[ri].when;
      if (!w) return;
      Object.assign(w, patch);
      if (w.x !== undefined && Number.isNaN(w.x)) w.x = 0;
    });
  }
  protected setEvery(ri: number, amount: number, unit: number) {
    const secs = Math.max(1, Math.round((Number.isFinite(amount) && amount > 0 ? amount : 1) * unit));
    this.setWhen(ri, { secs });
  }
  protected toggleDay(ri: number, d: number) {
    this.change((rules) => {
      const w = rules[ri].when;
      if (!w) return;
      const days = w.days ?? [...this.allDays];
      w.days = days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort();
    });
  }
  protected setCond(ri: number, ci: number, patch: Partial<RuleCondition>) {
    this.change((rules) => {
      const c = rules[ri].if![ci];
      Object.assign(c, patch);
      if (Number.isNaN(c.x)) c.x = 0;
      if (patch.v !== undefined && this.isBool(patch.v)) { c.op = '=='; c.x = c.x === 0 ? 0 : 1; }
    });
  }
  protected removeCond(ri: number, ci: number) { this.change((rules) => rules[ri].if!.splice(ci, 1)); }
  protected setAct(ri: number, ai: number, patch: Partial<RuleAction>) {
    this.change((rules) => {
      const a = rules[ri].do[ai];
      Object.assign(a, patch);
      if (a.x !== undefined && Number.isNaN(a.x)) a.x = 0;
      if (a.secs !== undefined && (!Number.isFinite(a.secs) || a.secs <= 0)) a.secs = 1;
      if (patch.v !== undefined && this.isBool(patch.v) && a.x !== undefined && a.x !== 0) a.x = 1;
    });
  }
  protected removeAct(ri: number, ai: number) { this.change((rules) => rules[ri].do.splice(ai, 1)); }

  /* ---------- new blocks, with sensible defaults ---------- */
  private makeTrigger(type: RuleTriggerType): RuleTrigger {
    const pins = this.pins();
    switch (type) {
      case 'every': return { type, secs: 60 };
      case 'time': return { type, at: '07:00', days: [...this.allDays] };
      case 'boot': return { type };
      case 'msg': return { type, m: this.talkers()[0]?.id, text: '' };
      case 'above':
      case 'below': {
        const sensor = pins.find((p) => ['analog', 'dht11', 'dht22', 'ds18b20'].includes(p.mode));
        return { type, v: sensor?.v ?? this.streams().find((s) => s.dataType !== 'bool')?.pin ?? this.streams()[0]?.pin, x: 30 };
      }
      default: return { type, v: pins.find((p) => p.mode === 'in')?.v ?? this.streams()[0]?.pin };
    }
  }
  private makeCond(): RuleCondition {
    const s = this.streams()[0];
    return s?.dataType === 'bool' ? { v: s.pin, op: '==', x: 1 } : { v: s?.pin ?? 0, op: '>', x: 0 };
  }
  private makeAction(item: PaletteItem): RuleAction {
    const out = this.pins().find((p) => ioMode(p.mode).output)?.v ?? this.targets()[0]?.pin;
    if (item.kind === 'cmd') {
      const mm = this.modById(item.m);
      const c = mm ? moduleSpec(mm).commands?.find((x) => x.cmd === item.cmd) : undefined;
      const a: RuleAction = { type: 'cmd', m: item.m, cmd: item.cmd };
      if (c?.arg === 'x') a.x = Number(c.def ?? 0);
      if (c?.arg === 'color') a.text = String(c.def ?? '#ff8800');
      if (c?.arg === 'line') { a.line = 1; a.text = this.sensorText(); }
      if (c?.arg === 'text') a.text = c.cmd === 'show' ? this.sensorText() : '';
      const first = this.contacts()[0];
      if (c?.arg === 'phone') { a.to = first ? '@' + first : ''; a.text = 'Alert from your board'; }
      if (c?.arg === 'call') { a.to = first ? '@' + first : ''; a.x = 20; }
      if (c?.arg === 'reg') { a.reg = 0; a.text = ''; }
      return a;
    }
    switch (item.kind) {
      case 'on': return { type: 'set', v: out, x: 1 };
      case 'off': return { type: 'set', v: out, x: 0 };
      case 'toggle': return { type: 'toggle', v: out };
      case 'pulse': return { type: 'pulse', v: out, x: 1, secs: 5 };
      case 'wait': return { type: 'wait', secs: 5 };
      default: return { type: 'set', v: this.targets().find((s) => s.dataType !== 'bool')?.pin ?? out, x: 0 };
    }
  }
  /** A useful first LCD line: the first sensor's value, e.g. "Temperature {V2}". */
  private sensorText() {
    const p = this.pins().find((x) => ['analog', 'dht11', 'dht22', 'ds18b20'].includes(x.mode));
    const d = p && this.streamOf(p.v);
    return d ? `${d.name.slice(0, 9)} {V${d.pin}}${d.unit ? ' ' + d.unit.replace('°', '') : ''}` : 'Hello!';
  }
  private newId() { return crypto.randomUUID().slice(0, 8); }
  private nextName(rules: BoardRule[]) {
    let n = rules.length + 1;
    while (rules.some((r) => r.name === `Rule ${n}`)) n++;
    return `Rule ${n}`;
  }
}

const SENDER = '<sender>';
function needsStream(t: RuleTriggerType) { return !['every', 'time', 'boot', 'msg'].includes(t); }
