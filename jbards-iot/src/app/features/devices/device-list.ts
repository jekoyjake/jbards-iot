import { ChangeDetectionStrategy, Component, computed, inject, input, signal, effect } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Device, Template } from '../../core/models';
import { IotStore } from '../../core/services/iot-store';
import { Icon } from '../../shared/icon';
import { TimeAgoPipe } from '../../shared/time-ago';
import { ProvisionDialog } from './provision-dialog';

interface Group { tpl: Template | null; devices: Device[]; total: number }

/** Devices, grouped by the project they run. A project's setup (datastreams, hardware, Logic, dashboard) opens from its group. */
@Component({
  selector: 'jb-device-list',
  imports: [FormsModule, RouterLink, Icon, TimeAgoPipe, ProvisionDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <div class="page-header">
        <div><div class="eyebrow">Fleet</div><h1>Devices</h1><p>Your boards, grouped by project. A project holds the datastreams, hardware, Logic and dashboard its boards share.</p></div>
        <div class="row">
          <button class="btn" (click)="createProject()"><jb-icon name="layers" /> New project</button>
          <button class="btn primary" (click)="addDevice()"><jb-icon name="plus" /> Add device</button>
        </div>
      </div>

      <div class="filters">
        <label class="search"><jb-icon name="search" [size]="16" />
          <input class="input" placeholder="Search devices, projects, tags…" [ngModel]="q()" (ngModelChange)="q.set($event)" aria-label="Search devices" /></label>
        <div class="seg" role="group" aria-label="Status filter">
          @for (s of statuses; track s) {
            <button class="btn sm" [class.ghost]="status() !== s" (click)="status.set(s)" [attr.aria-pressed]="status() === s">{{ s }} <span class="faint">{{ countBy(s) }}</span></button>
          }
        </div>
      </div>

      @for (g of groups(); track g.tpl?.id ?? 'shared') {
        <section class="card group" [style.--c]="g.tpl?.color ?? 'var(--c-secondary)'">
          <header>
            <span class="ico"><jb-icon [name]="g.tpl?.icon ?? 'users'" [size]="18" /></span>
            <div class="stack title">
              @if (g.tpl) {
                <a class="name" [routerLink]="['/templates', g.tpl.id]">{{ g.tpl.name }}</a>
                <span class="text-xs faint">{{ g.tpl.hardware }} · {{ g.total }} device{{ g.total === 1 ? '' : 's' }} · <span class="mono">{{ g.tpl.appId || 'no App ID yet' }}</span></span>
              } @else {
                <span class="name">Shared with you</span>
                <span class="text-xs faint">Devices other people shared with you</span>
              }
            </div>
            @if (g.tpl) {
              <a class="btn sm" [routerLink]="['/templates', g.tpl.id]"><jb-icon name="settings" [size]="14" /> Project setup</a>
              <button class="btn sm" (click)="addDevice(g.tpl.id)"><jb-icon name="plus" [size]="14" /> Add device</button>
            }
          </header>

          @if (g.devices.length) {
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Device</th><th>Status</th><th>Tags</th><th>Firmware</th><th>Last seen</th><th class="sr-only">Open</th></tr></thead>
                <tbody>
                  @for (d of g.devices; track d.id) {
                    <tr class="clickable" (click)="open(d)" (keydown.enter)="open(d)" tabindex="0">
                      <td><div class="stack" style="gap:0"><strong>{{ d.name }}</strong>
                        @if (d.sharedRole) { <span class="text-xs faint">Shared by {{ d.sharedBy || 'someone' }} · {{ d.sharedRole }}</span> }
                        @else { <span class="text-xs faint mono">{{ d.ip ?? 'no ip' }}</span> }</div></td>
                      <td><span class="badge" [class]="d.status"><i class="dot" [class.pulse]="d.status === 'online'"></i>{{ d.status }}</span></td>
                      <td><div class="row wrap" style="gap:4px">@for (t of d.tags; track t) { <span class="badge"><jb-icon name="tag" [size]="10" />{{ t }}</span> }</div></td>
                      <td class="mono text-sm">{{ d.firmwareVersion ?? '—' }}</td>
                      <td class="muted text-sm">{{ d.lastSeenAt | timeAgo }}</td>
                      <td><a class="btn ghost sm icon" [routerLink]="['/devices', d.id]" aria-label="Open" (click)="$event.stopPropagation()"><jb-icon name="chevronRight" /></a></td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          } @else if (g.total) {
            <p class="none text-sm faint">No devices match the filter.</p>
          } @else {
            <p class="none text-sm muted">No boards in this project yet. <button class="link" (click)="addDevice(g.tpl!.id)">Add your first device</button> to get its code.</p>
          }
        </section>
      } @empty {
        <div class="card empty"><jb-icon name="chip" [size]="36" />
          @if (store.ownTemplates().length || store.devices().length) { <h3>Nothing matches</h3><p>Try another search or status.</p> }
          @else {
            <h3>No devices yet</h3><p>Add your first board: we'll make a project for it and give you the code to upload.</p>
            <button class="btn primary" (click)="addDevice()"><jb-icon name="plus" /> Add device</button>
          }
        </div>
      }
    </div>
    @if (openNew()) { <jb-provision-dialog [project]="newFor()" (closed)="closeNew($event)" /> }`,
  styles: `
    .filters { display: flex; gap: var(--sp-3); flex-wrap: wrap; margin-bottom: var(--sp-4); align-items: center; }
    .search { position: relative; flex: 1; min-width: 220px; }
    .search jb-icon { position: absolute; left: 12px; top: 12px; color: var(--text-faint); }
    .search .input { padding-left: 38px; }
    .seg { display: flex; gap: 4px; }
    .seg .btn { text-transform: capitalize; }
    .group { margin-bottom: var(--sp-4); padding: 0; overflow: hidden; }
    .group header { display: flex; align-items: center; gap: 12px; padding: 14px 16px; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
    .ico { width: 36px; height: 36px; border-radius: var(--radius-md, 8px); display: grid; place-items: center; color: var(--c); background: color-mix(in srgb, var(--c) 14%, transparent); flex: none; }
    .title { gap: 0; flex: 1; min-width: 180px; }
    .name { font-weight: 600; font-size: 15px; color: var(--text); text-decoration: none; }
    a.name:hover { color: var(--c-primary); }
    .group .table-wrap { margin: 0; }
    .group .table th:first-child, .group .table td:first-child { padding-left: 16px; }
    .none { margin: 0; padding: 16px; }
    .link { background: none; border: 0; padding: 0; color: var(--c-primary); font: inherit; cursor: pointer; }
    .link:hover { text-decoration: underline; }
  `,
})
export class DeviceList {
  protected readonly store = inject(IotStore);
  private readonly router = inject(Router);
  readonly new = input<string>();   // ?new=1 opens the "add device" dialog

  protected readonly statuses = ['all', 'online', 'offline'] as const;
  protected readonly q = signal('');
  protected readonly status = signal<'all' | 'online' | 'offline'>('all');
  protected readonly openNew = signal(false);
  protected readonly newFor = signal<string | undefined>(undefined);

  constructor() {
    effect(() => { if (this.new()) this.openNew.set(true); });
  }

  private matches(d: Device, tpl: Template | undefined) {
    const q = this.q().toLowerCase().trim(), st = this.status();
    return (st === 'all' || d.status === st) &&
      (!q || [d.name, d.firmwareVersion ?? '', d.ip ?? '', tpl?.name ?? '', ...d.tags].join(' ').toLowerCase().includes(q));
  }

  protected readonly groups = computed<Group[]>(() => {
    const q = this.q().toLowerCase().trim(), filtering = !!q || this.status() !== 'all';
    const all = this.store.devices();
    const out: Group[] = [];
    for (const t of this.store.ownTemplates()) {
      const mine = all.filter((d) => d.templateId === t.id && !d.sharedRole);
      const shown = mine.filter((d) => this.matches(d, t));
      // While filtering, hide projects with nothing to show (unless the project name itself matches).
      if (filtering && !shown.length && !(q && t.name.toLowerCase().includes(q))) continue;
      out.push({ tpl: t, devices: shown, total: mine.length });
    }
    const shared = all.filter((d) => d.sharedRole);
    const sharedShown = shared.filter((d) => this.matches(d, this.store.templateMap().get(d.templateId)));
    if (sharedShown.length) out.push({ tpl: null, devices: sharedShown, total: shared.length });
    return out;
  });

  protected countBy(s: string) { return s === 'all' ? this.store.devices().length : this.store.devices().filter((d) => d.status === s).length; }
  protected open(d: Device) { this.router.navigate(['/devices', d.id]); }
  protected addDevice(project?: string) { this.newFor.set(project); this.openNew.set(true); }
  protected async createProject() {
    const t = await this.store.saveTemplate(this.store.newTemplate());
    if (t) this.router.navigate(['/templates', t.id]);
  }
  protected closeNew(created: Device | null) {
    this.openNew.set(false);
    this.newFor.set(undefined);
    this.router.navigate(created ? ['/devices', created.id] : [], { queryParams: {} });
  }
}
