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

      @for (r of rows(); track $index) {
        <g class="pin" [class.power]="!!r.slot.power" [attr.tabindex]="r.slot.power ? -1 : 0" [attr.role]="r.slot.power ? 'img' : 'button'"
           [attr.aria-label]="r.title" [attr.aria-pressed]="r.slot.power ? null : r.selected"
           (click)="select(r)" (keydown.enter)="select(r)" (keydown.space)="select(r); $event.preventDefault()">
          <title>{{ r.title }}</title>
          @if (!r.slot.power) {
            <rect [attr.x]="r.left ? 8 : BX + BW - 30" [attr.y]="r.y - 15" [attr.width]="r.left ? BX + 22 : 760 - (BX + BW - 30) - 8" height="30" rx="8"
                  class="hit" [class.sel]="r.selected" />
          }
          <circle class="hole" [attr.cx]="r.hx" [attr.cy]="r.y" r="9" [attr.fill]="r.use?.color ?? null"
                  [class.gnd]="r.slot.power === 'GND'" [class.pwr]="r.slot.power && r.slot.power !== 'GND'" [class.used]="!!r.use" />
          @if (r.use) { <circle [attr.cx]="r.hx" [attr.cy]="r.y" r="3.5" class="dimple" /> }
          <text [attr.x]="r.left ? r.hx + 16 : r.hx - 16" [attr.y]="r.y + 4" [attr.text-anchor]="r.left ? 'start' : 'end'" class="silk">{{ r.slot.label }}</text>

          <rect [attr.x]="r.gpioPill.x" [attr.y]="r.y - 10" [attr.width]="r.gpioPill.w" height="20" rx="6"
                class="gp" [class.gnd]="r.slot.power === 'GND'" [class.pwr]="r.slot.power && r.slot.power !== 'GND'" [class.en]="r.slot.power === 'EN'" />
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
    </svg>`,
  styles: `
    :host { display: block; }
    svg { width: 100%; height: auto; display: block; user-select: none; font-family: var(--font-mono, ui-monospace, monospace); }
    .pcb { fill: #111827; stroke: #334155; stroke-width: 1.5; }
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
  protected readonly chipLabel = computed(() => (this.layout().exact ? 'ESP-WROOM-32' : this.hardware()));

  protected readonly rows = computed<Row[]>(() => {
    const chip = this.chip(), uses = this.uses(), sel = this.selected();
    const side = (list: BoardSlot[], left: boolean) => list.map((slot, i): Row => {
      const y = Y0 + i * STEP;
      const hx = left ? BX + 16 : BX + BW - 16;
      const g = slot.g;
      const use = g !== undefined ? uses.get(g) : undefined;
      const text = slot.power ? (slot.power === 'EN' ? 'ENABLE' : slot.label) : `GPIO ${g}`;
      const w = pillW(text);
      const out = left ? BX - 10 : BX + BW + 10;
      const gx = left ? out - w : out;
      const caps = slot.usb ? 'USB serial · avoid' : g !== undefined ? pinCaps(chip, g).slice(0, 2).join(' · ') : '';
      const usePill = use ? { w: pillW(use.label), x: 0 } : undefined;
      if (usePill) usePill.x = left ? gx - 8 - usePill.w : gx + w + 8;
      const note = g !== undefined ? chip.notes[g] : undefined;
      const title = slot.power ? slot.label + (slot.power === '5V' ? ' (5V)' : '')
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
