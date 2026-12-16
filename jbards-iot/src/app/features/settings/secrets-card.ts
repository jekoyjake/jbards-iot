import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { SecretInfo, SmsLogEntry } from '../../core/models';
import { IotStore } from '../../core/services/iot-store';
import { ToastService } from '../../core/services/toast';
import { Icon } from '../../shared/icon';

/** Settings → Secrets (write-only API keys for Web API modules) and the SMS log. */
@Component({
  selector: 'jb-secrets-card',
  imports: [Icon, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="card hud stack" id="secrets">
      <div class="card-title"><h3><jb-icon name="shield" [size]="16" /> Secrets</h3></div>
      <p class="text-sm muted">API keys and passwords for Web API modules. Use them as <code>{{ ex }}</code> in a URL, header or body.
        Once saved, a value can be replaced or deleted, never shown again.</p>
      @for (s of secrets(); track s.name) {
        <div class="row"><span class="mono name">{{ s.name }}</span><span class="dots mono">••••••••</span>
          <small class="faint grow">changed {{ s.updatedAt | date: 'mediumDate' }}</small>
          <button type="button" class="btn ghost sm" (click)="edit(s.name)">Replace</button>
          <button type="button" class="btn ghost sm icon" (click)="remove(s.name)" [attr.aria-label]="'Delete ' + s.name"><jb-icon name="trash" [size]="14" /></button></div>
      } @empty { <p class="text-sm faint">No secrets yet.</p> }
      <form class="add" (submit)="$event.preventDefault(); save()">
        <input class="input mono" [value]="name()" (input)="name.set($any($event.target).value.toUpperCase().replace(' ', '_'))" placeholder="WEATHER_KEY" maxlength="40" aria-label="Secret name" />
        <input class="input mono grow" type="password" autocomplete="new-password" [value]="value()" (input)="value.set($any($event.target).value)" placeholder="Value" aria-label="Secret value" />
        <button class="btn primary sm" [disabled]="!name() || !value() || busy()">Save</button>
      </form>

      <div class="sms">
        <div class="row"><b class="grow">SMS sent by your boards</b>
          <button type="button" class="btn ghost sm" (click)="loadSms()"><jb-icon name="refresh" [size]="13" /> Refresh</button></div>
        @for (s of sms(); track s.id) {
          <div class="row sm"><span class="st mono" [class]="'st mono ' + s.status">{{ s.status }}</span>
            <span class="mono">{{ mask(s.phone) }}</span><small class="faint">{{ s.kind }}</small>
            <small class="faint grow">{{ s.createdAt | date: 'short' }}{{ s.error ? ' · ' + s.error : '' }}</small></div>
        } @empty { <p class="text-sm faint">None yet. Webhooks and Automations queue texts; a board with a GSM module sends them.</p> }
      </div>
    </div>`,
  styles: `
    .row { display: flex; align-items: center; gap: 8px; padding: 4px 0; flex-wrap: wrap; }
    .row.sm { font-size: 12.5px; padding: 2px 0; }
    .name { font-weight: 600; }
    .dots { color: var(--text-faint); }
    .grow { flex: 1; min-width: 0; }
    .add { display: flex; gap: 6px; flex-wrap: wrap; }
    .add .input { height: 34px; width: 180px; }
    .add .grow { width: auto; min-width: 160px; }
    code { font-size: 12px; }
    .sms { border-top: 1px dashed var(--border); padding-top: 10px; margin-top: 4px; }
    .st { font-size: 11px; padding: 1px 7px; border-radius: var(--radius-sm); background: var(--surface-strong); }
    .st.sent { color: var(--c-success); }
    .st.failed, .st.expired { color: var(--c-warning); }
    .st.queued, .st.sending { color: var(--c-secondary); }
  `,
})
export class SecretsCard implements OnInit {
  private readonly store = inject(IotStore);
  private readonly toast = inject(ToastService);
  protected readonly ex = '{{secret:NAME}}';
  protected readonly secrets = signal<SecretInfo[]>([]);
  protected readonly sms = signal<SmsLogEntry[]>([]);
  protected readonly name = signal('');
  protected readonly value = signal('');
  protected readonly busy = signal(false);

  ngOnInit() { this.load(); this.loadSms(); }
  private async load() { this.secrets.set(await this.store.listSecrets().catch(() => [])); }
  protected async loadSms() { this.sms.set(await this.store.smsLog(30).catch(() => [])); }
  protected edit(name: string) { this.name.set(name); this.value.set(''); document.querySelector<HTMLInputElement>('#secrets input[type=password]')?.focus(); }
  protected async save() {
    const name = this.name().trim();
    if (!/^[A-Z][A-Z0-9_]{0,39}$/.test(name)) { this.toast.error('Secret name', 'Start with a letter; use capital letters, numbers and _ (like WEATHER_KEY).'); return; }
    this.busy.set(true);
    try {
      await this.store.saveSecret(name, this.value());
      this.name.set(''); this.value.set('');
      this.toast.success('Saved', `${name} is saved. Use it as {{secret:${name}}}.`);
      await this.load();
    } catch (e) { this.toast.error('Could not save', (e as Error).message); }
    finally { this.busy.set(false); }
  }
  protected async remove(name: string) {
    if (!confirm(`Delete the secret ${name}? Modules that use it stop working until you add it again.`)) return;
    try { await this.store.deleteSecret(name); await this.load(); } catch (e) { this.toast.error('Could not delete', (e as Error).message); }
  }
  protected mask(p: string) { return p.length > 7 ? p.slice(0, 6) + '•••' + p.slice(-4) : p; }
}
