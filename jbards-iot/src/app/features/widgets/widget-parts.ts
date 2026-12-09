import {
  ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, signal, untracked, viewChild,
} from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { Device, Template, TelemetryPoint } from '../../core/models';
import { IotStore } from '../../core/services/iot-store';
import { LineChart, Series } from '../../shared/charts';
import { Icon } from '../../shared/icon';

const RANGES = [
  { label: 'Live', ms: 5 * 60_000 }, { label: '1h', ms: 3_600_000 }, { label: '6h', ms: 6 * 3_600_000 },
  { label: '1d', ms: 86_400_000 }, { label: '1w', ms: 7 * 86_400_000 },
];

/* ============================ SuperChart ============================ */
@Component({
  selector: 'jb-chart-widget',
  imports: [LineChart, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:flex;flex-direction:column;gap:8px' },
  template: `
    <div class="bar">
      <div class="legend">
        @for (s of series(); track s.name) { <span><i [style.background]="s.color"></i>{{ s.name }}</span> }
      </div>
      <div class="ranges" role="group" aria-label="Time range">
        @for (r of ranges; track r.label) {
          <button [class.on]="range() === r" (click)="range.set(r)" [attr.aria-pressed]="range() === r">{{ r.label }}</button>
        }
        <button (click)="exportCsv()" aria-label="Export CSV" title="Export CSV"><jb-icon name="download" [size]="13" /></button>
      </div>
    </div>
    <jb-line-chart style="flex:1;min-height:0" [series]="series()" [ariaLabel]="'History for ' + names()" />`,
  styles: `
    .bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .legend { display: flex; gap: 12px; flex: 1; font-size: 11px; color: var(--text-muted); flex-wrap: wrap; }
    .legend span { display: inline-flex; align-items: center; gap: 6px; }
    .legend i { width: 10px; height: 3px; border-radius: 2px; }
    .ranges { display: flex; gap: 2px; background: var(--bg-elev); border: 1px solid var(--border); border-radius: 8px; padding: 2px; }
    .ranges button { border: 0; background: none; color: var(--text-faint); font: 600 11px var(--font-mono); padding: 4px 8px; border-radius: 6px; cursor: pointer; display: inline-flex; align-items: center; }
    .ranges button:hover { color: var(--text); }
    .ranges button.on { background: var(--surface-hover); color: var(--c-primary); }
  `,
})
export class ChartWidget {
  readonly device = input<Device | null>(null);
  readonly template = input.required<Template>();
  readonly pins = input<number[]>([]);
  readonly preview = input(false);

  private readonly store = inject(IotStore);
  protected readonly ranges = RANGES;
  protected readonly range = signal(RANGES[1]);
  private readonly hist = signal<Record<number, TelemetryPoint[]>>({});

  constructor() {
    // (Re)load history whenever the device, pins or range change.
    effect(() => {
      const d = this.device(), pins = this.pins(), r = this.range();
      if (!d || this.preview()) return;
      const from = Date.now() - r.ms;
      Promise.all(pins.map((p) => this.store.history(d.id, p, from).then((pts) => [p, pts] as const)))
        .then((rows) => this.hist.set(Object.fromEntries(rows)))
        .catch(() => this.hist.set({}));
    });
    // Append live values so the chart scrolls in realtime.
    effect(() => {
      const d = this.device();
      const s = this.store.state()[d?.id ?? ''];
      if (!d || !s) return;
      untracked(() => {
        const now = Date.now(), from = now - this.range().ms;
        const next = { ...this.hist() };
        let changed = false;
        for (const p of this.pins()) {
          const v = Number(s[p]);
          const arr = next[p];
          if (!arr || Number.isNaN(v)) continue;
          const last = arr[arr.length - 1];
          if (last && now - last.t < 1500) continue;
          next[p] = [...arr.filter((x) => x.t >= from), { t: now, v }];
          changed = true;
        }
        if (changed) this.hist.set(next);
      });
    });
  }

  protected readonly series = computed<Series[]>(() => {
    const tpl = this.template();
    return this.pins().map((p, i) => {
      const ds = tpl.datastreams.find((d) => d.pin === p);
      const palette = ['#22d3ee', '#8b5cf6', '#f472b6', '#34d399'];
      return {
        name: ds?.name ?? 'V' + p, color: ds?.color || palette[i % 4], unit: ds?.unit, decimals: ds?.decimals,
        points: this.preview() ? demoCurve(i) : this.hist()[p] ?? [],
      };
    });
  });
  protected readonly names = computed(() => this.series().map((s) => s.name).join(', '));

  protected exportCsv() {
    const rows = ['series,timestamp,value'];
    for (const s of this.series()) for (const p of s.points) rows.push(`"${s.name}",${new Date(p.t).toISOString()},${p.v}`);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' }));
    a.download = `${this.device()?.name ?? 'chart'}-${this.range().label}.csv`.replace(/\s+/g, '_');
    a.click();
    URL.revokeObjectURL(a.href);
  }
}

function demoCurve(i: number): TelemetryPoint[] {
  const now = Date.now();
  return Array.from({ length: 80 }, (_, k) => ({ t: now - (80 - k) * 45_000, v: 50 + Math.sin(k / 8 + i * 2) * 18 + Math.sin(k / 2.3) * 4 + i * 10 }));
}

/* ============================ Terminal ============================ */
@Component({
  selector: 'jb-terminal-widget',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:flex;flex-direction:column;gap:8px' },
  template: `
    <div class="screen" #screen role="log" aria-live="polite">
      @for (l of lines(); track $index) { <div [class.in]="l.startsWith('<')" [class.out]="l.startsWith('>')">{{ l }}</div> }
      @if (!lines().length) { <div class="faint">Type <b>help</b> and press Enter…</div> }
    </div>
    <form (submit)="send($event, cmd)"><span>$</span><input #cmd placeholder="command" aria-label="Terminal input" [disabled]="preview()" autocomplete="off" /></form>`,
  styles: `
    .screen { flex: 1; min-height: 0; overflow-y: auto; background: #02040a; border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px;
      font: 12px/1.6 var(--font-mono); color: #9fb3d1; }
    .screen .in { color: var(--c-success); } .screen .out { color: #22d3ee; }
    form { display: flex; align-items: center; gap: 8px; background: var(--bg-elev); border: 1px solid var(--border-strong); border-radius: 8px; padding: 0 10px; }
    form span { color: var(--c-primary); font-family: var(--font-mono); }
    input { flex: 1; height: 34px; background: none; border: 0; outline: none; color: var(--text); font: 12px var(--font-mono); }
  `,
})
export class TerminalWidget {
  readonly device = input<Device | null>(null);
  readonly pin = input(0);
  readonly preview = input(false);
  private readonly store = inject(IotStore);
  private readonly screen = viewChild<ElementRef<HTMLElement>>('screen');
  protected readonly lines = signal<string[]>([]);
  private last?: string;

  constructor() {
    effect(() => {
      const d = this.device();
      const v = d ? this.store.state()[d.id]?.[this.pin()] : undefined;
      if (v === undefined || v === this.last) return;
      this.last = v;
      untracked(() => {
        this.lines.update((l) => [...l, v].slice(-200));
        queueMicrotask(() => { const el = this.screen()?.nativeElement; if (el) el.scrollTop = el.scrollHeight; });
      });
    });
  }

  ngOnInit() {
    if (this.preview()) this.lines.set(['> status', '< fw 2.4.1 · ip 192.168.1.42 · rssi -61 dBm']);
  }

  protected send(e: Event, input: HTMLInputElement) {
    e.preventDefault();
    const d = this.device(), v = input.value.trim();
    if (!d || !v) return;
    this.last = v;
    this.lines.update((l) => [...l, '> ' + v]);
    this.store.writePin(d.id, this.pin(), v);
    input.value = '';
  }
}

/* ============================ Map ============================ */
@Component({
  selector: 'jb-map-widget',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:flex;flex-direction:column;gap:8px' },
  template: `
    @if (src(); as s) {
      <iframe [src]="s" title="Device location map" loading="lazy" referrerpolicy="no-referrer"></iframe>
      <div class="row text-xs muted mono"><jb-icon name="map" [size]="14" /> {{ coords()!.lat.toFixed(4) }}, {{ coords()!.lng.toFixed(4) }}</div>
    } @else {
      <div class="empty" style="flex:1;padding:0">No location yet</div>
    }`,
  styles: `iframe { flex: 1; width: 100%; border: 1px solid var(--border); border-radius: 10px; filter: saturate(.8) contrast(1.05); min-height: 0; }
    :host-context([data-theme='dark']) iframe { filter: invert(.9) hue-rotate(180deg) saturate(.7) brightness(.9); }`,
})
export class MapWidget {
  readonly device = input<Device | null>(null);
  readonly pin = input<number | undefined>(undefined);
  private readonly store = inject(IotStore);
  private readonly sanitizer = inject(DomSanitizer);

  protected readonly coords = computed(() => {
    const d = this.device();
    const raw = d && this.pin() !== undefined ? this.store.value(d.id, this.pin()) : undefined;
    const [la, ln] = (raw ?? '').split(',').map(Number);
    const lat = Number.isFinite(la) && raw ? la : d?.lat ?? 14.5995;
    const lng = Number.isFinite(ln) && raw ? ln : d?.lng ?? 120.9842;
    return { lat, lng };
  });
  protected readonly src = computed(() => {
    const { lat, lng } = this.coords();
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const dd = 0.01;
    // Only numeric values are interpolated, so trusting this URL is safe.
    const url = `https://www.openstreetmap.org/export/embed.html?bbox=${lng - dd},${lat - dd},${lng + dd},${lat + dd}&layer=mapnik&marker=${lat},${lng}`;
    return this.sanitizer.bypassSecurityTrustResourceUrl(url);
  });
}
