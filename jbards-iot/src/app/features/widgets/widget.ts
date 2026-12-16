import { ChangeDetectionStrategy, Component, computed, inject, input, OnDestroy, signal } from '@angular/core';
import { Datastream, Device, Template, Widget } from '../../core/models';
import { IotStore } from '../../core/services/iot-store';
import { Gauge, Sparkline } from '../../shared/charts';
import { Icon } from '../../shared/icon';
import { CameraWidget, ChartWidget, MapWidget, TerminalWidget } from './widget-parts';

/**
 * Renders one dashboard widget bound to a device's datastream.
 * In `preview` mode (template editor) controls are inert and show default data.
 */
@Component({
  selector: 'jb-widget',
  imports: [Gauge, Sparkline, Icon, ChartWidget, MapWidget, TerminalWidget, CameraWidget],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'card hud', '[class.preview]': 'preview()', '[style.--accent]': 'accent()' },
  template: `
    <header>
      <span class="title truncate">{{ widget().title }}</span>
      @if (ds(); as d) { <span class="pin">V{{ d.pin }}</span> }
    </header>
    <div class="body" [class]="'body t-' + widget().type">
      @switch (widget().type) {
        @case ('switch') {
          <div class="center col">
            <button class="switch big" role="switch" [attr.aria-checked]="on()" [attr.aria-label]="widget().title" (click)="toggle()"></button>
            <span class="state" [class.lit]="on()">{{ on() ? opt('onLabel', 'ON') : opt('offLabel', 'OFF') }}</span>
          </div>
        }
        @case ('button') {
          <div class="center">
            <button class="push" [class.down]="on()" [attr.aria-pressed]="on()" [attr.aria-label]="widget().title"
                    (pointerdown)="write('1')" (pointerup)="write('0')" (pointerleave)="on() && write('0')"
                    (keydown.space)="write('1')" (keyup.space)="write('0')">
              <jb-icon name="power" [size]="28" />
            </button>
          </div>
        }
        @case ('slider') {
          <div class="slider">
            <div class="big-num">{{ display() }}<small>{{ ds()?.unit }}</small></div>
            <input type="range" class="range" [min]="min()" [max]="max()" [step]="step()" [value]="num() ?? min()"
                   [style.--_p]="pct() + '%'" [attr.aria-label]="widget().title"
                   (input)="preview() || onSlide($any($event.target).value)" (change)="preview() || write($any($event.target).value)" />
            <div class="row faint text-xs mono"><span>{{ min() }}</span><span class="spacer"></span><span>{{ max() }}</span></div>
          </div>
        }
        @case ('gauge') {
          <jb-gauge class="fill" [value]="num()" [min]="min()" [max]="max()" [unit]="ds()?.unit ?? ''" [decimals]="ds()?.decimals ?? 0"
                    [color]="accent()" [warn]="$any(opt('warn'))" [crit]="$any(opt('crit'))" [label]="widget().title" />
        }
        @case ('value') {
          <div class="value">
            <div class="big-num xl">{{ display() }}<small>{{ ds()?.unit }}</small></div>
            <jb-sparkline [points]="spark()" [color]="accent()" [height]="44" />
          </div>
        }
        @case ('led') {
          <div class="center col">
            <div class="led" [class.lit]="on()" role="img" [attr.aria-label]="widget().title + (on() ? ' on' : ' off')"></div>
            <span class="state" [class.lit]="on()">{{ on() ? 'ACTIVE' : 'IDLE' }}</span>
          </div>
        }
        @case ('label') {
          <div class="center col"><div class="label-val">{{ raw() ?? '—' }}</div></div>
        }
        @case ('segmented') {
          <div class="center">
            <div class="seg" role="radiogroup" [attr.aria-label]="widget().title">
              @for (l of labels(); track $index) {
                <button role="radio" [attr.aria-checked]="num() === $index" [class.on]="num() === $index" (click)="write('' + $index)">{{ l }}</button>
              }
            </div>
          </div>
        }
        @case ('color') {
          <div class="color">
            <div class="swatch" [style.background]="raw() || '#3d7bf7'" ></div>
            <div class="presets">
              @for (c of presets; track c) {
                <button [style.background]="c" [class.on]="raw() === c" [attr.aria-label]="'Set colour ' + c" (click)="write(c)"></button>
              }
              <label class="custom" aria-label="Custom colour">
                <input type="color" [value]="raw() || '#3d7bf7'" (change)="write($any($event.target).value)" [disabled]="preview()" />
                <jb-icon name="plus" [size]="14" />
              </label>
            </div>
            <span class="mono text-xs muted">{{ raw() || '#3d7bf7' }}</span>
          </div>
        }
        @case ('chart') {
          <jb-chart-widget class="fill" [device]="device()" [template]="template()" [pins]="widget().pins ?? (widget().pin !== undefined ? [widget().pin!] : [])" [preview]="preview()" />
        }
        @case ('terminal') {
          <jb-terminal-widget class="fill" [device]="device()" [pin]="widget().pin ?? 0" [preview]="preview()" />
        }
        @case ('joystick') {
          <div class="joy-wrap">
            <div #pad class="joy" [class.active]="joyOn()" tabindex="0" role="application"
                 [attr.aria-label]="widget().title + ': drag to drive, or use the arrow keys'"
                 (pointerdown)="joyStart($event, pad)" (pointermove)="joyMove($event, pad)" (pointerup)="joyEnd()" (pointercancel)="joyEnd()"
                 (keydown)="joyKey($event, true)" (keyup)="joyKey($event, false)" (blur)="joyEnd()">
              <i class="cross"></i>
              <div class="knob" [style.transform]="'translate(' + joy().x * 0.89 + '%,' + -joy().y * 0.89 + '%)'"></div>
            </div>
            <div class="mono text-xs faint">X {{ joy().x }} · Y {{ joy().y }}</div>
          </div>
        }
        @case ('camera') {
          <jb-camera-widget class="fill" [device]="cam().device" [pins]="cam().pins" [preview]="preview()" [source]="cam().from" [missing]="cam().missing" />
        }
        @case ('map') {
          <jb-map-widget class="fill" [device]="device()" [pin]="widget().pin" />
        }
      }
    </div>`,
  styleUrl: './widget.scss',
})
export class WidgetView implements OnDestroy {
  readonly widget = input.required<Widget>();
  readonly device = input.required<Device | null>();
  readonly template = input.required<Template>();
  readonly preview = input(false);

  private readonly store = inject(IotStore);
  /**
   * Camera widget: whose photos it shows. Normally this device; with "Camera board" set (options.cameraDevice),
   * another board's, e.g. the ESP32-CAM's photos on the sensor ESP32's dashboard. Buttons then go to that board.
   */
  protected readonly cam = computed(() => {
    const w = this.widget(), own = this.device();
    const id = typeof w.options?.['cameraDevice'] === 'string' ? (w.options['cameraDevice'] as string) : '';
    if (!id || id === own?.id) return { device: own, pins: w.pins ?? [], from: '', missing: false };
    const src = this.store.devices().find((d) => d.id === id);
    if (!src) return { device: null, pins: [], from: '', missing: true };
    let pins = w.pins ?? [];
    if (src.templateId !== own?.templateId) {
      // A board of another project: its own camera module says which datastreams take photos and keep live view on.
      const m = this.store.templateMap().get(src.templateId)?.io?.modules?.find((x) => x.type === 'camera');
      pins = [m?.in?.['shot'] ?? -1, m?.in?.['live'] ?? -1];
    }
    return { device: src, pins, from: src.name, missing: false };
  });
  protected readonly presets = ['#ff5b1f', '#3d7bf7', '#2fb36f', '#f0b429', '#e5484d', '#8e6cf0', '#ffffff'];

  protected readonly ds = computed<Datastream | undefined>(() => {
    const pin = this.widget().pin ?? this.widget().pins?.[0];
    return this.template().datastreams.find((d) => d.pin === pin);
  });
  protected readonly accent = computed(() => this.ds()?.color || this.template().color || '#ff5b1f');
  protected readonly raw = computed(() => {
    const d = this.device();
    if (!d) return this.previewValue();
    return this.store.value(d.id, this.widget().pin) ?? this.ds()?.defaultValue;
  });
  protected readonly num = computed(() => {
    const r = this.raw();
    const n = r === undefined ? NaN : Number(r);
    return Number.isNaN(n) ? null : n;
  });
  protected readonly on = computed(() => (this.num() ?? 0) > 0);
  protected readonly min = computed(() => this.ds()?.min ?? 0);
  protected readonly max = computed(() => this.ds()?.max ?? 100);
  protected readonly step = computed(() => (this.ds()?.dataType === 'double' ? Math.pow(10, -(this.ds()?.decimals ?? 1)) : 1));
  protected readonly pct = computed(() => (((this.num() ?? this.min()) - this.min()) / (this.max() - this.min() || 1)) * 100);
  protected readonly display = computed(() => {
    const n = this.num();
    if (n === null) return this.raw() ?? '—';
    return n.toLocaleString(undefined, { minimumFractionDigits: this.ds()?.decimals ?? 0, maximumFractionDigits: this.ds()?.decimals ?? 0 });
  });
  protected readonly spark = computed(() => {
    const d = this.device();
    if (!d) return Array.from({ length: 30 }, (_, i) => ({ t: i, v: 50 + Math.sin(i / 3) * 20 + (i % 5) * 3 }));
    return this.store.sparks()[`${d.id}:${this.widget().pin}`] ?? [];
  });
  protected readonly labels = computed(() => {
    const l = this.opt('labels') as string[] | undefined;
    if (l?.length) return l;
    const n = Math.min(6, Math.max(2, this.max() - this.min() + 1));
    return Array.from({ length: n }, (_, i) => String(this.min() + i));
  });

  protected opt(key: string, fallback?: unknown): any {
    return this.widget().options?.[key] ?? fallback;
  }

  private previewValue(): string | undefined {
    const ds = this.ds();
    if (!ds) return undefined;
    if (ds.dataType === 'bool') return '1';
    if (ds.dataType === 'color') return ds.defaultValue ?? '#3d7bf7';
    if (ds.dataType === 'string') return 'Hello';
    const min = ds.min ?? 0, max = ds.max ?? 100;
    return (min + (max - min) * 0.62).toFixed(ds.decimals ?? 0);
  }

  private slideTimer?: ReturnType<typeof setTimeout>;
  protected onSlide(v: string) {
    // Throttle while dragging so we don't flood the device; final value is sent on change.
    clearTimeout(this.slideTimer);
    this.slideTimer = setTimeout(() => this.write(v), 120);
  }

  protected toggle() { this.write(this.on() ? '0' : '1'); }

  /* ---------- joystick: X / Y from −100 to 100, sent about 6 times a second while it moves ---------- */
  protected readonly joy = signal({ x: 0, y: 0 });
  protected readonly joyOn = signal(false);
  private joyTimer?: ReturnType<typeof setTimeout>;
  private joySent = { x: 0, y: 0 };
  private joyKeys = { x: 0, y: 0 };
  protected joyStart(e: PointerEvent, pad: HTMLElement) {
    if (this.preview()) return;
    pad.setPointerCapture(e.pointerId);
    this.joyOn.set(true);
    this.joyMove(e, pad);
  }
  protected joyMove(e: PointerEvent, pad: HTMLElement) {
    if (!this.joyOn()) return;
    const r = pad.getBoundingClientRect();
    let x = ((e.clientX - r.left) / r.width) * 2 - 1, y = 1 - ((e.clientY - r.top) / r.height) * 2;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    const snap = (v: number) => Math.round(v * 20) * 5;   // steps of 5: fewer writes
    this.joy.set({ x: snap(x), y: snap(y) });
    if (!this.joyTimer) this.joyTimer = setTimeout(() => { this.joyTimer = undefined; this.joySend(); }, 160);
  }
  protected joyEnd() {
    if (!this.joyOn() && !this.joy().x && !this.joy().y) return;
    this.joyOn.set(false);
    this.joyKeys = { x: 0, y: 0 };
    this.joy.set({ x: 0, y: 0 });
    clearTimeout(this.joyTimer);
    this.joyTimer = undefined;
    this.joySend();
  }
  protected joyKey(e: KeyboardEvent, down: boolean) {
    const axis = ({ ArrowLeft: ['x', -70], ArrowRight: ['x', 70], ArrowUp: ['y', 70], ArrowDown: ['y', -70] } as Record<string, ['x' | 'y', number]>)[e.key];
    if (!axis || this.preview()) return;
    e.preventDefault();
    this.joyKeys[axis[0]] = down ? axis[1] : 0;
    this.joy.set({ ...this.joyKeys });
    this.joySend();
  }
  private joySend() {
    const d = this.device(), [px, py] = this.widget().pins ?? [];
    const { x, y } = this.joy();
    if (this.preview() || !d) return;
    if (x !== this.joySent.x && px !== undefined && px >= 0) this.store.writePin(d.id, px, String(x));
    if (y !== this.joySent.y && py !== undefined && py >= 0) this.store.writePin(d.id, py, String(y));
    this.joySent = { x, y };
  }
  ngOnDestroy() { if (this.joyOn()) this.joyEnd(); }

  protected write(v: string) {
    const d = this.device(), pin = this.widget().pin;
    if (this.preview() || !d || pin === undefined) return;
    this.store.writePin(d.id, pin, v);
  }
}
