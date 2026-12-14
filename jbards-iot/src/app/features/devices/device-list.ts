import { ChangeDetectionStrategy, Component, computed, inject, input, signal, effect } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Device } from '../../core/models';
import { IotStore } from '../../core/services/iot-store';
import { Icon } from '../../shared/icon';
import { TimeAgoPipe } from '../../shared/time-ago';
import { ProvisionDialog } from './provision-dialog';

@Component({
  selector: 'jb-device-list',
  imports: [FormsModule, RouterLink, Icon, TimeAgoPipe, ProvisionDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <div class="page-header">
        <div><div class="eyebrow">Fleet</div><h1>Devices</h1><p>Every physical board connected to your workspace.</p></div>
        <button class="btn primary" (click)="openNew.set(true)"><jb-icon name="plus" /> Add device</button>
      </div>

      <div class="card">
        <div class="filters">
          <label class="search"><jb-icon name="search" [size]="16" />
            <input class="input" placeholder="Search name, tag, firmware…" [ngModel]="q()" (ngModelChange)="q.set($event)" aria-label="Search devices" /></label>
          <div class="seg" role="group" aria-label="Status filter">
            @for (s of statuses; track s) {
              <button class="btn sm" [class.ghost]="status() !== s" (click)="status.set(s)" [attr.aria-pressed]="status() === s">{{ s }} <span class="faint">{{ countBy(s) }}</span></button>
            }
          </div>
          <select class="input" style="width:220px" [ngModel]="tpl()" (ngModelChange)="tpl.set($event)" aria-label="Project filter">
            <option value="">All projects</option>
            @for (t of store.ownTemplates(); track t.id) { <option [value]="t.id">{{ t.name }}</option> }
          </select>
        </div>

        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Device</th><th>Status</th><th>Project</th><th>Tags</th><th>Firmware</th><th>Last seen</th><th class="sr-only">Actions</th></tr></thead>
            <tbody>
              @for (d of filtered(); track d.id) {
                <tr class="clickable" (click)="open(d)" (keydown.enter)="open(d)" tabindex="0">
                  <td><div class="row"><span class="av" [style.--c]="tplOf(d)?.color"><jb-icon [name]="tplOf(d)?.icon ?? 'chip'" [size]="16" /></span>
                    <div class="stack" style="gap:0"><strong>{{ d.name }}</strong>@if (d.sharedRole) {<span class="text-xs faint">Shared by {{ d.sharedBy || 'someone' }} · {{ d.sharedRole }}</span>} @else {<span class="text-xs faint mono">{{ d.ip ?? 'no ip' }}</span>}</div></div></td>
                  <td><span class="badge" [class]="d.status"><i class="dot" [class.pulse]="d.status === 'online'"></i>{{ d.status }}</span></td>
                  <td class="muted">{{ tplOf(d)?.name }}</td>
                  <td><div class="row wrap" style="gap:4px">@for (t of d.tags; track t) { <span class="badge"><jb-icon name="tag" [size]="10" />{{ t }}</span> }</div></td>
                  <td class="mono text-sm">{{ d.firmwareVersion ?? '—' }}</td>
                  <td class="muted text-sm">{{ d.lastSeenAt | timeAgo }}</td>
                  <td><a class="btn ghost sm icon" [routerLink]="['/devices', d.id]" aria-label="Open" (click)="$event.stopPropagation()"><jb-icon name="chevronRight" /></a></td>
                </tr>
              } @empty {
                <tr><td colspan="7"><div class="empty"><jb-icon name="chip" [size]="36" /><h3>No devices match</h3>
                  <p>{{ store.ownTemplates().length ? 'Adjust filters or add a new device.' : 'Create a template first — it defines what a device can do.' }}</p>
                  @if (!store.ownTemplates().length) { <a class="btn primary" routerLink="/templates">Create a template</a> }</div></td></tr>
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
    @if (openNew()) { <jb-provision-dialog (closed)="closeNew($event)" /> }`,
  styles: `
    .filters { display: flex; gap: var(--sp-3); flex-wrap: wrap; margin-bottom: var(--sp-4); align-items: center; }
    .search { position: relative; flex: 1; min-width: 220px; }
    .search jb-icon { position: absolute; left: 12px; top: 12px; color: var(--text-faint); }
    .search .input { padding-left: 38px; }
    .seg { display: flex; gap: 4px; }
    .seg .btn { text-transform: capitalize; }
    .av { width: 32px; height: 32px; border-radius: 9px; display: grid; place-items: center; color: var(--c); background: color-mix(in srgb, var(--c) 14%, transparent); }
  `,
})
export class DeviceList {
  protected readonly store = inject(IotStore);
  private readonly router = inject(Router);
  readonly new = input<string>();   // ?new=1 opens the provisioning dialog

  protected readonly statuses = ['all', 'online', 'offline'] as const;
  protected readonly q = signal('');
  protected readonly status = signal<'all' | 'online' | 'offline'>('all');
  protected readonly tpl = signal('');
  protected readonly openNew = signal(false);

  constructor() {
    effect(() => { if (this.new()) this.openNew.set(true); });
  }

  protected readonly filtered = computed(() => {
    const q = this.q().toLowerCase().trim(), st = this.status(), tpl = this.tpl();
    return this.store.devices().filter((d) =>
      (st === 'all' || d.status === st) && (!tpl || d.templateId === tpl) &&
      (!q || [d.name, d.firmwareVersion ?? '', d.ip ?? '', ...d.tags].join(' ').toLowerCase().includes(q)));
  });

  protected countBy(s: string) { return s === 'all' ? this.store.devices().length : this.store.devices().filter((d) => d.status === s).length; }
  protected tplOf(d: Device) { return this.store.templateMap().get(d.templateId); }
  protected open(d: Device) { this.router.navigate(['/devices', d.id]); }
  protected closeNew(created: Device | null) {
    this.openNew.set(false);
    this.router.navigate(created ? ['/devices', created.id] : [], { queryParams: {} });
  }
}
