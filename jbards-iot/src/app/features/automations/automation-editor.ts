import { ChangeDetectionStrategy, Component, OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Automation, AutomationAction, CompareOp, Datastream } from '../../core/models';
import { IotStore } from '../../core/services/iot-store';
import { Icon } from '../../shared/icon';

@Component({
  selector: 'jb-automation-editor',
  imports: [FormsModule, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'closed.emit()' },
  template: `
    <div class="modal-backdrop" (click)="closed.emit()">
      <form class="modal wide" role="dialog" aria-modal="true" aria-labelledby="ae-title" (click)="$event.stopPropagation()" (ngSubmit)="save()">
        <header><div><div class="eyebrow">Rule builder</div><h2 id="ae-title">{{ isNew ? 'New automation' : 'Edit automation' }}</h2></div>
          <button type="button" class="btn ghost icon" (click)="closed.emit()" aria-label="Close"><jb-icon name="x" /></button></header>

        @let a = model();
        <div class="stack" style="gap:var(--sp-5)">
          <div class="grid" style="grid-template-columns: 1fr 160px">
            <div class="field"><label for="an">Name</label><input id="an" class="input" name="name" [(ngModel)]="a.name" required /></div>
            <div class="field"><label for="cd">Cooldown (s)</label><input id="cd" class="input mono" type="number" min="0" name="cd" [(ngModel)]="a.cooldownSec" /></div>
          </div>

          <!-- WHEN -->
          <section class="block when">
            <div class="bh"><span class="tag">WHEN</span>
              <div class="seg">
                @for (tt of triggerTypes; track tt.id) {
                  <button type="button" class="btn sm" [class.ghost]="a.trigger.type !== tt.id" (click)="setTriggerType(tt.id)"><jb-icon [name]="tt.icon" [size]="14" />{{ tt.label }}</button>
                }
              </div>
            </div>
            @switch (a.trigger.type) {
              @case ('datastream') {
                <div class="grid g4">
                  <div class="field"><label for="td">Device</label><select id="td" class="input" name="tdev" [(ngModel)]="a.trigger.deviceId">
                    @for (d of store.devices(); track d.id) { <option [value]="d.id">{{ d.name }}</option> }</select></div>
                  <div class="field"><label for="tp">Datastream</label><select id="tp" class="input" name="tpin" [(ngModel)]="a.trigger.pin">
                    @for (s of numericStreams(a.trigger.deviceId); track s.pin) { <option [ngValue]="s.pin">V{{ s.pin }} · {{ s.name }}</option> }</select></div>
                  <div class="field"><label for="to">Condition</label><select id="to" class="input mono" name="top" [(ngModel)]="a.trigger.op">
                    @for (o of ops; track o) { <option [value]="o">{{ o }}</option> }</select></div>
                  <div class="field"><label for="tv">Value</label><input id="tv" class="input mono" type="number" step="any" name="tval" [(ngModel)]="a.trigger.value" /></div>
                </div>
                <p class="hint">Fires once when the condition becomes true (edge-triggered), then waits for the cooldown.</p>
              }
              @case ('schedule') {
                <div class="row wrap">
                  <div class="field"><label for="st">Time</label><input id="st" class="input mono" type="time" name="time" [(ngModel)]="a.trigger.time" style="width:140px" /></div>
                  <div class="field"><span class="label">Days</span>
                    <div class="days">@for (d of days; track $index) {
                      <button type="button" [class.on]="a.trigger.days.includes($index)" (click)="toggleDay($index)" [attr.aria-pressed]="a.trigger.days.includes($index)">{{ d }}</button> }</div></div>
                </div>
                <p class="hint">Timezone: {{ tz }}</p>
              }
              @case ('device_status') {
                <div class="grid g2">
                  <div class="field"><label for="sd">Device</label><select id="sd" class="input" name="sdev" [(ngModel)]="a.trigger.deviceId">
                    @for (d of store.devices(); track d.id) { <option [value]="d.id">{{ d.name }}</option> }</select></div>
                  <div class="field"><label for="ss">Becomes</label><select id="ss" class="input" name="sst" [(ngModel)]="a.trigger.status">
                    <option value="offline">offline</option><option value="online">online</option></select></div>
                </div>
              }
            }
          </section>

          <!-- THEN -->
          <section class="block then">
            <div class="bh"><span class="tag">THEN</span><span class="spacer"></span>
              <button type="button" class="btn sm" (click)="addAction('set_pin')"><jb-icon name="sliders" [size]="14" /> Control device</button>
              <button type="button" class="btn sm" (click)="addAction('notify')"><jb-icon name="bell" [size]="14" /> Notify</button>
              <button type="button" class="btn sm" (click)="addAction('webhook')"><jb-icon name="webhook" [size]="14" /> Webhook</button>
            </div>
            @for (act of a.actions; track $index; let i = $index) {
              <div class="action">
                <span class="n mono">{{ i + 1 }}</span>
                @switch (act.type) {
                  @case ('set_pin') {
                    <select class="input" [name]="'ad' + i" [(ngModel)]="act.deviceId" aria-label="Target device">
                      @for (d of store.devices(); track d.id) { <option [value]="d.id">{{ d.name }}</option> }</select>
                    <select class="input" [name]="'ap' + i" [(ngModel)]="act.pin" aria-label="Target datastream">
                      @for (s of writableStreams(act.deviceId); track s.pin) { <option [ngValue]="s.pin">V{{ s.pin }} · {{ s.name }}</option> }</select>
                    <input class="input mono" [name]="'av' + i" [(ngModel)]="act.value" placeholder="value" aria-label="Value" style="max-width:120px" />
                  }
                  @case ('notify') {
                    <select class="input" [name]="'al' + i" [(ngModel)]="act.level" style="max-width:130px" aria-label="Level">
                      <option value="info">info</option><option value="warning">warning</option><option value="critical">critical</option></select>
                    <input class="input" [name]="'am' + i" [(ngModel)]="act.message" placeholder="Message shown in events & toasts" aria-label="Message" />
                  }
                  @case ('webhook') {
                    <input class="input mono" type="url" [name]="'au' + i" [(ngModel)]="act.url" placeholder="https://hooks.example.com/…" aria-label="Webhook URL" />
                  }
                }
                <button type="button" class="btn ghost sm icon" (click)="a.actions.splice(i, 1)" aria-label="Remove action"><jb-icon name="x" [size]="14" /></button>
              </div>
            } @empty { <p class="hint">Add at least one action.</p> }
          </section>
        </div>

        <footer>
          <button type="button" class="btn ghost" (click)="closed.emit()">Cancel</button>
          <button class="btn primary" [disabled]="!a.name || !a.actions.length"><jb-icon name="check" /> Save automation</button>
        </footer>
      </form>
    </div>`,
  styles: `
    .block { border: 1px solid var(--border); border-radius: var(--r-lg); padding: var(--sp-4); display: flex; flex-direction: column; gap: var(--sp-3); background: var(--bg-elev); }
    .block.when { box-shadow: inset 3px 0 0 var(--c-primary); }
    .block.then { box-shadow: inset 3px 0 0 var(--c-secondary); }
    .bh { display: flex; align-items: center; gap: var(--sp-2); flex-wrap: wrap; }
    .tag { font: 700 11px var(--font-mono); letter-spacing: .16em; color: var(--text-faint); margin-right: var(--sp-2); }
    .seg { display: flex; gap: 4px; flex-wrap: wrap; }
    .g4 { grid-template-columns: 1.3fr 1.3fr .7fr .8fr; } .g2 { grid-template-columns: 1fr 1fr; }
    @media (max-width: 700px) { .g4, .g2 { grid-template-columns: 1fr; } }
    .hint { font-size: var(--fs-xs); color: var(--text-faint); }
    .days { display: flex; gap: 4px; }
    .days button { width: 44px; height: 36px; border-radius: 8px; border: 1px solid var(--border-strong); background: var(--surface); color: var(--text-muted); cursor: pointer; font: 600 12px var(--font-body); }
    .days button.on { background: rgba(34, 211, 238, .16); border-color: var(--c-primary); color: var(--text); }
    .action { display: flex; gap: var(--sp-2); align-items: center; }
    .n { width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; font-size: 11px; background: rgba(139, 92, 246, .16); color: var(--c-secondary); flex: none; }
  `,
})
export class AutomationEditor implements OnInit {
  readonly automation = input.required<Automation>();
  readonly closed = output<void>();
  protected readonly store = inject(IotStore);

  protected readonly model = signal<Automation>(null!);
  protected isNew = true;
  protected readonly ops: CompareOp[] = ['>', '>=', '<', '<=', '==', '!='];
  protected readonly days = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  protected readonly tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  protected readonly triggerTypes = [
    { id: 'datastream' as const, label: 'Sensor value', icon: 'activity' },
    { id: 'schedule' as const, label: 'Schedule', icon: 'clock' },
    { id: 'device_status' as const, label: 'Device status', icon: 'wifi' },
  ];

  ngOnInit() {
    const a = structuredClone(this.automation());
    this.isNew = !this.store.automations().some((x) => x.id === a.id);
    this.model.set(a);
  }

  private streams(deviceId: string): Datastream[] {
    const d = this.store.deviceMap().get(deviceId);
    return (d && this.store.templateMap().get(d.templateId)?.datastreams) || [];
  }
  protected numericStreams(id: string) { return this.streams(id).filter((s) => ['int', 'double', 'bool'].includes(s.dataType)); }
  protected writableStreams(id: string) { return this.streams(id).filter((s) => s.writable); }

  protected setTriggerType(type: 'datastream' | 'schedule' | 'device_status') {
    const dev = this.store.devices()[0]?.id ?? '';
    const a = this.model();
    a.trigger =
      type === 'datastream' ? { type, deviceId: dev, pin: this.numericStreams(dev)[0]?.pin ?? 0, op: '>', value: 0 } :
      type === 'schedule' ? { type, time: '08:00', days: [1, 2, 3, 4, 5], tz: this.tz } :
      { type, deviceId: dev, status: 'offline' };
    this.model.set({ ...a });
  }
  protected toggleDay(i: number) {
    const t = this.model().trigger;
    if (t.type !== 'schedule') return;
    t.days = t.days.includes(i) ? t.days.filter((d) => d !== i) : [...t.days, i].sort();
    this.model.set({ ...this.model() });
  }
  protected addAction(type: AutomationAction['type']) {
    const dev = this.store.devices()[0]?.id ?? '';
    const act: AutomationAction =
      type === 'set_pin' ? { type, deviceId: dev, pin: this.writableStreams(dev)[0]?.pin ?? 0, value: '1' } :
      type === 'notify' ? { type, level: 'info', message: '' } : { type, url: '' };
    this.model.update((a) => ({ ...a, actions: [...a.actions, act] }));
  }
  async save() {
    const a = this.model();
    if (a.trigger.type === 'schedule') a.trigger.tz ??= this.tz;
    if (await this.store.saveAutomation(a)) this.closed.emit();
  }
}
