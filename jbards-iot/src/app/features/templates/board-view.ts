import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { BoardLayout, BoardSlot, ChipPins, pinCaps } from '../../core/esp32-pins';

/** What a GPIO is used for, as drawn next to it. */
export interface PinUse { label: string; color: string; }

interface Row {
  slot: BoardSlot; left: boolean; y: number; hx: number;
  use?: PinUse; caps: string; warn: boolean; selected: boolean; title: string;
  gpioPill: { x: number; w: number; text: string };
  usePill?: { x: number; w: number };
}

const BX = 260, BW = 240, Y0 = 92, STEP = 32;
const pillW = (s: string) => Math.round(s.length * 6.9 + 16);

/**
 * Drawing of the board for the visual pin setup: click a pin to select it.
 * Purely visual; the Hardware tab decides what a pin can be used for.
 */
@Component({
  selector: 'jb-board-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg [attr.viewBox]="'0 0 760 ' + height()" role="group" [attr.aria-label]="layout().name + ': click a pin'">
      <!-- board -->
      @switch (style()) {
        @case ('uno') {
          <rect [attr.x]="BX" y="16" [attr.width]="BW" [attr.height]="height() - 32" rx="14" class="pcb uno" />
          <rect x="230" y="12" width="52" height="66" rx="6" class="jack" />
          <rect [attr.x]="BX + 150" y="20" width="50" height="22" rx="7" class="usbc" />
          <rect [attr.x]="BX + 148" y="48" width="24" height="24" rx="3" class="resetbox" /><circle [attr.cx]="BX + 160" cy="60" r="7" class="resetcap" />
          <text [attr.x]="BX + 160" y="82" text-anchor="middle" class="silkw">RESET</text>
          <rect [attr.x]="BX + 60" y="22" width="76" height="64" rx="3" class="mod" />
          <rect [attr.x]="BX + 60" y="22" width="76" height="22" rx="3" class="modant" />
          <path [attr.d]="'M' + (BX + 68) + ' 38 h10 v-10 h10 v10 h10 v-10 h10 v10 h10 v-10 h10 v10'" class="antw" />
          <text [attr.x]="BX + 98" y="62" text-anchor="middle" class="modtxt">ESP32-S3</text>
          <text [attr.x]="BX + 98" y="74" text-anchor="middle" class="modtxt">MINI-1</text>
          @for (d of matrix(); track $index) { <circle [attr.cx]="d[0]" [attr.cy]="d[1]" r="1.9" class="led" /> }
          <rect [attr.x]="BX + 90" [attr.y]="height() * 0.7" width="56" height="56" rx="3" class="mcu" />
          <text [attr.x]="BX + 118" [attr.y]="height() * 0.7 + 32" text-anchor="middle" class="mcutxt">RA4M1</text>
          <text [attr.x]="BX + 104" [attr.y]="height() * 0.36" text-anchor="middle" class="brand">ARDUINO</text>
          <text [attr.x]="BX + 104" [attr.y]="height() * 0.36 + 18" text-anchor="middle" class="brand2">UNO R4 WiFi</text>
          <text [attr.x]="BX + BW - 44" [attr.y]="height() - 26" text-anchor="middle" class="silkw">DIGITAL (PWM~)</text>
          <text [attr.x]="BX + 50" [attr.y]="height() - 26" text-anchor="middle" class="silkw">ANALOG IN</text>
        }
        @case ('cam') {
          <rect [attr.x]="BX" y="16" [attr.width]="BW" [attr.height]="height() - 32" rx="18" class="pcb cam" />
          <rect [attr.x]="BX + 72" y="22" width="96" height="132" rx="4" class="sd" />
          <rect [attr.x]="BX + 78" y="28" width="84" height="120" rx="2" class="sdin" />
          <rect [attr.x]="BX + 86" y="44" width="68" height="68" rx="4" class="lensbox" />
          <circle [attr.cx]="BX + 120" cy="78" r="23" class="lens" /><circle [attr.cx]="BX + 120" cy="78" r="6" class="lensdot" />
          <rect [attr.x]="BX + 108" y="112" width="24" height="86" class="ribbon" />
          <rect [attr.x]="BX + 78" y="198" width="84" height="30" rx="3" class="fpc" />
          <rect [attr.x]="BX + 186" [attr.y]="height() - 94" width="28" height="28" rx="3" class="flash" />
          <text [attr.x]="BX + 200" [attr.y]="height() - 56" text-anchor="middle" class="tiny">FLASH</text>
          <text [attr.x]="BX + BW / 2" [attr.y]="height() - 30" text-anchor="middle" class="camname">ESP32-CAM</text>
        }
        @default {
          <rect [attr.x]="BX" y="16" [attr.width]="BW" [attr.height]="height() - 32" rx="16" class="pcb" />
          @for (c of corners(); track $index) { <circle [attr.cx]="c[0]" [attr.cy]="c[1]" r="6" class="mount" /> }
          <rect [attr.x]="BX + 62" y="34" [attr.width]="BW - 124" height="176" rx="6" class="can" />
          <path [attr.d]="antenna" class="ant" />
          <rect [attr.x]="BX + 74" y="78" [attr.width]="BW - 148" height="118" rx="4" class="shield" />
          <text [attr.x]="BX + BW / 2" y="128" text-anchor="middle" class="chipname">{{ chipLabel() }}</text>
          <text [attr.x]="BX + BW / 2" y="148" text-anchor="middle" class="chipsub">WiFi · Bluetooth</text>
          <rect [attr.x]="BX + BW / 2 - 26" [attr.y]="height() - 34" width="52" height="26" rx="4" class="usb" />
          <text [attr.x]="BX + BW / 2" [attr.y]="height() - 40" text-anchor="middle" class="tiny">USB</text>
          @for (b of buttons; track b.t) {
            <rect [attr.x]="BX + b.dx - 11" [attr.y]="height() - 70" width="22" height="22" rx="3" class="btnbox" />
            <circle [attr.cx]="BX + b.dx" [attr.cy]="height() - 59" r="6" class="btncap" />
            <text [attr.x]="BX + b.dx" [attr.y]="height() - 37" text-anchor="middle" class="tiny">{{ b.t }}</text>
          }
        }
      }
      @if (style() === 'uno') {
        @for (h of headers(); track $index) { <rect [attr.x]="h.x" [attr.y]="h.y" width="24" [attr.height]="h.h" rx="2" class="header" /> }
      }

      @for (r of rows(); track $index) {
        @if (!r.slot.gap) {
        <g class="pin" [class.power]="!!r.slot.power" [attr.tabindex]="r.slot.power ? -1 : 0" [attr.role]="r.slot.power ? 'img' : 'button'"
           [attr.aria-label]="r.title" [attr.aria-pressed]="r.slot.power ? null : r.selected"
           (click)="select(r)" (keydown.enter)="select(r)" (keydown.space)="select(r); $event.preventDefault()">
          <title>{{ r.title }}</title>
          @if (!r.slot.power) {
            <rect [attr.x]="r.left ? 8 : BX + BW - 30" [attr.y]="r.y - 15" [attr.width]="r.left ? BX + 22 : 760 - (BX + BW - 30) - 8" height="30" rx="8"
                  class="hit" [class.sel]="r.selected" />
          }
          <circle class="hole" [attr.cx]="r.hx" [attr.cy]="r.y" r="9" [attr.fill]="r.use?.color ?? null"
                  [class.gnd]="r.slot.power === 'GND' || r.slot.power === 'NC'" [class.pwr]="r.slot.power && r.slot.power !== 'GND' && r.slot.power !== 'NC'" [class.used]="!!r.use" />
          @if (r.use) { <circle [attr.cx]="r.hx" [attr.cy]="r.y" r="3.5" class="dimple" /> }
          <text [attr.x]="r.left ? r.hx + 16 : r.hx - 16" [attr.y]="r.y + 4" [attr.text-anchor]="r.left ? 'start' : 'end'" class="silk">{{ r.slot.label }}</text>

          <rect [attr.x]="r.gpioPill.x" [attr.y]="r.y - 10" [attr.width]="r.gpioPill.w" height="20" rx="6"
                class="gp" [class.gnd]="r.slot.power === 'GND' || r.slot.power === 'NC'" [class.pwr]="r.slot.power && r.slot.power !== 'GND' && r.slot.power !== 'NC'" [class.en]="r.slot.power === 'EN'" />
          <text [attr.x]="r.gpioPill.x + r.gpioPill.w / 2" [attr.y]="r.y + 4" text-anchor="middle" class="gptext">{{ r.gpioPill.text }}</text>

          @if (r.usePill; as u) {
            <rect [attr.x]="u.x" [attr.y]="r.y - 10" [attr.width]="u.w" height="20" rx="6" [attr.fill]="r.use!.color" />
            <text [attr.x]="u.x + u.w / 2" [attr.y]="r.y + 4" text-anchor="middle" class="usetext">{{ r.use!.label }}</text>
          } @else if (!r.slot.power) {
            <text [attr.x]="r.left ? r.gpioPill.x - 8 : r.gpioPill.x + r.gpioPill.w + 8" [attr.y]="r.y + 4" [attr.text-anchor]="r.left ? 'end' : 'start'"
                  class="caps" [class.bad]="r.slot.usb">{{ r.caps }}</text>
          }
          @if (r.warn && !r.use) {
            <text [attr.x]="r.left ? r.gpioPill.x + 2 : r.gpioPill.x + r.gpioPill.w - 2" [attr.y]="r.y - 8" text-anchor="middle" class="bang">!</text>
          }
        </g>
        }
      }
    </svg>`,
  styles: `
    :host { display: block; }
    svg { width: 100%; height: auto; display: block; user-select: none; font-family: var(--font-mono, ui-monospace, monospace); }
    .pcb { fill: #111827; stroke: #334155; stroke-width: 1.5; }
    .pcb.uno { fill: #0e6ba8; stroke: #3b9ad9; }
    .pcb.cam { fill: #0b0b0f; stroke: #3f3f46; }
    .jack { fill: #18181b; stroke: #3f3f46; }
    .usbc { fill: #cbd5e1; stroke: #94a3b8; }
    .resetbox { fill: #e5e7eb; } .resetcap { fill: #f8fafc; stroke: #94a3b8; }
    .mod { fill: #d4d4d8; stroke: #a1a1aa; } .modant { fill: #18181b; } .antw { fill: none; stroke: #e4e4e7; stroke-width: 1.5; }
    .modtxt { fill: #52525b; font-size: 8px; font-weight: 700; }
    .led { fill: #e0f2fe; opacity: .85; }
    .mcu { fill: #18181b; stroke: #52525b; } .mcutxt { fill: #d4d4d8; font-size: 10px; font-weight: 700; }
    .brand { fill: #fff; font: 800 13px var(--font-body, sans-serif); letter-spacing: 2px; }
    .brand2 { fill: #fff; font: 700 11px var(--font-body, sans-serif); }
    .silkw { fill: #e0f2fe; font-size: 9px; font-weight: 700; }
    .header { fill: #0b0b0f; stroke: #27272a; }
    .sd { fill: #a1a1aa; stroke: #71717a; } .sdin { fill: #71717a; }
    .lensbox { fill: #27272a; stroke: #52525b; } .lens { fill: #18181b; stroke: #3f3f46; stroke-width: 3; } .lensdot { fill: #1e40af; }
    .ribbon { fill: #d97706; } .fpc { fill: #f4f4f5; stroke: #a1a1aa; } .flash { fill: #fef9c3; stroke: #a1a1aa; }
    .camname { fill: #fff; font: 700 16px var(--font-body, sans-serif); }
    .mount { fill: var(--bg, #070b14); stroke: #475569; }
    .can { fill: #1f2937; stroke: #475569; }
    .ant { fill: none; stroke: #64748b; stroke-width: 2; }
    .shield { fill: #cbd5e1; }
    .chipname { fill: #0f172a; font: 800 10.5px var(--font-body, sans-serif); }
    .chipsub { fill: #334155; font-size: 10px; }
    .usb { fill: #94a3b8; }
    .tiny { fill: #64748b; font-size: 9px; }
    .btnbox { fill: #1e293b; stroke: #475569; }
    .btncap { fill: #334155; }
    .pin { cursor: pointer; outline: none; }
    .pin.power { cursor: default; }
    .hit { fill: transparent; }
    .hit.sel { fill: color-mix(in srgb, var(--c-primary, #22d3ee) 10%, transparent); stroke: color-mix(in srgb, var(--c-primary, #22d3ee) 60%, transparent); }
    .pin:not(.power):hover .hit:not(.sel), .pin:focus-visible .hit { fill: rgba(148, 163, 184, .08); }
    .pin:focus-visible .hit { stroke: var(--c-primary, #22d3ee); }
    .hole { fill: #0b1220; stroke: #d4a017; stroke-width: 2; }
    .hole.gnd { fill: #475569; stroke: #64748b; }
    .hole.pwr { fill: #475569; stroke: #ef4444; }
    .pin:not(.power):hover .hole { stroke: #fff; stroke-width: 2.5; }
    .dimple { fill: #0b1220; }
    .silk { fill: #e2e8f0; font-size: 11px; font-weight: 600; }
    .gp { fill: #1e293b; stroke: #334155; }
    .gp.gnd { fill: #1e293b; stroke: none; }
    .gp.pwr { fill: #7f1d1d; stroke: none; }
    .gp.en { fill: #14532d; }
    .gptext { fill: #e2e8f0; font-size: 11px; font-weight: 600; }
    .usetext { fill: #0b1220; font: 700 11px var(--font-body, sans-serif); }
    .caps { fill: #64748b; font-size: 10.5px; }
    .caps.bad { fill: #f87171; }
    .bang { fill: #fbbf24; font-size: 12px; font-weight: 800; }
  `,
})
export class BoardView {
  readonly layout = input.required<BoardLayout>();
  readonly chip = input.required<ChipPins>();
  readonly hardware = input<string>('ESP32');
  readonly uses = input<Map<number, PinUse>>(new Map());
  readonly selected = input<number | null>(null);
  readonly pick = output<number>();

  protected readonly BX = BX;
  protected readonly BW = BW;
  protected readonly antenna = `M${BX + 74} 64 h18 v-18 h14 v18 h14 v-18 h14 v18 h14 v-18 h14 v18 h12`;
  protected readonly buttons = [{ dx: 84, t: 'EN' }, { dx: BW - 84, t: 'BOOT' }];

  protected readonly height = computed(() => Y0 + Math.max(this.layout().left.length, this.layout().right.length) * STEP + 80);
  protected readonly corners = computed(() => {
    const h = this.height();
    return [[BX + 16, 32], [BX + BW - 16, 32], [BX + 16, h - 32], [BX + BW - 16, h - 32]];
  });
  /** Which board to draw. */
  protected readonly style = computed(() => this.hardware() === 'Arduino UNO R4 WiFi' ? 'uno' : this.hardware() === 'ESP32-CAM' ? 'cam' : 'devkit');
  /** UNO R4: the 12 x 8 LED matrix. */
  protected readonly matrix = computed(() => {
    const out: [number, number][] = [], y0 = this.height() * 0.5;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 12; c++) out.push([BX + 82 + c * 6.5, y0 + r * 6.5]);
    return out;
  });
  /** UNO R4: black header strips under each group of pins. */
  protected readonly headers = computed(() => {
    const out: { x: number; y: number; h: number }[] = [];
    for (const [list, left] of [[this.layout().left, true], [this.layout().right, false]] as const) {
      let start = -1;
      list.forEach((s, i) => {
        if (!s.gap && start < 0) start = i;
        if ((s.gap || i === list.length - 1) && start >= 0) {
          const end = s.gap ? i - 1 : i;
          out.push({ x: (left ? BX + 16 : BX + BW - 16) - 12, y: Y0 + start * STEP - 14, h: (end - start) * STEP + 28 });
          start = -1;
        }
      });
    }
    return out;
  });
  protected readonly chipLabel = computed(() => {
    const h = this.hardware();
    if (h === 'Arduino UNO R4 WiFi') return 'RA4M1 + ESP32-S3';
    if (h === 'ESP32-CAM') return 'ESP32-S';
    return this.layout().exact ? 'ESP-WROOM-32' : h;
  });

  protected readonly rows = computed<Row[]>(() => {
    const chip = this.chip(), uses = this.uses(), sel = this.selected();
    const side = (list: BoardSlot[], left: boolean) => list.map((slot, i): Row => {
      const y = Y0 + i * STEP;
      const hx = left ? BX + 16 : BX + BW - 16;
      const g = slot.g;
      const use = g !== undefined ? uses.get(g) : undefined;
      const text = slot.power ? (slot.power === 'EN' ? 'ENABLE' : slot.label) : this.hardware() === 'Arduino UNO R4 WiFi' ? slot.label.replace('~', '') : `GPIO ${g}`;
      const w = pillW(text);
      const out = left ? BX - 10 : BX + BW + 10;
      const gx = left ? out - w : out;
      const caps = slot.usb ? 'USB serial · avoid' : g !== undefined
        ? pinCaps(chip, g).filter((c) => c !== text && !/^A\d$/.test(c)).slice(0, 2).join(' · ') : '';
      const usePill = use ? { w: pillW(use.label), x: 0 } : undefined;
      if (usePill) usePill.x = left ? gx - 8 - usePill.w : gx + w + 8;
      const note = g !== undefined ? chip.notes[g] : undefined;
      const title = slot.power ? slot.label + (slot.power === '5V' ? ' (5V)' : slot.power === 'NC' ? ' (used by the board itself)' : '')
        : `GPIO ${g} (${slot.label})${use ? ' · ' + use.label : ''}${note ? ' · ' + note : ''}`;
      return {
        slot, left, y, hx, use, caps, selected: g !== undefined && g === sel, title,
        warn: g !== undefined && !!note && /boot pin/i.test(note),
        gpioPill: { x: gx, w, text }, usePill,
      };
    });
    return [...side(this.layout().left, true), ...side(this.layout().right, false)];
  });

  protected select(r: Row) { if (r.slot.g !== undefined && !r.slot.power) this.pick.emit(r.slot.g); }
}
