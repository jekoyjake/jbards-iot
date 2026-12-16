import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, input, signal,
} from '@angular/core';
import { TelemetryPoint } from '../core/models';

export interface Series { name: string; color: string; unit?: string; decimals?: number; points: TelemetryPoint[]; }

/* ============================ Sparkline ============================ */
@Component({
  selector: 'jb-sparkline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:block' },
  template: `
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" width="100%" [attr.height]="height()" aria-hidden="true">
      <defs>
        <linearGradient [attr.id]="gid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" [attr.stop-color]="color()" stop-opacity=".35" />
          <stop offset="1" [attr.stop-color]="color()" stop-opacity="0" />
        </linearGradient>
      </defs>
      @if (paths(); as p) {
        <path [attr.d]="p.area" [attr.fill]="'url(#' + gid + ')'" />
        <path [attr.d]="p.line" fill="none" [attr.stroke]="color()" stroke-width="1.6" vector-effect="non-scaling-stroke" />
      }
    </svg>`,
})
export class Sparkline {
  readonly points = input<TelemetryPoint[]>([]);
  readonly color = input('#ff5b1f');
  readonly height = input(36);
  protected readonly gid = 'sg' + Math.random().toString(36).slice(2, 8);
  protected readonly paths = computed(() => {
    const pts = this.points();
    if (pts.length < 2) return null;
    const vs = pts.map((p) => p.v);
    const min = Math.min(...vs), max = Math.max(...vs), span = max - min || 1;
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${(i / (pts.length - 1)) * 100},${28 - ((p.v - min) / span) * 26}`).join('');
    return { line, area: `${line}L100,30L0,30Z` };
  });
}

/* ============================ Gauge ============================ */
@Component({
  selector: 'jb-gauge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:block' },
  template: `
    <svg viewBox="0 0 200 170" width="100%" height="100%" role="meter"
         [attr.aria-valuenow]="value()" [attr.aria-valuemin]="min()" [attr.aria-valuemax]="max()" [attr.aria-label]="label()">
      <defs>
        <linearGradient [attr.id]="gid" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" [attr.stop-color]="color()" stop-opacity=".55" />
          <stop offset="1" [attr.stop-color]="arcColor()" />
        </linearGradient>
        <filter [attr.id]="gid + 'f'" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="4" /></filter>
      </defs>
      <!-- ticks -->
      @for (t of ticks; track $index) {
        <line [attr.x1]="t.x1" [attr.y1]="t.y1" [attr.x2]="t.x2" [attr.y2]="t.y2" stroke="var(--border-strong)" [attr.stroke-width]="t.major ? 2 : 1" />
      }
      <path [attr.d]="track" fill="none" stroke="var(--bg-elev)" stroke-width="14" stroke-linecap="round" />
      <path [attr.d]="track" fill="none" [attr.stroke]="'url(#' + gid + ')'" stroke-width="14" stroke-linecap="round"
            [attr.stroke-dasharray]="len" [attr.stroke-dashoffset]="offset()" [attr.filter]="'url(#' + gid + 'f)'" opacity=".55"
            style="transition: stroke-dashoffset .6s var(--ease-out)" />
      <path [attr.d]="track" fill="none" [attr.stroke]="'url(#' + gid + ')'" stroke-width="10" stroke-linecap="round"
            [attr.stroke-dasharray]="len" [attr.stroke-dashoffset]="offset()" style="transition: stroke-dashoffset .6s var(--ease-out)" />
      <text x="100" y="98" text-anchor="middle" fill="var(--text)" font-family="var(--font-display)" font-weight="600" font-size="34">{{ display() }}</text>
      <text x="100" y="120" text-anchor="middle" fill="var(--text-muted)" font-family="var(--font-mono)" font-size="12">{{ unit() }}</text>
      <text x="34" y="160" text-anchor="middle" fill="var(--text-faint)" font-family="var(--font-mono)" font-size="10">{{ min() }}</text>
      <text x="166" y="160" text-anchor="middle" fill="var(--text-faint)" font-family="var(--font-mono)" font-size="10">{{ max() }}</text>
    </svg>`,
})
export class Gauge {
  readonly value = input<number | null>(null);
  readonly min = input(0);
  readonly max = input(100);
  readonly unit = input('');
  readonly decimals = input(0);
  readonly color = input('#ff5b1f');
  readonly warn = input<number | undefined>(undefined);
  readonly crit = input<number | undefined>(undefined);
  readonly label = input('Gauge');

  protected readonly gid = 'gg' + Math.random().toString(36).slice(2, 8);
  // 270° arc, radius 70, centred at (100,95)
  private static arcPoint(deg: number, r: number) {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: 100 + r * Math.cos(rad), y: 95 + r * Math.sin(rad) };
  }
  protected readonly track = (() => {
    const s = Gauge.arcPoint(-135, 70), e = Gauge.arcPoint(135, 70);
    return `M${s.x},${s.y} A70,70 0 1 1 ${e.x},${e.y}`;
  })();
  protected readonly len = 2 * Math.PI * 70 * 0.75;
  protected readonly ticks = Array.from({ length: 28 }, (_, i) => {
    const deg = -135 + (270 / 27) * i, major = i % 3 === 0;
    const a = Gauge.arcPoint(deg, 86), b = Gauge.arcPoint(deg, major ? 80 : 83);
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y, major };
  });
  private readonly ratio = computed(() => {
    const v = this.value();
    if (v === null || Number.isNaN(v)) return 0;
    return Math.min(1, Math.max(0, (v - this.min()) / (this.max() - this.min() || 1)));
  });
  protected readonly offset = computed(() => this.len * (1 - this.ratio()));
  protected readonly display = computed(() => {
    const v = this.value();
    return v === null || Number.isNaN(v) ? '—' : v.toFixed(this.decimals());
  });
  protected readonly arcColor = computed(() => {
    const v = this.value() ?? -Infinity, c = this.crit(), w = this.warn();
    if (c !== undefined && v >= c) return '#f87171';
    if (w !== undefined && v >= w) return '#fbbf24';
    return this.color();
  });
}

/* ============================ Line chart ============================ */
@Component({
  selector: 'jb-line-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:block;position:relative;width:100%;height:100%', '(pointerleave)': 'hover.set(null)' },
  template: `
    <svg [attr.width]="w()" [attr.height]="h()" (pointermove)="onMove($event)" role="img" [attr.aria-label]="ariaLabel()">
      <defs>
        @for (s of scaled(); track s.name; let i = $index) {
          <linearGradient [attr.id]="gid + i" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" [attr.stop-color]="s.color" stop-opacity=".28" />
            <stop offset="1" [attr.stop-color]="s.color" stop-opacity="0" />
          </linearGradient>
        }
      </defs>
      @for (g of yTicks(); track $index) {
        <line [attr.x1]="pad.l" [attr.x2]="w() - pad.r" [attr.y1]="g.y" [attr.y2]="g.y" stroke="var(--border)" stroke-dasharray="3 5" />
        <text [attr.x]="pad.l - 8" [attr.y]="g.y + 4" text-anchor="end" class="axis">{{ g.label }}</text>
      }
      @for (g of xTicks(); track $index) {
        <text [attr.x]="g.x" [attr.y]="h() - 6" text-anchor="middle" class="axis">{{ g.label }}</text>
      }
      @for (s of scaled(); track s.name; let i = $index) {
        @if (scaled().length === 1) { <path [attr.d]="s.area" [attr.fill]="'url(#' + gid + i + ')'" /> }
        <path [attr.d]="s.line" fill="none" [attr.stroke]="s.color" stroke-width="2" stroke-linejoin="round"
              [style.filter]="'drop-shadow(0 0 6px ' + s.color + '66)'" />
      }
      @if (hover(); as hv) {
        <line [attr.x1]="hv.x" [attr.x2]="hv.x" [attr.y1]="pad.t" [attr.y2]="h() - pad.b" stroke="var(--c-primary)" stroke-opacity=".5" />
        @for (p of hv.points; track p.name) {
          <circle [attr.cx]="hv.x" [attr.cy]="p.y" r="4" [attr.fill]="p.color" stroke="var(--bg)" stroke-width="2" />
        }
      }
    </svg>
    @if (hover(); as hv) {
      <div class="tip" [style.left.px]="hv.x" [style.top.px]="pad.t">
        <div class="t">{{ hv.time }}</div>
        @for (p of hv.points; track p.name) {
          <div class="r"><i [style.background]="p.color"></i>{{ p.name }} <b>{{ p.label }}</b></div>
        }
      </div>
    }
    @if (!hasData()) { <div class="nodata">Waiting for data…</div> }`,
  styles: `
    svg { display: block; overflow: visible; touch-action: none; }
    .axis { font: 10px var(--font-mono); fill: var(--text-faint); }
    .tip { position: absolute; transform: translateX(-50%) translateY(-100%); pointer-events: none; white-space: nowrap;
      background: var(--surface-strong); border: 1px solid var(--border-strong); border-radius: var(--radius-md); padding: 6px 10px;
      font-size: 11px; box-shadow: var(--shadow-2); z-index: 2; }
    .tip .t { font-family: var(--font-mono); color: var(--text-muted); margin-bottom: 2px; }
    .tip .r { display: flex; align-items: center; gap: 6px; }
    .tip i { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
    .tip b { font-family: var(--font-mono); margin-left: auto; padding-left: 10px; }
    .nodata { position: absolute; inset: 0; display: grid; place-items: center; color: var(--text-faint); font: 12px var(--font-mono); letter-spacing: .1em; }
  `,
})
export class LineChart {
  readonly series = input<Series[]>([]);
  readonly ariaLabel = input('Time series chart');

  private readonly el = inject(ElementRef<HTMLElement>);
  protected readonly w = signal(400);
  protected readonly h = signal(200);
  protected readonly hover = signal<{ x: number; time: string; points: { name: string; color: string; y: number; label: string }[] } | null>(null);
  protected readonly pad = { l: 44, r: 12, t: 12, b: 24 };
  protected readonly gid = 'lc' + Math.random().toString(36).slice(2, 8);

  constructor() {
    const ro = new ResizeObserver(([e]) => {
      this.w.set(Math.max(120, e.contentRect.width));
      this.h.set(Math.max(80, e.contentRect.height));
    });
    ro.observe(this.el.nativeElement);
    inject(DestroyRef).onDestroy(() => ro.disconnect());
  }

  protected readonly hasData = computed(() => this.series().some((s) => s.points.length > 1));

  private readonly domain = computed(() => {
    const all = this.series().flatMap((s) => s.points);
    if (!all.length) return { t0: Date.now() - 3600e3, t1: Date.now(), v0: 0, v1: 1 };
    let t0 = Infinity, t1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of all) { t0 = Math.min(t0, p.t); t1 = Math.max(t1, p.t); v0 = Math.min(v0, p.v); v1 = Math.max(v1, p.v); }
    const padV = (v1 - v0) * 0.12 || Math.abs(v1) * 0.1 || 1;
    return { t0, t1: t1 === t0 ? t0 + 1 : t1, v0: v0 - padV, v1: v1 + padV };
  });

  private sx = (t: number) => { const d = this.domain(); return this.pad.l + ((t - d.t0) / (d.t1 - d.t0)) * (this.w() - this.pad.l - this.pad.r); };
  private sy = (v: number) => { const d = this.domain(); return this.h() - this.pad.b - ((v - d.v0) / (d.v1 - d.v0)) * (this.h() - this.pad.t - this.pad.b); };

  protected readonly scaled = computed(() => {
    this.w(); this.h();
    const base = this.h() - this.pad.b;
    return this.series().map((s) => {
      const pts = decimate(s.points, Math.floor(this.w() / 2));
      const line = pts.map((p, i) => `${i ? 'L' : 'M'}${this.sx(p.t).toFixed(1)},${this.sy(p.v).toFixed(1)}`).join('');
      const area = pts.length ? `${line}L${this.sx(pts[pts.length - 1].t)},${base}L${this.sx(pts[0].t)},${base}Z` : '';
      return { name: s.name, color: s.color, line, area };
    });
  });

  protected readonly yTicks = computed(() => {
    this.h();
    const d = this.domain();
    return Array.from({ length: 5 }, (_, i) => {
      const v = d.v0 + ((d.v1 - d.v0) * i) / 4;
      return { y: this.sy(v), label: Math.abs(v) >= 1000 ? (v / 1000).toFixed(1) + 'k' : v.toFixed(Math.abs(v) < 10 ? 1 : 0) };
    });
  });

  protected readonly xTicks = computed(() => {
    this.w();
    const d = this.domain();
    const n = Math.max(2, Math.floor(this.w() / 110));
    const long = d.t1 - d.t0 > 86_400_000 * 1.5;
    return Array.from({ length: n }, (_, i) => {
      const t = d.t0 + ((d.t1 - d.t0) * i) / (n - 1);
      const dt = new Date(t);
      return { x: this.sx(t), label: long ? dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : dt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) };
    });
  });

  protected onMove(ev: PointerEvent) {
    if (!this.hasData()) return;
    const x = ev.offsetX;
    const d = this.domain();
    const t = d.t0 + ((x - this.pad.l) / (this.w() - this.pad.l - this.pad.r)) * (d.t1 - d.t0);
    const points = this.series().filter((s) => s.points.length).map((s) => {
      const p = nearest(s.points, t);
      return { name: s.name, color: s.color, y: this.sy(p.v), label: p.v.toFixed(s.decimals ?? 1) + (s.unit ? ' ' + s.unit : '') };
    });
    this.hover.set({ x: Math.min(Math.max(x, this.pad.l), this.w() - this.pad.r), time: new Date(t).toLocaleString(), points });
  }
}

function nearest(pts: TelemetryPoint[], t: number): TelemetryPoint {
  let lo = 0, hi = pts.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m].t < t) lo = m; else hi = m; }
  return Math.abs(pts[lo].t - t) < Math.abs(pts[hi].t - t) ? pts[lo] : pts[hi];
}

/** Min/max bucket decimation: keeps peaks while bounding path length to ~2 points per pixel. */
function decimate(pts: TelemetryPoint[], buckets: number): TelemetryPoint[] {
  if (pts.length <= buckets * 2) return pts;
  const size = pts.length / buckets, out: TelemetryPoint[] = [];
  for (let b = 0; b < buckets; b++) {
    const slice = pts.slice(Math.floor(b * size), Math.floor((b + 1) * size));
    if (!slice.length) continue;
    let mn = slice[0], mx = slice[0];
    for (const p of slice) { if (p.v < mn.v) mn = p; if (p.v > mx.v) mx = p; }
    out.push(...(mn.t < mx.t ? [mn, mx] : [mx, mn]));
  }
  return out;
}
