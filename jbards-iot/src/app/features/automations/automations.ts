import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Automation, AutomationAction, AutomationTrigger } from '../../core/models';
import { IotStore } from '../../core/services/iot-store';
import { Icon } from '../../shared/icon';
import { TimeAgoPipe } from '../../shared/time-ago';
import { AutomationEditor } from './automation-editor';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

@Component({
  selector: 'jb-automations',
  imports: [Icon, TimeAgoPipe, AutomationEditor],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <div class="page-header">
        <div><div class="eyebrow">Rule engine</div><h1>Automations</h1>
          <p>Rules run inside the database ({{ store.mode === 'demo' ? 'simulated in your browser in demo mode' : 'Postgres triggers + pg_cron' }}), even when nobody has the app open.</p></div>
        <button class="btn primary" (click)="editing.set(store.newAutomation())" [disabled]="!store.ownDevices().length"><jb-icon name="plus" /> New automation</button>
      </div>

      <div class="card tip">
        <jb-icon name="info" [size]="18" />
        <div>
          <b>Use Automations only for things the board can't do alone:</b> phone notifications, webhooks, or controlling a different board.
          <p class="text-sm muted">For a button, sensor or timer switching an output on the same board, use the <b>Logic</b> tab in your project instead. It's instant and works without internet.</p>
        </div>
      </div>

      <div class="list">
        @for (a of store.automations(); track a.id) {
          <article class="card rule" [class.off]="!a.enabled">
            <div class="head">
              <button class="switch" role="switch" [attr.aria-checked]="a.enabled" (click)="store.toggleAutomation(a)" [attr.aria-label]="'Enable ' + a.name"></button>
              <div class="grow"><h3>{{ a.name }}</h3>
                <span class="text-xs faint mono">cooldown {{ a.cooldownSec }}s · last fired {{ a.lastTriggeredAt | timeAgo }}</span></div>
              <button class="btn ghost sm icon" (click)="editing.set(clone(a))" aria-label="Edit"><jb-icon name="edit" [size]="15" /></button>
              <button class="btn ghost sm icon" (click)="remove(a)" aria-label="Delete"><jb-icon name="trash" [size]="15" /></button>
            </div>
            <div class="flow">
              <div class="node when"><span class="tag">WHEN</span><jb-icon [name]="triggerIcon(a.trigger)" [size]="16" /> {{ describeTrigger(a.trigger) }}</div>
              <div class="wire" aria-hidden="true"><i></i></div>
              <div class="thens">
                @for (act of a.actions; track $index) {
                  <div class="node then"><span class="tag">THEN</span><jb-icon [name]="actionIcon(act)" [size]="16" /> {{ describeAction(act) }}</div>
                }
              </div>
            </div>
          </article>
        } @empty {
          <div class="card empty"><jb-icon name="workflow" [size]="40" /><h3>No automations yet</h3>
            <p>Create rules like “when soil moisture &lt; 30% turn on the pump and notify me”.</p>
            <button class="btn primary" (click)="editing.set(store.newAutomation())" [disabled]="!store.ownDevices().length">Create automation</button></div>
        }
      </div>
    </div>
    @if (editing(); as a) { <jb-automation-editor [automation]="a" (closed)="editing.set(null)" /> }`,
  styles: `
    .tip { display: flex; gap: var(--sp-3); align-items: flex-start; margin-bottom: var(--sp-4); border-color: color-mix(in srgb, var(--c-primary) 35%, var(--border)); }
    .tip > jb-icon { color: var(--c-primary); flex: none; margin-top: 2px; }
    .tip p { margin: 4px 0 0; }
    .list { display: grid; gap: var(--sp-4); }
    .rule { display: flex; flex-direction: column; gap: var(--sp-4); transition: opacity var(--dur-med); }
    .rule.off { opacity: .55; }
    .head { display: flex; align-items: center; gap: var(--sp-4); }
    .grow { flex: 1; min-width: 0; }
    .flow { display: flex; align-items: center; gap: 0; flex-wrap: wrap; }
    .node { display: inline-flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: var(--r-md); font-size: var(--fs-sm);
      background: var(--bg-elev); border: 1px solid var(--border-strong); }
    .node.when { box-shadow: inset 3px 0 0 var(--c-primary); }
    .node.then { box-shadow: inset 3px 0 0 var(--text-muted); }
    .tag { font: 700 10px var(--font-mono); letter-spacing: .14em; color: var(--text-faint); }
    .thens { display: flex; flex-direction: column; gap: 8px; }
    .wire { width: 48px; height: 2px; position: relative; background: var(--border-strong); }
    .wire i { position: absolute; top: -3px; width: 8px; height: 8px; border-radius: 50%; background: #fff; box-shadow: 0 0 10px var(--c-primary); animation: flow 1.6s linear infinite; }
    .rule.off .wire i { animation: none; opacity: 0; }
    @keyframes flow { from { left: 0; } to { left: 40px; } }
  `,
})
export class Automations {
  protected readonly store = inject(IotStore);
  protected readonly editing = signal<Automation | null>(null);

  protected clone(a: Automation) { return structuredClone(a); }
  protected remove(a: Automation) { if (confirm(`Delete automation "${a.name}"?`)) this.store.deleteAutomation(a.id); }

  private dev(id: string) { return this.store.deviceMap().get(id); }
  private dsName(deviceId: string, pin: number) {
    const d = this.dev(deviceId), t = d && this.store.templateMap().get(d.templateId);
    return t?.datastreams.find((s) => s.pin === pin)?.name ?? `V${pin}`;
  }

  protected triggerIcon(t: AutomationTrigger) { return t.type === 'schedule' ? 'clock' : t.type === 'device_status' ? 'wifi' : 'activity'; }
  protected actionIcon(a: AutomationAction) { return a.type === 'set_pin' ? 'sliders' : a.type === 'notify' ? 'bell' : a.type === 'sms' ? 'text' : 'webhook'; }

  protected describeTrigger(t: AutomationTrigger): string {
    if (t.type === 'datastream') return `${this.dev(t.deviceId)?.name ?? 'Unknown'} · ${this.dsName(t.deviceId, t.pin)} ${t.op} ${t.value}`;
    if (t.type === 'schedule') return `Every ${t.days.length === 7 ? 'day' : t.days.map((d) => DAYS[d]).join(', ')} at ${t.time}`;
    return `${this.dev(t.deviceId)?.name ?? 'Unknown'} goes ${t.status}`;
  }
  protected describeAction(a: AutomationAction): string {
    if (a.type === 'set_pin') return `Set ${this.dev(a.deviceId)?.name ?? '?'} · ${this.dsName(a.deviceId, a.pin)} = ${a.value}`;
    if (a.type === 'notify') return `Notify (${a.level}): ${a.message || '—'}`;
    if (a.type === 'sms') return `SMS to ${a.to || '?'} via ${this.dev(a.deviceId)?.name ?? '?'}: ${a.message || '—'}`;
    return `POST ${a.url}`;
  }
}
