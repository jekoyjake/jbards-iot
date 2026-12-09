import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import { Device, Template, Widget } from '../../core/models';
import { Icon } from '../../shared/icon';
import { WidgetView } from './widget';

export const ROW_H = 76;   // px per grid row
const COLS = 12;
const GAP = 16;

/**
 * 12-column dashboard grid. In edit mode widgets can be dragged and resized
 * with pointer or keyboard (arrows move, Shift+arrows resize); overlaps are
 * resolved by pushing widgets down (vertical compaction).
 */
@Component({
  selector: 'jb-dashboard-grid',
  imports: [WidgetView, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:block' },
  template: `
    <div class="grid" [class.editing]="editable()" [style.height.px]="heightPx()" [style.--row]="ROW_H + 'px'">
      @if (editable()) { <div class="guides" aria-hidden="true">@for (c of cols; track c) { <i></i> }</div> }
      @for (w of layout(); track w.id) {
        <div class="cell" [class.selected]="selectedId() === w.id" [class.dragging]="drag()?.id === w.id"
             [style.left]="pos(w).left" [style.top.px]="pos(w).top" [style.width]="pos(w).width" [style.height.px]="pos(w).height"
             [attr.tabindex]="editable() ? 0 : null" [attr.aria-label]="editable() ? w.title + ' widget. Arrows to move, Shift+arrows to resize, Delete to remove' : null"
             (pointerdown)="startDrag($event, w, 'move')" (keydown)="onKey($event, w)" (click)="editable() && selected.emit(w.id)">
          <jb-widget [widget]="w" [device]="device()" [template]="template()" [preview]="editable()" />
          @if (editable()) {
            <div class="toolbar">
              <span class="grip"><jb-icon name="move" [size]="12" /></span>
              <button class="btn ghost sm icon" (pointerdown)="$event.stopPropagation()" (click)="remove.emit(w.id)" aria-label="Delete widget"><jb-icon name="trash" [size]="13" /></button>
            </div>
            <div class="resize" (pointerdown)="startDrag($event, w, 'resize')" aria-hidden="true"></div>
          }
        </div>
      } @empty {
        <div class="empty">
          <jb-icon name="grid" [size]="36" />
          <h3>No widgets yet</h3>
          <p>{{ editable() ? 'Pick a widget from the palette to start building this dashboard.' : 'Open the project to design its dashboard.' }}</p>
        </div>
      }
    </div>`,
  styles: `
    .grid { position: relative; min-height: 240px; }
    .guides { position: absolute; inset: 0; display: grid; grid-template-columns: repeat(12, 1fr); gap: 16px; pointer-events: none; }
    .guides i { border-radius: 8px; background: repeating-linear-gradient(180deg, var(--surface-hover) 0 var(--row), transparent var(--row) calc(var(--row) + 16px)); }
    .cell { position: absolute; display: flex; transition: left var(--dur-med) var(--ease-out), top var(--dur-med) var(--ease-out), width var(--dur-med), height var(--dur-med); }
    .cell > jb-widget { flex: 1; }
    .editing .cell { cursor: grab; }
    .editing .cell:hover > jb-widget, .cell.selected > jb-widget { border-color: var(--c-primary); box-shadow: var(--glow-primary); }
    .cell.dragging { transition: none; z-index: 5; cursor: grabbing; opacity: .92; }
    .toolbar { position: absolute; top: 8px; right: 8px; display: flex; gap: 2px; align-items: center; opacity: 0; transition: opacity var(--dur-fast);
      background: var(--surface-strong); border: 1px solid var(--border); border-radius: 8px; padding: 2px; }
    .grip { display: grid; place-items: center; width: 24px; color: var(--text-faint); }
    .cell:hover .toolbar, .cell.selected .toolbar, .cell:focus-visible .toolbar { opacity: 1; }
    .resize { position: absolute; right: 2px; bottom: 2px; width: 18px; height: 18px; cursor: nwse-resize;
      background: linear-gradient(135deg, transparent 50%, var(--c-primary) 50%); border-bottom-right-radius: 14px; opacity: .6; }
    .resize:hover { opacity: 1; }
    .empty { position: absolute; inset: 0; border: 1px dashed var(--border-strong); border-radius: var(--r-lg); }
  `,
})
export class DashboardGrid {
  readonly template = input.required<Template>();
  readonly device = input<Device | null>(null);
  readonly editable = input(false);
  readonly selectedId = input<string | null>(null);
  readonly widgetsChange = output<Widget[]>();
  readonly selected = output<string>();
  readonly remove = output<string>();

  protected readonly ROW_H = ROW_H;
  protected readonly cols = Array.from({ length: COLS }, (_, i) => i);
  private readonly host = inject(ElementRef<HTMLElement>);
  protected readonly drag = signal<{ id: string; mode: 'move' | 'resize'; sx: number; sy: number; ox: number; oy: number; ow: number; oh: number } | null>(null);
  private readonly draft = signal<Widget[] | null>(null);

  protected readonly layout = computed(() => this.draft() ?? this.template().widgets);
  /** Below 640px the 12-col layout collapses to a single stacked column (reading order y, x). */
  private readonly width = signal(window.innerWidth);   // refined by ResizeObserver
  protected readonly mobile = computed(() => this.width() < 640 && !this.editable());
  private readonly stack = computed(() => {
    const tops = new Map<string, number>();
    let y = 0;
    for (const w of [...this.layout()].sort((a, b) => a.y - b.y || a.x - b.x)) {
      tops.set(w.id, y);
      y += this.mobileH(w) + GAP;
    }
    return { tops, total: y };
  });
  protected readonly heightPx = computed(() => {
    if (this.mobile()) return Math.max(this.stack().total, 240);
    const rows = Math.max(0, ...this.layout().map((w) => w.y + w.h));
    return Math.max(rows + (this.editable() ? 2 : 0), 3) * (ROW_H + GAP);
  });

  constructor() {
    const ro = new ResizeObserver(([e]) => this.width.set(e.contentRect.width));
    ro.observe(this.host.nativeElement);
    inject(DestroyRef).onDestroy(() => ro.disconnect());
  }

  private mobileH(w: Widget) { return Math.max(2, Math.min(w.h, 4)) * ROW_H; }

  protected pos(w: Widget) {
    if (this.mobile()) return { left: '0px', width: '100%', top: this.stack().tops.get(w.id) ?? 0, height: this.mobileH(w) };
    const colW = `((100% - ${GAP * (COLS - 1)}px) / ${COLS})`;
    return {
      left: `calc(${colW} * ${w.x} + ${GAP * w.x}px)`,
      width: `calc(${colW} * ${w.w} + ${GAP * (w.w - 1)}px)`,
      top: w.y * (ROW_H + GAP),
      height: w.h * ROW_H + (w.h - 1) * GAP,
    };
  }

  protected startDrag(ev: PointerEvent, w: Widget, mode: 'move' | 'resize') {
    if (!this.editable() || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    this.selected.emit(w.id);
    this.drag.set({ id: w.id, mode, sx: ev.clientX, sy: ev.clientY, ox: w.x, oy: w.y, ow: w.w, oh: w.h });
    this.draft.set(structuredClone(this.template().widgets));
    const colPx = (this.host.nativeElement.clientWidth + GAP) / COLS;
    const move = (e: PointerEvent) => {
      const d = this.drag();
      if (!d) return;
      const dx = Math.round((e.clientX - d.sx) / colPx), dy = Math.round((e.clientY - d.sy) / (ROW_H + GAP));
      this.draft.update((list) => {
        const next = (list ?? []).map((x) => ({ ...x }));
        const t = next.find((x) => x.id === d.id)!;
        if (d.mode === 'move') { t.x = clamp(d.ox + dx, 0, COLS - t.w); t.y = Math.max(0, d.oy + dy); }
        else { t.w = clamp(d.ow + dx, 1, COLS - t.x); t.h = clamp(d.oh + dy, 1, 10); }
        return compact(next, t.id);
      });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const result = this.draft();
      this.drag.set(null);
      this.draft.set(null);
      if (result) this.widgetsChange.emit(compact(result));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  protected onKey(e: KeyboardEvent, w: Widget) {
    if (!this.editable()) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.remove.emit(w.id); return; }
    const dir: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const d = dir[e.key];
    if (!d) return;
    e.preventDefault();
    const next = this.template().widgets.map((x) => ({ ...x }));
    const t = next.find((x) => x.id === w.id)!;
    if (e.shiftKey) { t.w = clamp(t.w + d[0], 1, COLS - t.x); t.h = clamp(t.h + d[1], 1, 10); }
    else { t.x = clamp(t.x + d[0], 0, COLS - t.w); t.y = Math.max(0, t.y + d[1]); }
    this.widgetsChange.emit(compact(next, t.id));
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const overlaps = (a: Widget, b: Widget) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Vertical compaction (react-grid-layout style):
 * 1. the active widget keeps its position, 2. overlapping widgets are pushed down,
 * 3. every other widget then floats up as far as it can (no gaps).
 */
export function compact(widgets: Widget[], activeId?: string): Widget[] {
  const active = widgets.find((w) => w.id === activeId);
  const rest = widgets.filter((w) => w.id !== activeId).sort((a, b) => a.y - b.y || a.x - b.x);
  const placed: Widget[] = active ? [active] : [];
  for (const w of rest) {
    while (w.y > 0 && !placed.some((p) => overlaps(p, { ...w, y: w.y - 1 }))) w.y--;   // gravity
    while (placed.some((p) => overlaps(p, w))) w.y++;                                   // resolve collisions
    placed.push(w);
  }
  return widgets.map((w) => placed.find((p) => p.id === w.id)!);
}

/** First free slot scanning rows top-to-bottom. */
export function findSlot(widgets: Widget[], w: number, h: number): { x: number; y: number } {
  for (let y = 0; y < 200; y++)
    for (let x = 0; x <= COLS - w; x++) {
      const probe = { x, y, w, h } as Widget;
      if (!widgets.some((o) => overlaps(o, probe))) return { x, y };
    }
  return { x: 0, y: 0 };
}
