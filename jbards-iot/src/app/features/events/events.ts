import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { EventLevel } from '../../core/models';
import { IotStore } from '../../core/services/iot-store';
import { Icon } from '../../shared/icon';

@Component({
  selector: 'jb-events',
  imports: [Icon, DatePipe, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <div class="page-header">
        <div><div class="eyebrow">Timeline</div><h1>Events & alerts</h1><p>Connection changes, automation output and device notifications.</p></div>
        <button class="btn" (click)="ackAll()" [disabled]="!openIds().length"><jb-icon name="check" /> Acknowledge all ({{ openIds().length }})</button>
      </div>

      <div class="grid grid-3 mb-4">
        @for (l of levels; track l.id) {
          <button class="card kpi lvl" [class.on]="filter() === l.id" (click)="filter.set(filter() === l.id ? 'all' : l.id)" [style.--c]="l.color" [attr.aria-pressed]="filter() === l.id">
            <span class="kpi-label">{{ l.label }}</span><span class="kpi-value">{{ count(l.id) }}</span>
          </button>
        }
      </div>

      <div class="card">
        <ol class="timeline">
          @for (e of filtered(); track e.id) {
            <li [class]="e.level" [class.acked]="e.acknowledged">
              <span class="mark"><jb-icon [name]="e.level === 'info' ? 'info' : 'alert'" [size]="14" /></span>
              <div class="body">
                <div class="row wrap"><span class="badge" [class]="e.level">{{ e.level }}</span><code class="text-xs faint">{{ e.code }}</code>
                  @if (e.deviceId && store.deviceMap().get(e.deviceId); as d) { <a class="text-xs" [routerLink]="['/devices', d.id]">{{ d.name }}</a> }</div>
                <p>{{ e.message }}</p>
              </div>
              <time class="mono text-xs faint" [attr.datetime]="e.createdAt">{{ e.createdAt | date: 'MMM d, HH:mm:ss' }}</time>
              @if (!e.acknowledged && e.level !== 'info') {
                <button class="btn sm" (click)="store.acknowledge([e.id])">Acknowledge</button>
              }
            </li>
          } @empty { <li class="empty"><jb-icon name="bell" [size]="32" /><h3>Nothing here</h3></li> }
        </ol>
      </div>
    </div>`,
  styles: `
    .lvl { text-align: left; cursor: pointer; font: inherit; color: var(--text); border-left: 3px solid var(--c); }
    .lvl.on { box-shadow: 0 0 0 1px var(--c), 0 0 24px color-mix(in srgb, var(--c) 25%, transparent); }
    .timeline { list-style: none; margin: 0; padding: 0; position: relative; }
    .timeline li { display: grid; grid-template-columns: 28px 1fr auto auto; gap: var(--sp-4); align-items: center; padding: var(--sp-3) 0; border-bottom: 1px solid var(--border); }
    .timeline li.acked { opacity: .6; }
    .mark { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; color: var(--c-info); background: rgba(96, 165, 250, .12); }
    .warning .mark { color: var(--c-warning); background: rgba(251, 191, 36, .12); }
    .critical .mark { color: var(--c-danger); background: rgba(248, 113, 113, .12); box-shadow: 0 0 14px rgba(248, 113, 113, .35); }
    .body p { margin-top: 4px; }
    @media (max-width: 700px) { .timeline li { grid-template-columns: 28px 1fr; } }
  `,
})
export class Events {
  protected readonly store = inject(IotStore);
  protected readonly filter = signal<'all' | EventLevel>('all');
  protected readonly levels = [
    { id: 'info' as const, label: 'Info', color: 'var(--c-info)' },
    { id: 'warning' as const, label: 'Warnings', color: 'var(--c-warning)' },
    { id: 'critical' as const, label: 'Critical', color: 'var(--c-danger)' },
  ];
  protected readonly filtered = computed(() => this.store.events().filter((e) => this.filter() === 'all' || e.level === this.filter()));
  protected readonly openIds = computed(() => this.store.events().filter((e) => !e.acknowledged && e.level !== 'info').map((e) => e.id));
  protected count(l: EventLevel) { return this.store.events().filter((e) => e.level === l).length; }
  protected ackAll() { this.store.acknowledge(this.openIds()); }
}
