import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { GROUP_COLOR, MODULES, MODULE_GROUPS, ModuleDef } from '../../core/modules-catalog';
import { PRO_MODULES } from '../../core/plans';
import { Icon } from '../../shared/icon';

/** Catalog of modules to add, with search. `blocked` says why one can't be added ("" = it can). */
@Component({
  selector: 'jb-module-picker',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'close.emit()' },
  template: `
    <div class="backdrop" (click)="close.emit()"></div>
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="mp-title">
      <div class="top">
        <div><h3 id="mp-title">Add a module{{ forPin() !== null ? ' on GPIO ' + forPin() : '' }}</h3>
          <p class="text-sm muted">Pick what's connected. Pins are chosen for you; change them after.</p></div>
        <button class="btn ghost sm icon" (click)="close.emit()" aria-label="Close"><jb-icon name="x" [size]="16" /></button>
      </div>
      <input class="input search" [value]="q()" (input)="q.set($any($event.target).value)" placeholder="Search: OLED, CO2, RFID, LoRa, Modbus…" aria-label="Search modules" autofocus />
      <div class="list">
        @for (g of groups(); track g.name) {
          <h4 [style.color]="g.color">{{ g.name.toUpperCase() }}</h4>
          <div class="cards">
            @for (d of g.items; track d.type) {
              @let why = blocked()(d);
              <button type="button" class="item" [style.--c]="g.color" [disabled]="!!why" (click)="pick.emit(d.type)" [title]="why || d.hint">
                <span class="ic"><jb-icon [name]="d.icon" [size]="16" /></span>
                <span class="txt"><b>{{ d.label }}</b><small>{{ why || d.hint }}</small></span>
                @if (pro.has(d.type)) { <span class="pro mono">PRO</span> }
                <span class="bus mono">{{ busLabel(d) }}</span>
              </button>
            }
          </div>
        } @empty { <p class="muted text-sm">Nothing matches. Try <b>Custom serial</b>, <b>Custom I2C</b> or <b>Custom SPI</b> for any other module.</p> }
      </div>
    </div>`,
  styles: `
    :host { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; }
    .backdrop { position: absolute; inset: 0; background: rgb(0 0 0 / .55); }
    .dlg { position: relative; width: min(860px, 94vw); max-height: 86vh; display: flex; flex-direction: column; gap: 10px; padding: 18px;
      background: var(--bg-elev); border: 1px solid var(--border-strong); border-radius: var(--radius-xl); box-shadow: 0 30px 80px rgb(0 0 0 / .5); }
    .top { display: flex; justify-content: space-between; gap: 12px; }
    .top h3 { margin: 0; }
    .top p { margin: 2px 0 0; }
    .search { height: 38px; }
    .list { overflow-y: auto; padding-right: 4px; }
    h4 { margin: 14px 0 6px; font: 700 10.5px var(--font-mono); letter-spacing: .14em; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 6px; }
    .item { display: flex; gap: 10px; align-items: flex-start; text-align: left; border: 1px solid var(--border); background: var(--surface); color: var(--text);
      border-radius: var(--radius-md); padding: 8px 10px; cursor: pointer; font: 500 13px var(--font-body); }
    .item:hover:not(:disabled) { border-color: var(--c); background: color-mix(in srgb, var(--c) 8%, var(--surface)); }
    .item:disabled { opacity: .5; cursor: not-allowed; }
    .ic { width: 28px; height: 28px; border-radius: var(--radius-md); display: grid; place-items: center; flex: none; color: var(--c); background: color-mix(in srgb, var(--c) 16%, transparent); }
    .txt { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .txt small { color: var(--text-faint); font-size: 11.5px; line-height: 1.3; }
    .item:disabled small { color: var(--c-warning); }
    .pro { font-size: 9.5px; font-weight: 700; color: #fbbf24; border: 1px solid color-mix(in srgb, #fbbf24 50%, transparent); border-radius: var(--radius-sm); padding: 1px 5px; flex: none; }
    .bus { font-size: 10px; color: var(--text-faint); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 1px 5px; flex: none; }
  `,
})
export class ModulePicker {
  readonly forPin = input<number | null>(null);
  readonly blocked = input<(d: ModuleDef) => string>(() => '');
  readonly pick = output<string>();
  readonly close = output<void>();

  protected readonly pro = PRO_MODULES;
  protected readonly q = signal('');
  protected readonly groups = computed(() => {
    const words = this.q().toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (d: ModuleDef) => words.every((w) => `${d.label} ${d.short} ${d.hint} ${d.group} ${d.bus}`.toLowerCase().includes(w));
    return MODULE_GROUPS.map((name) => ({ name, color: GROUP_COLOR[name], items: MODULES.filter((d) => d.group === name && hit(d)) })).filter((g) => g.items.length);
  });
  protected busLabel(d: ModuleDef) { return ({ i2c: 'I2C', spi: 'SPI', uart: 'UART', pins: 'GPIO', radio: 'RADIO', cloud: 'CLOUD' } as Record<string, string>)[d.bus]; }
}
