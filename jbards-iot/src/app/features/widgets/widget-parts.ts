import {
  ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, effect, inject, input, signal, untracked, viewChild,
} from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { Device, Photo, Template, TelemetryPoint } from '../../core/models';
import { IOT_BACKEND } from '../../core/backend/backend';
import { ToastService } from '../../core/services/toast';
import { TimeAgoPipe } from '../../shared/time-ago';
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
    .ranges { display: flex; gap: 2px; background: var(--bg-elev); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 2px; }
    .ranges button { border: 0; background: none; color: var(--text-faint); font: 600 11px var(--font-mono); padding: 4px 8px; border-radius: var(--radius-md); cursor: pointer; display: inline-flex; align-items: center; }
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
      const palette = ['#ff5b1f', '#3d7bf7', '#2fb36f', '#f0b429'];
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
    .screen { flex: 1; min-height: 0; overflow-y: auto; background: #02040a; border: 1px solid var(--border); border-radius: var(--radius-md); padding: 10px 12px;
      font: 12px/1.6 var(--font-mono); color: #9fb3d1; }
    .screen .in { color: var(--c-success); } .screen .out { color: #ff5b1f; }
    form { display: flex; align-items: center; gap: 8px; background: var(--bg-elev); border: 1px solid var(--border-strong); border-radius: var(--radius-md); padding: 0 10px; }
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
  styles: `iframe { flex: 1; width: 100%; border: 1px solid var(--border); border-radius: var(--radius-md); filter: saturate(.8) contrast(1.05); min-height: 0; }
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

/* ============================ Camera ============================ */
interface Shot { photo: Photo; url: string }

@Component({
  selector: 'jb-camera-widget',
  imports: [Icon, TimeAgoPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="view" [class.live]="live()">
      @if (preview()) {
        <div class="empty"><jb-icon name="camera" [size]="30" /><span>Photos and live view show here</span></div>
      } @else if (missing()) {
        <div class="empty"><jb-icon name="camera" [size]="30" /><span>The camera board for this widget isn't in your account (deleted, or not shared with you).</span></div>
      } @else if (shown(); as src) {
        <img [src]="src" [alt]="live() ? 'Live view' : 'Photo'" (click)="!live() && open.set(true)" />
      } @else {
        <div class="empty"><jb-icon name="camera" [size]="30" />
          <span>{{ live() ? 'Waiting for the camera…' : 'No photos yet. Press "Take photo".' }}</span></div>
      }
      @if (source()) { <span class="tag src"><jb-icon name="camera" [size]="11" /> {{ source() }}</span> }
      @if (live()) { <span class="tag live-tag"><i></i> LIVE</span> }
      @else if (current(); as c) { <span class="tag">{{ c.photo.createdAt | timeAgo }}</span> }
      @if (busy()) { <span class="tag busy"><span class="spin"></span> Taking photo…</span> }
    </div>
    <div class="bar">
      <button class="btn primary sm" (click)="shoot()" [disabled]="preview() || busy() || shotPin() < 0"><jb-icon name="camera" [size]="14" /> Take photo</button>
      <button class="btn sm" [class.on]="live()" (click)="toggleLive()" [disabled]="preview() || livePin() < 0" [attr.aria-pressed]="live()">
        <jb-icon name="play" [size]="14" /> {{ live() ? 'Stop live' : 'Live view' }}</button>
      <span class="grow"></span>
      @if (current(); as c) {
        @if (!live()) {
          <a class="btn ghost sm icon" [href]="c.url" [attr.download]="fileName(c.photo)" title="Download" aria-label="Download photo"><jb-icon name="download" [size]="14" /></a>
          <button class="btn ghost sm icon" (click)="remove(c)" title="Delete" aria-label="Delete photo"><jb-icon name="trash" [size]="14" /></button>
        }
      }
    </div>
    @if (shots().length) {
      <div class="strip" role="list">
        @for (s of shots(); track s.photo.id) {
          <button role="listitem" class="thumb" [class.sel]="!live() && current()?.photo?.id === s.photo.id" (click)="pick(s)" [title]="s.photo.createdAt">
            <img [src]="s.url" alt="" loading="lazy" /></button>
        }
      </div>
    }
    @if (note()) { <p class="note">{{ note() }}</p> }
    @if (open() && current(); as c) {
      <div class="full" (click)="open.set(false)" role="dialog" aria-label="Photo"><img [src]="c.url" alt="Photo" /></div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 8px; min-height: 0; }
    .view { position: relative; flex: 1; min-height: 120px; border-radius: var(--radius-md); overflow: hidden; background: #05070d; border: 1px solid var(--border); display: grid; place-items: center; }
    .view.live { border-color: rgba(239, 68, 68, .6); }
    .view img { width: 100%; height: 100%; object-fit: contain; cursor: zoom-in; }
    .view.live img { cursor: default; }
    .empty { display: grid; justify-items: center; gap: 8px; color: var(--text-faint); font-size: 12px; text-align: center; padding: 12px; }
    .tag { position: absolute; left: 8px; top: 8px; background: rgba(0, 0, 0, .6); color: #fff; font: 11px var(--font-mono); padding: 3px 7px; border-radius: var(--radius-sm); display: flex; align-items: center; gap: 6px; }
    .tag.busy { left: auto; right: 8px; }
    .tag.src { left: auto; right: 8px; bottom: 8px; top: auto; }
    .live-tag i { width: 8px; height: 8px; border-radius: 50%; background: #ef4444; animation: blink 1s infinite; }
    @keyframes blink { 50% { opacity: .3; } }
    .spin { width: 10px; height: 10px; border: 2px solid rgba(255, 255, 255, .3); border-top-color: #fff; border-radius: 50%; animation: sp .8s linear infinite; }
    @keyframes sp { to { transform: rotate(360deg); } }
    .bar { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
    .bar .grow { flex: 1; }
    .btn.on { border-color: #ef4444; color: #fca5a5; }
    .strip { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; }
    .thumb { flex: none; width: 56px; height: 42px; padding: 0; border-radius: var(--radius-sm); overflow: hidden; border: 2px solid transparent; background: #000; cursor: pointer; }
    .thumb.sel { border-color: var(--c-primary); }
    .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .note { margin: 0; font-size: 11px; color: var(--text-faint); }
    .full { position: fixed; inset: 0; z-index: 120; background: rgba(0, 0, 0, .85); display: grid; place-items: center; padding: 16px; cursor: zoom-out; }
    .full img { max-width: 100%; max-height: 100%; border-radius: var(--radius-md); }
  `,
})
export class CameraWidget implements OnDestroy {
  readonly device = input<Device | null>(null);
  /** [take photo datastream, live view datastream] */
  readonly pins = input<number[]>([]);
  readonly preview = input(false);
  /** Name of the camera board when it isn't the device whose dashboard this is. */
  readonly source = input('');
  readonly missing = input(false);
  private readonly store = inject(IotStore);
  private readonly api = inject(IOT_BACKEND);
  private readonly toast = inject(ToastService);

  protected readonly shots = signal<Shot[]>([]);
  protected readonly current = signal<Shot | null>(null);
  protected readonly live = signal(false);
  protected readonly liveUrl = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly open = signal(false);
  protected readonly note = signal('');
  protected readonly shotPin = computed(() => this.pins()[0] ?? -1);
  protected readonly livePin = computed(() => this.pins()[1] ?? -1);
  protected readonly shown = computed(() => (this.live() ? this.liveUrl() : this.current()?.url ?? null));

  private stop?: () => void;
  private keepAlive?: ReturnType<typeof setInterval>;
  private busyTimer?: ReturnType<typeof setTimeout>;
  private fetching = false;
  private wantSeq = 0;

  constructor() {
    effect(() => {
      const d = this.device();
      if (this.preview() || !d) return;
      untracked(() => this.start(d.id));
    });
  }

  private async start(deviceId: string) {
    this.stop?.();
    this.stop = this.api.watchCamera(deviceId, (p) => this.added(p), (seq) => this.liveTick(deviceId, seq));
    try {
      const list = await this.api.listPhotos(deviceId, 12);
      const shots = await Promise.all(list.map(async (photo) => ({ photo, url: await this.api.photoUrl(photo.path) })));
      this.shots.set(shots);
      this.current.set(shots[0] ?? null);
      this.note.set(this.keepNote());
    } catch (e) {
      this.note.set((e as Error).message);
    }
  }

  private keepNote() {
    return this.store.isPro() ? 'Photos are kept 30 days.' : 'Free plan: photos are kept 1 day (30 days on Pro).';
  }

  private async added(photo: Photo) {
    try {
      const shot = { photo, url: await this.api.photoUrl(photo.path) };
      this.shots.update((s) => [shot, ...s.filter((x) => x.photo.id !== photo.id)].slice(0, 24));
      this.current.set(shot);
      this.busy.set(false);
      clearTimeout(this.busyTimer);
    } catch { /* shows on the next load */ }
  }

  private async liveTick(deviceId: string, seq: number) {
    if (!this.live()) return;
    this.wantSeq = seq;
    if (this.fetching) return;          // slow network: skip pictures instead of piling up
    this.fetching = true;
    try {
      const url = await this.api.liveFrame(deviceId);
      if (url && this.live()) {
        const old = this.liveUrl();
        this.liveUrl.set(url);
        if (old?.startsWith('blob:')) URL.revokeObjectURL(old);
      }
    } finally {
      this.fetching = false;
    }
  }

  /** A number that changes every write, so the board sees each request. */
  private stamp() { return String(Math.floor(Date.now() / 1000) % 1_000_000 || 1); }

  protected shoot() {
    const d = this.device();
    if (!d || this.shotPin() < 0) return;
    this.store.writePin(d.id, this.shotPin(), this.stamp());
    this.busy.set(true);
    clearTimeout(this.busyTimer);
    this.busyTimer = setTimeout(() => {
      if (!this.busy()) return;
      this.busy.set(false);
      this.toast.error('No photo yet', 'Is the camera board online? It takes the photo at its next sync.');
    }, 25_000);
  }

  protected toggleLive() {
    const d = this.device();
    if (!d || this.livePin() < 0) return;
    if (this.live()) { this.endLive(); return; }
    this.live.set(true);
    this.liveUrl.set(null);
    this.store.writePin(d.id, this.livePin(), this.stamp());
    // The board streams for 45 s after each write: keep it going while this is open.
    this.keepAlive = setInterval(() => {
      if (document.hidden) { this.endLive(); return; }
      this.store.writePin(d.id, this.livePin(), this.stamp());
    }, 20_000);
    void this.liveTick(d.id, 0);
  }

  private endLive() {
    clearInterval(this.keepAlive);
    this.keepAlive = undefined;
    if (!this.live()) return;
    this.live.set(false);
    const d = this.device();
    if (d && this.livePin() >= 0) this.store.writePin(d.id, this.livePin(), '0');
    const old = this.liveUrl();
    if (old?.startsWith('blob:')) URL.revokeObjectURL(old);
    this.liveUrl.set(null);
  }

  protected pick(s: Shot) { if (this.live()) this.endLive(); this.current.set(s); }

  protected async remove(s: Shot) {
    if (!confirm('Delete this photo?')) return;
    try {
      await this.api.deletePhoto(s.photo.id);
      const rest = this.shots().filter((x) => x.photo.id !== s.photo.id);
      this.shots.set(rest);
      this.current.set(rest[0] ?? null);
    } catch (e) { this.toast.error('Could not delete the photo', (e as Error).message); }
  }

  protected fileName(p: Photo) { return `photo-${p.createdAt.replace(/[:.]/g, '-')}.jpg`; }

  ngOnDestroy() {
    this.endLive();
    this.stop?.();
    clearTimeout(this.busyTimer);
  }
}
