import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Device } from '../../core/models';
import { IotStore } from '../../core/services/iot-store';
import { ToastService } from '../../core/services/toast';
import { Icon } from '../../shared/icon';
import { TimeAgoPipe } from '../../shared/time-ago';
import { DashboardGrid } from '../widgets/dashboard-grid';
import { ConnectPanel } from './connect-panel';
import { ShareDialog } from './share-dialog';
import { Simulator } from './simulator';

type Tab = 'dashboard' | 'datastreams' | 'connect' | 'simulator' | 'events' | 'settings';

@Component({
  selector: 'jb-device-detail',
  imports: [FormsModule, RouterLink, Icon, TimeAgoPipe, DashboardGrid, ConnectPanel, ShareDialog, Simulator],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (device(); as d) {
      <div class="page">
        <a routerLink="/devices" class="back text-sm"><jb-icon name="arrowLeft" [size]="14" /> Devices</a>
        <div class="page-header">
          <div class="row" style="gap:var(--sp-4)">
            <span class="hero-ico" [style.--c]="template()?.color"><jb-icon [name]="template()?.icon ?? 'chip'" [size]="26" /></span>
            <div>
              <div class="row"><h1>{{ d.name }}</h1>
                <span class="badge" [class]="d.status"><i class="dot" [class.pulse]="d.status === 'online'"></i>{{ d.status }}</span>
                @if (d.sharedRole) { <span class="badge info" title="Shared with you by {{ d.sharedBy }}"><jb-icon name="users" [size]="12" /> {{ d.sharedRole }}</span> }</div>
              <p class="row wrap text-sm" style="gap:var(--sp-4)">
                @if (d.sharedRole) {
                  <span><jb-icon name="users" [size]="13" /> Shared by {{ d.sharedBy || 'the owner' }}</span>
                  <span><jb-icon name="layers" [size]="13" /> {{ template()?.name }}</span>
                } @else {
                  <span><jb-icon name="layers" [size]="13" /> <a [routerLink]="['/templates', d.templateId]">{{ template()?.name }}</a></span>
                }
                <span><jb-icon name="cpu" [size]="13" /> {{ template()?.hardware }}</span>
                <span><jb-icon name="clock" [size]="13" /> {{ d.lastSeenAt | timeAgo }}</span>
                @if (!d.sharedRole) { <span class="mono"><jb-icon name="globe" [size]="13" /> {{ d.ip ?? '—' }}</span> }
              </p>
            </div>
          </div>
          <div class="row">
            <a class="btn" routerLink="/device/dashboard" [queryParams]="{ id: d.id }" title="This device's widgets only, without the menu"><jb-icon name="maximize" /> Widgets only</a>
            @if (d.sharedRole) {
              <button class="btn" (click)="leave(d)"><jb-icon name="logout" /> Leave</button>
            } @else {
              <button class="btn" (click)="sharing.set(true)"><jb-icon name="users" /> Share</button>
              <a class="btn" [routerLink]="['/templates', d.templateId]"><jb-icon name="edit" /> Edit dashboard</a>
            }
          </div>
        </div>

        <div class="tabs" role="tablist">
          @for (t of visibleTabs(); track t.id) {
            <button class="tab" role="tab" [class.active]="tab() === t.id" [attr.aria-selected]="tab() === t.id" (click)="tab.set(t.id)">{{ t.label }}</button>
          }
        </div>

        @switch (tab()) {
          @case ('dashboard') {
            @if (d.status === 'offline') {
              <div class="banner"><jb-icon name="wifiOff" /> Device is offline. Controls will be delivered when it reconnects.</div>
            }
            @if (d.sharedRole === 'viewer') {
              <div class="banner"><jb-icon name="eye" /> View only: {{ d.sharedBy || 'the owner' }} shared this device with you as a viewer.</div>
            }
            <jb-dashboard-grid [template]="template()!" [device]="d" />
          }
          @case ('datastreams') {
            <div class="card"><div class="table-wrap"><table class="table">
              <thead><tr><th>Pin</th><th>Name</th><th>Type</th><th>Range</th><th>Live value</th><th>Access</th></tr></thead>
              <tbody>
                @for (s of template()!.datastreams; track s.pin) {
                  <tr>
                    <td><span class="pin" [style.--c]="s.color || '#ff5b1f'">V{{ s.pin }}</span></td>
                    <td><strong>{{ s.name }}</strong></td>
                    <td class="mono text-sm muted">{{ s.dataType }}</td>
                    <td class="mono text-sm muted">{{ s.min ?? '—' }} … {{ s.max ?? '—' }} {{ s.unit }}</td>
                    <td class="mono"><b>{{ store.value(d.id, s.pin) ?? '—' }}</b> <span class="faint">{{ s.unit }}</span></td>
                    <td><span class="badge" [class.info]="s.writable">{{ s.writable ? 'read/write' : 'read' }}</span></td>
                  </tr>
                }
              </tbody>
            </table></div></div>
          }
          @case ('connect') {
            <div class="stack" style="gap:var(--sp-4)">
              @if (template(); as t) { <jb-connect-panel [template]="t" [allowRotate]="false" /> }
              <details class="card adv">
                <summary><jb-icon name="settings" [size]="14" /> Advanced: this board's own token</summary>
                <div class="stack" style="margin-top:var(--sp-4)">
                  <p class="text-sm muted">Boards get this automatically when they connect with the App ID and App Key. You only need it for custom code that calls <code>device_sync</code> directly.</p>
                  <div class="field"><span class="label">Device token</span>
                    <div class="input-group">
                      <input class="input mono" [type]="showToken() ? 'text' : 'password'" [value]="d.authToken" readonly aria-label="Device token" />
                      <button class="btn icon" (click)="showToken.set(!showToken())" [attr.aria-label]="showToken() ? 'Hide token' : 'Show token'"><jb-icon name="eye" /></button>
                      <button class="btn icon" (click)="copy(d.authToken)" aria-label="Copy token"><jb-icon name="copy" /></button>
                    </div></div>
                  <div class="row wrap" style="gap:var(--sp-6)">
                    <div class="field"><span class="label">Device ID</span><code class="mono text-sm muted">{{ d.id }}</code></div>
                    <div class="field"><span class="label">Hardware ID</span><code class="mono text-sm muted">{{ d.hardwareId ?? 'added manually' }}</code></div>
                  </div>
                </div>
              </details>
            </div>
          }
          @case ('simulator') {
            @if (template(); as t) { <jb-simulator [device]="d" [template]="t" /> }
          }
          @case ('events') {
            <div class="card">
              <ol class="ev">
                @for (e of events(); track e.id) {
                  <li><span class="badge" [class]="e.level">{{ e.level }}</span><span class="grow">{{ e.message }}</span><span class="mono text-xs faint">{{ e.createdAt | timeAgo }}</span></li>
                } @empty { <li class="empty">No events for this device.</li> }
              </ol>
            </div>
          }
          @case ('settings') {
            <div class="grid grid-2">
              <form class="card stack" (ngSubmit)="save(d)">
                <h3>General</h3>
                <div class="field"><label for="n">Name</label><input id="n" class="input" name="name" [(ngModel)]="edit.name" required /></div>
                <div class="field"><label for="t">Tags</label><input id="t" class="input" name="tags" [(ngModel)]="edit.tags" /></div>
                <div class="grid grid-2">
                  <div class="field"><label for="la">Latitude</label><input id="la" class="input mono" type="number" step="any" name="lat" [(ngModel)]="edit.lat" /></div>
                  <div class="field"><label for="lo">Longitude</label><input id="lo" class="input mono" type="number" step="any" name="lng" [(ngModel)]="edit.lng" /></div>
                </div>
                <div><button class="btn primary">Save changes</button></div>
              </form>
              @if (contactNames().length || hasGsm()) {
                <form class="card stack" (ngSubmit)="saveContacts(d)">
                  <h3>Contacts</h3>
                  <p class="text-sm muted">The phone numbers this board texts and calls. The project's Logic sends to the names; each device has its own numbers. The board gets changes within seconds, no restart.</p>
                  @for (n of contactNames(); track n) {
                    <div class="field">
                      <label [for]="'ct-' + n">{{ n }}</label>
                      <input [id]="'ct-' + n" class="input mono" type="tel" [name]="'ct-' + n" [(ngModel)]="numbers[n]" placeholder="+639171234567" maxlength="20" autocomplete="off" />
                      @if (numbers[n] && !phoneOk(numbers[n])) { <span class="text-xs bad">Use the full number with the country code, like +639171234567</span> }
                    </div>
                  } @empty {
                    <p class="text-sm muted">No contact names yet: add them in the project's Logic tab (Send SMS → + New contact).</p>
                  }
                  @if (contactNames().length) {
                    @if (d.contacts === undefined) { <p class="text-xs bad">The database needs the contacts update (migration 0006) before numbers can be saved.</p> }
                    <div><button class="btn primary" [disabled]="d.contacts === undefined">Save contacts</button></div>
                  }
                </form>
              }
              <div class="card stack danger-zone">
                <h3>Danger zone</h3>
                <div class="row"><div class="grow"><strong>Reset board token</strong><p class="text-sm muted">Use this if you think the token leaked. Boards that use the project App Key pick up the new token by themselves.</p></div>
                  <button class="btn" (click)="rotate(d)"><jb-icon name="refresh" /> Reset token</button></div>
                <div class="row"><div class="grow"><strong>Delete device</strong><p class="text-sm muted">Removes history, state and related automations.</p></div>
                  <button class="btn danger" (click)="remove(d)"><jb-icon name="trash" /> Delete</button></div>
              </div>
            </div>
          }
        }
      </div>
      @if (sharing()) { <jb-share-dialog [device]="d" (closed)="sharing.set(false)" /> }
    } @else {
      <div class="page"><div class="card empty"><jb-icon name="chip" [size]="36" /><h3>Device not found</h3><a class="btn" routerLink="/devices">Back to devices</a></div></div>
    }`,
  styleUrl: './device-detail.scss',
})
export class DeviceDetail {
  readonly id = input.required<string>();
  readonly setup = input<string>();
  protected readonly store = inject(IotStore);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  protected readonly tabs: { id: Tab; label: string }[] = [
    { id: 'dashboard', label: 'Dashboard' }, { id: 'datastreams', label: 'Datastreams' },
    { id: 'connect', label: 'Connect hardware' }, { id: 'simulator', label: 'Simulator' }, { id: 'events', label: 'Events' }, { id: 'settings', label: 'Settings' },
  ];
  protected readonly tab = signal<Tab>('dashboard');
  protected readonly sharing = signal(false);
  /** People a device is shared with only get the dashboard, datastreams and events. */
  protected readonly visibleTabs = computed(() => this.device()?.sharedRole ? this.tabs.filter((t) => t.id === 'dashboard' || t.id === 'datastreams' || t.id === 'events') : this.tabs);
  protected readonly showToken = signal(false);
  protected edit = { name: '', tags: '', lat: null as number | null, lng: null as number | null };
  protected numbers: Record<string, string> = {};
  protected readonly contactNames = computed(() => this.template()?.io?.contacts ?? []);
  protected readonly hasGsm = computed(() => (this.template()?.io?.modules ?? []).some((m) => m.type === 'gsm'));

  protected readonly device = computed(() => this.store.deviceMap().get(this.id()) ?? null);
  protected readonly template = computed(() => { const d = this.device(); return d ? this.store.templateMap().get(d.templateId) : undefined; });
  protected readonly events = computed(() => this.store.events().filter((e) => e.deviceId === this.id()).slice(0, 100));

  constructor() {
    effect(() => { if (this.setup()) this.tab.set('connect'); });
    effect(() => {
      const d = this.device();
      if (d) {
        this.edit = { name: d.name, tags: d.tags.join(', '), lat: d.lat ?? null, lng: d.lng ?? null };
        this.numbers = { ...(d.contacts ?? {}) };
      }
    });
  }

  protected copy(text: string) {
    navigator.clipboard.writeText(text).then(() => this.toast.success('Copied to clipboard'));
  }
  protected save(d: Device) {
    this.store.updateDevice({ ...d, name: this.edit.name.trim(), tags: this.edit.tags.split(',').map((s) => s.trim()).filter(Boolean), lat: this.edit.lat, lng: this.edit.lng });
  }
  protected phoneOk(n: string) { return /^\+?\d{7,15}$/.test(n.replace(/[\s-]/g, '')); }
  protected saveContacts(d: Device) {
    const out: Record<string, string> = {};
    for (const n of this.contactNames()) {
      const num = (this.numbers[n] ?? '').replace(/[\s-]/g, '');
      if (!num) continue;
      if (!this.phoneOk(num)) { this.toast.error(`${n}: use the full number, like +639171234567`); return; }
      out[n] = num;
    }
    this.store.updateDevice({ ...d, contacts: out });
  }
  protected async leave(d: Device) {
    if (!confirm(`Remove "${d.name}" from your account? ${d.sharedBy || 'The owner'} can share it with you again.`)) return;
    try { await this.store.leaveDevice(d.id); this.router.navigateByUrl('/devices'); }
    catch (e) { this.toast.error('Could not leave', (e as Error).message); }
  }
  protected rotate(d: Device) {
    if (confirm(`Reset the token for "${d.name}"? Boards using the App Key reconnect by themselves.`)) this.store.rotateToken(d.id);
  }
  protected async remove(d: Device) {
    if (!confirm(`Delete "${d.name}" permanently? Its history and automations will be removed.`)) return;
    if (await this.store.deleteDevice(d.id)) this.router.navigateByUrl('/devices');
  }
}
