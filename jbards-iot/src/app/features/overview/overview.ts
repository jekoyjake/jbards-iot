import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { IotStore } from '../../core/services/iot-store';
import { AuthService } from '../../core/services/auth';
import { Sparkline } from '../../shared/charts';
import { Icon } from '../../shared/icon';
import { TimeAgoPipe } from '../../shared/time-ago';

@Component({
  selector: 'jb-overview',
  imports: [RouterLink, Icon, Sparkline, DatePipe, TimeAgoPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <div class="page-header">
        <div>
          <div class="eyebrow">Mission control · {{ now | date: 'EEEE, MMM d' }}</div>
          <h1>{{ greeting() }}, {{ auth.user()?.displayName }}</h1>
          <p>{{ store.onlineCount() }} of {{ store.devices().length }} devices reporting · {{ store.unackedAlerts() }} open alerts</p>
        </div>
        <div class="row">
          <a class="btn" routerLink="/devices"><jb-icon name="layers" /> Projects & devices</a>
          <a class="btn primary" routerLink="/devices" [queryParams]="{ new: 1 }"><jb-icon name="plus" /> Add device</a>
        </div>
      </div>

      <section class="grid grid-4" aria-label="Key metrics">
        @for (k of kpis(); track k.label) {
          <div class="card hud kpi">
            <div class="row"><span class="kpi-label">{{ k.label }}</span><span class="spacer"></span><span class="ico" [style.color]="k.color"><jb-icon [name]="k.icon" /></span></div>
            <div class="kpi-value">{{ k.value }}<small class="unit">{{ k.unit }}</small></div>
            <div class="kpi-delta">{{ k.note }}</div>
            <div class="track"><i [style.width.%]="k.pct" [style.background]="k.color"></i></div>
          </div>
        }
      </section>

      <div class="split mt-6">
        <section aria-label="Live fleet">
          <div class="card-title"><h3>Live fleet</h3><a routerLink="/devices" class="text-sm">All devices →</a></div>
          <div class="grid grid-auto">
            @for (d of fleet(); track d.device.id) {
              <a class="card interactive dev" [routerLink]="['/devices', d.device.id]" [style.--c]="d.color">
                <div class="row">
                  <span class="avatar"><jb-icon [name]="d.icon" /></span>
                  <div class="stack" style="gap:0;min-width:0">
                    <strong class="truncate">{{ d.device.name }}</strong>
                    <span class="text-xs faint truncate">{{ d.template }}</span>
                  </div>
                  <span class="spacer"></span>
                  <span class="badge" [class]="d.device.status"><i class="dot" [class.pulse]="d.device.status === 'online'"></i>{{ d.device.status }}</span>
                </div>
                @if (d.metric; as m) {
                  <div class="metric">
                    <div><span class="text-xs muted">{{ m.name }}</span><div class="val">{{ m.value }}<small>{{ m.unit }}</small></div></div>
                    <jb-sparkline [points]="m.spark" [color]="d.color" [height]="40" style="flex:1;max-width:55%" />
                  </div>
                }
                <div class="row text-xs faint"><jb-icon name="clock" [size]="12" /> {{ d.device.lastSeenAt | timeAgo }}<span class="spacer"></span>fw {{ d.device.firmwareVersion ?? '—' }}</div>
              </a>
            } @empty {
              <div class="card empty"><jb-icon name="chip" [size]="36" /><h3>No devices yet</h3><a class="btn primary" routerLink="/devices" [queryParams]="{ new: 1 }">Add your first device</a></div>
            }
          </div>
        </section>

        <aside class="card" aria-label="Recent events">
          <div class="card-title"><h3>Event stream</h3><a routerLink="/events" class="text-sm">View all →</a></div>
          <ol class="feed">
            @for (e of recent(); track e.id) {
              <li [class]="e.level">
                <i class="dot"></i>
                <div><div class="msg">{{ e.message }}</div><div class="text-xs faint mono">{{ e.code }} · {{ e.createdAt | timeAgo }}</div></div>
              </li>
            } @empty { <li class="faint">Quiet. No events yet.</li> }
          </ol>
        </aside>
      </div>
    </div>`,
  styleUrl: './overview.scss',
})
export class Overview {
  protected readonly store = inject(IotStore);
  protected readonly auth = inject(AuthService);
  protected readonly now = new Date();

  protected readonly greeting = computed(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  });

  protected readonly kpis = computed(() => {
    const total = this.store.devices().length, on = this.store.onlineCount();
    const autos = this.store.automations(), active = autos.filter((a) => a.enabled).length;
    const alerts = this.store.unackedAlerts();
    const pins = Object.values(this.store.state()).reduce((n, s) => n + Object.keys(s).length, 0);
    return [
      { label: 'Devices online', value: on, unit: `/${total}`, note: total ? `${Math.round((on / total) * 100)}% fleet availability` : 'No devices', icon: 'wifi', color: 'var(--c-success)', pct: total ? (on / total) * 100 : 0 },
      { label: 'Throughput', value: this.store.msgRate(), unit: 'msg/min', note: `${pins} live datastreams`, icon: 'activity', color: 'var(--c-primary)', pct: Math.min(100, this.store.msgRate() / 3) },
      { label: 'Open alerts', value: alerts, unit: '', note: alerts ? 'Needs attention' : 'All clear', icon: 'alert', color: alerts ? 'var(--c-danger)' : 'var(--c-success)', pct: Math.min(100, alerts * 10) },
      { label: 'Automations', value: active, unit: `/${autos.length}`, note: 'Rules running server-side', icon: 'workflow', color: 'var(--c-secondary)', pct: autos.length ? (active / autos.length) * 100 : 0 },
    ];
  });

  protected readonly fleet = computed(() => {
    const tpls = this.store.templateMap(), state = this.store.state(), sparks = this.store.sparks();
    return this.store.devices().map((device) => {
      const t = tpls.get(device.templateId);
      const ds = t?.datastreams.find((s) => ['double', 'int'].includes(s.dataType) && !s.writable);
      const raw = ds ? state[device.id]?.[ds.pin] : undefined;
      return {
        device, template: t?.name ?? 'Unknown project', icon: t?.icon ?? 'chip', color: t?.color ?? '#ff5b1f',
        metric: ds ? {
          name: ds.name, unit: ds.unit ?? '', spark: sparks[`${device.id}:${ds.pin}`] ?? [],
          value: raw === undefined ? '—' : Number(raw).toFixed(ds.decimals ?? 0),
        } : null,
      };
    });
  });

  protected readonly recent = computed(() => this.store.events().slice(0, 9));
}
