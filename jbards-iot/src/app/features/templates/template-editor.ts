import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { DataType, Datastream, HARDWARE, Template, WIDGET_CATALOG, Widget, WidgetType } from '../../core/models';
import { IotStore } from '../../core/services/iot-store';
import { ToastService } from '../../core/services/toast';
import { PLAN_LIMITS } from '../../core/plans';
import { Icon } from '../../shared/icon';
import { DashboardGrid, findSlot } from '../widgets/dashboard-grid';
import { ConnectPanel } from '../devices/connect-panel';
import { HardwarePanel } from './hardware-panel';
import { LogicPanel } from './logic-panel';

type Tab = 'dashboard' | 'datastreams' | 'hardware' | 'logic' | 'connect' | 'info';

@Component({
  selector: 'jb-template-editor',
  imports: [FormsModule, RouterLink, Icon, DashboardGrid, ConnectPanel, HardwarePanel, LogicPanel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)', '(window:beforeunload)': 'beforeUnload($event)' },
  templateUrl: './template-editor.html',
  styleUrl: './template-editor.scss',
})
export class TemplateEditor {
  readonly id = input.required<string>();
  protected readonly store = inject(IotStore);
  private readonly toast = inject(ToastService);
  protected readonly freeDs = PLAN_LIMITS.free.datastreams!;
  private readonly router = inject(Router);

  protected readonly catalog = WIDGET_CATALOG;
  protected readonly hardware = HARDWARE;
  protected readonly dataTypes: DataType[] = ['double', 'int', 'bool', 'string', 'color', 'location'];
  protected readonly icons = ['chip', 'leaf', 'bolt', 'wind', 'thermo', 'droplet', 'home', 'shield', 'bulb', 'activity', 'globe', 'cpu'];
  protected readonly colors = ['#ff5b1f', '#3d7bf7', '#2fb36f', '#f0b429', '#e5484d', '#8e6cf0', '#14b8a6', '#a3a098'];

  protected readonly tab = signal<Tab>('dashboard');
  protected readonly draft = signal<Template | null>(null);
  protected readonly selectedId = signal<string | null>(null);
  protected readonly saving = signal(false);
  private readonly history: Template[] = [];

  protected readonly source = computed(() => { const t = this.store.templateMap().get(this.id()); return t && !t.shared ? t : null; });
  protected readonly dirty = computed(() => {
    const d = this.draft(), s = this.source();
    return !!d && !!s && JSON.stringify(d) !== JSON.stringify(s);
  });
  protected readonly selected = computed(() => this.draft()?.widgets.find((w) => w.id === this.selectedId()) ?? null);
  protected readonly selectedSpec = computed(() => this.catalog.find((c) => c.type === this.selected()?.type));
  protected readonly deviceCount = computed(() => this.store.devices().filter((d) => d.templateId === this.id()).length);

  constructor() {
    // Load a fresh draft when the route id changes (not on every store update).
    effect(() => {
      const s = this.source();
      untracked(() => { if (s && this.draft()?.id !== s.id) this.draft.set(structuredClone(s)); });
    });
    // App ID / App Key are managed by the server (e.g. "Make a new App Key"): keep the draft in step without marking it dirty.
    effect(() => {
      const s = this.source();
      untracked(() => {
        const d = this.draft();
        if (s && d && d.id === s.id && (d.appId !== s.appId || d.appKey !== s.appKey)) this.draft.set({ ...d, appId: s.appId, appKey: s.appKey });
      });
    });
  }

  /* ---------- draft mutations (with undo) ---------- */
  protected mutate(fn: (t: Template) => void) {
    const d = this.draft();
    if (!d) return;
    this.history.push(structuredClone(d));
    if (this.history.length > 50) this.history.shift();
    const next = structuredClone(d);
    fn(next);
    this.draft.set(next);
  }
  protected undo() { const prev = this.history.pop(); if (prev) this.draft.set(prev); }

  protected addWidget(type: WidgetType) {
    const spec = this.catalog.find((c) => c.type === type)!;
    const t = this.draft()!;
    const pin = this.suggestPin(type, t.datastreams);
    const { x, y } = findSlot(t.widgets, spec.w, spec.h);
    const w: Widget = { id: crypto.randomUUID(), type, title: t.datastreams.find((d) => d.pin === pin)?.name ?? spec.label, x, y, w: spec.w, h: spec.h };
    if (type === 'chart') w.pins = pin !== undefined ? [pin] : [];
    else if (type === 'joystick') {
      const find = (re: RegExp) => t.datastreams.find((d) => d.writable && re.test(d.name))?.pin;
      w.pins = [find(/^(turn|sideways)/i) ?? -1, find(/^(forward|speed)/i) ?? -1];
      w.title = 'Drive';
    } else if (type === 'camera') {
      const find = (re: RegExp) => t.datastreams.find((d) => re.test(d.name))?.pin;
      w.pins = [find(/^take photo/i) ?? -1, find(/^live view/i) ?? -1];
      w.title = 'Camera';
    } else w.pin = pin;
    this.mutate((d) => d.widgets.push(w));
    this.selectedId.set(w.id);
  }

  private suggestPin(type: WidgetType, ds: Datastream[]): number | undefined {
    const want: Partial<Record<WidgetType, (d: Datastream) => boolean>> = {
      switch: (d) => d.dataType === 'bool' && !!d.writable, button: (d) => d.dataType === 'bool' && !!d.writable,
      slider: (d) => ['int', 'double'].includes(d.dataType) && !!d.writable, segmented: (d) => d.dataType === 'int' && !!d.writable,
      gauge: (d) => ['int', 'double'].includes(d.dataType), value: (d) => ['int', 'double'].includes(d.dataType),
      chart: (d) => ['int', 'double'].includes(d.dataType), led: (d) => d.dataType === 'bool',
      terminal: (d) => d.dataType === 'string', label: (d) => d.dataType === 'string',
      map: (d) => d.dataType === 'location', color: (d) => d.dataType === 'color',
    };
    return (ds.find(want[type] ?? (() => true)) ?? ds[0])?.pin;
  }

  protected updateWidget(patch: Partial<Widget>) {
    const id = this.selectedId();
    this.mutate((t) => { const w = t.widgets.find((x) => x.id === id); if (w) Object.assign(w, patch); });
  }
  protected setOption(key: string, value: unknown) {
    const w = this.selected();
    if (w) this.updateWidget({ options: { ...(w.options ?? {}), [key]: value === '' ? undefined : value } });
  }
  protected setLabels(v: string) {
    this.setOption('labels', v.split(',').map((s) => s.trim()).filter(Boolean));
  }
  /** Camera widget: [take photo, live view]. */
  protected setCamPin(i: 0 | 1, v: string) { this.setJoyPin(i, v); }
  /** Boards that can be a camera widget's source: your own, camera projects first. */
  protected readonly cameraBoards = computed(() => {
    const tm = this.store.templateMap();
    const hasCam = (tid: string) => !!tm.get(tid)?.io?.modules?.some((m) => m.type === 'camera');
    return this.store.devices().filter((d) => !d.sharedRole)
      .map((d) => ({ id: d.id, name: d.name, project: tm.get(d.templateId)?.name ?? '', cam: hasCam(d.templateId) }))
      .sort((a, b) => Number(b.cam) - Number(a.cam) || a.name.localeCompare(b.name));
  });
  protected camOtherProject(w: Widget) {
    const id = w.options?.['cameraDevice'];
    const d = typeof id === 'string' ? this.store.devices().find((x) => x.id === id) : undefined;
    return !!d && d.templateId !== this.id();
  }
  protected setJoyPin(i: 0 | 1, v: string) {
    const w = this.selected();
    if (!w) return;
    const pins = [...(w.pins ?? [-1, -1])];
    while (pins.length < 2) pins.push(-1);
    pins[i] = v === '' ? -1 : +v;
    this.updateWidget({ pins });
  }
  protected toggleChartPin(pin: number, on: boolean) {
    const w = this.selected();
    if (!w) return;
    const pins = new Set(w.pins ?? []);
    if (on) pins.add(pin); else pins.delete(pin);
    this.updateWidget({ pins: [...pins].sort((a, b) => a - b) });
  }
  protected removeWidget(id: string) {
    this.mutate((t) => (t.widgets = t.widgets.filter((w) => w.id !== id)));
    if (this.selectedId() === id) this.selectedId.set(null);
  }
  protected setWidgets(ws: Widget[]) { this.mutate((t) => (t.widgets = ws)); }

  /* ---------- datastreams ---------- */
  protected addDatastream() {
    if (this.store.limited() && this.draft()!.datastreams.length >= this.freeDs) {
      this.toast.error('Needs Pro', `The Free plan has up to ${this.freeDs} datastreams per project. Upgrade to Pro for unlimited datastreams.`);
      return;
    }
    this.mutate((t) => {
      const used = new Set(t.datastreams.map((d) => d.pin));
      let pin = 0; while (used.has(pin)) pin++;
      t.datastreams.push({ pin, name: 'Datastream ' + pin, dataType: 'double', min: 0, max: 100, decimals: 1, color: this.colors[pin % this.colors.length] });
    });
  }
  protected updateDs(i: number, patch: Partial<Datastream>) { this.mutate((t) => Object.assign(t.datastreams[i], patch)); }
  protected removeDs(i: number) { this.mutate((t) => t.datastreams.splice(i, 1)); }
  protected pinTaken(i: number, pin: number) { return this.draft()!.datastreams.some((d, j) => j !== i && d.pin === pin); }

  /* ---------- info ---------- */
  protected updateInfo(patch: Partial<Template>) { this.mutate((t) => Object.assign(t, patch)); }

  /* ---------- persistence ---------- */
  protected async save() {
    const d = this.draft();
    if (!d || !this.dirty()) return;
    this.saving.set(true);
    const saved = await this.store.saveTemplate(d);
    this.saving.set(false);
    if (saved) this.draft.set(structuredClone(saved));
  }
  protected discard() { const s = this.source(); if (s) { this.draft.set(structuredClone(s)); this.history.length = 0; } }
  protected async remove() {
    if (!confirm('Delete this project? This cannot be undone.')) return;
    if (await this.store.deleteTemplate(this.id())) this.router.navigateByUrl('/devices');
  }

  protected onKey(e: KeyboardEvent) {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); this.save(); }
    if (mod && e.key.toLowerCase() === 'z' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); this.undo(); }
  }
  protected beforeUnload(e: BeforeUnloadEvent) { if (this.dirty()) e.preventDefault(); }

  protected num(v: string): number | undefined { return v === '' ? undefined : Number(v); }
  protected dsName(pin: number | undefined) { return this.draft()?.datastreams.find((d) => d.pin === pin)?.name; }
}
