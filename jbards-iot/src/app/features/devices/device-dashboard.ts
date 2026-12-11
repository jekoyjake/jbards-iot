import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { IotStore } from '../../core/services/iot-store';
import { ThemeService } from '../../core/services/theme';
import { Icon } from '../../shared/icon';
import { DashboardGrid } from '../widgets/dashboard-grid';

const LAST = 'jb.dash.device';

/**
 * /device/dashboard?id=… : a device's widgets only, without the app menu
 * (for a wall tablet, a phone on the home screen, or a second monitor).
 */
@Component({
  selector: 'jb-device-dashboard',
  imports: [RouterLink, Icon, DashboardGrid],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="dash" [class.bare]="bare()">
      @if (!bare()) {
        <header class="bar">
          <a routerLink="/devices" class="btn ghost icon" aria-label="Back to the app" title="Back to the app"><jb-icon name="arrowLeft" /></a>
          @if (store.devices().length) {
            <select class="input pick" aria-label="Device" (change)="pick($any($event.target).value)">
              @for (d of store.devices(); track d.id) { <option [value]="d.id" [selected]="d.id === device()?.id">{{ d.name }}</option> }
            </select>
          }
          @if (device(); as d) {
            <span class="badge" [class]="d.status"><i class="dot" [class.pulse]="d.status === 'online'"></i>{{ d.status }}</span>
          }
          <span class="grow"></span>
          <button class="btn ghost icon" (click)="theme.toggle()" [attr.aria-label]="'Switch to ' + (theme.theme() === 'dark' ? 'light' : 'dark') + ' theme'">
            <jb-icon [name]="theme.theme() === 'dark' ? 'sun' : 'moon'" />
          </button>
          <button class="btn ghost icon" (click)="fullscreen()" aria-label="Full screen" title="Full screen (hides this bar; Esc to come back)">
            <jb-icon name="maximize" />
          </button>
        </header>
      }

      @if (bare()) {
        <button class="btn ghost icon restore" (click)="exitBare()" aria-label="Show the top bar" title="Show the top bar"><jb-icon name="menu" [size]="16" /></button>
      }
      <main class="body">
        @if (!store.loaded()) {
          <p class="muted center">Loading…</p>
        } @else if (device(); as d) {
          @if (template(); as t) {
            @if (d.status === 'offline') {
              <div class="banner"><jb-icon name="wifiOff" [size]="16" /> {{ d.name }} is offline. Controls are delivered when it reconnects.</div>
            }
            @if (t.widgets.length) {
              <jb-dashboard-grid [template]="t" [device]="d" />
            } @else {
              <div class="empty">
                <p>This device's project has no widgets yet.</p>
                <a class="btn primary" [routerLink]="['/templates', t.id]">Add widgets</a>
              </div>
            }
          }
        } @else {
          <div class="empty">
            <p>{{ store.devices().length ? 'That device was not found.' : 'You have no devices yet.' }}</p>
            <a class="btn primary" routerLink="/devices">Go to Devices</a>
          </div>
        }
      </main>
    </div>
  `,
  styles: `
    :host { display: block; min-height: 100dvh; background: var(--bg); }
    .dash { min-height: 100dvh; display: flex; flex-direction: column; }
    .bar { position: sticky; top: 0; z-index: 5; display: flex; align-items: center; gap: var(--sp-2, 8px);
      padding: 8px 12px; background: color-mix(in srgb, var(--surface) 88%, transparent); backdrop-filter: blur(8px);
      border-bottom: 1px solid var(--border); }
    .pick { width: auto; min-width: 160px; max-width: 50vw; }
    .grow { flex: 1; }
    .body { flex: 1; padding: 12px; width: 100%; max-width: 1600px; margin: 0 auto; }
    .bare .body { padding: 8px; max-width: none; }
    .banner { display: flex; align-items: center; gap: 8px; padding: 8px 12px; margin-bottom: 12px; border-radius: 10px;
      background: color-mix(in srgb, #f59e0b 14%, transparent); color: var(--text); font-size: 14px; }
    .empty { display: grid; place-items: center; gap: 12px; padding: 80px 16px; text-align: center; color: var(--text-muted); }
    .center { text-align: center; padding: 80px 0; }
    .restore { position: fixed; top: 8px; right: 8px; z-index: 5; opacity: .35; }
    .restore:hover, .restore:focus-visible { opacity: 1; }
  `,
})
export class DeviceDashboard {
  /** ?id=<device id>; without it, the last device shown here (or the first one). */
  readonly id = input<string>();
  protected readonly store = inject(IotStore);
  protected readonly theme = inject(ThemeService);
  private readonly router = inject(Router);
  protected readonly bare = signal(false);

  protected readonly device = computed(() => {
    const devs = this.store.devices();
    const want = this.id() ?? localStorage.getItem(LAST) ?? '';
    return this.store.deviceMap().get(want) ?? (this.id() ? null : devs[0] ?? null);
  });
  protected readonly template = computed(() => { const d = this.device(); return d ? this.store.templateMap().get(d.templateId) : undefined; });

  constructor() {
    this.store.init();
    effect(() => { const d = this.device(); if (d) localStorage.setItem(LAST, d.id); });
    effect(() => { const d = this.device(); document.title = (d ? d.name + ' · ' : '') + 'Dashboard · JBards IoT'; });
    document.addEventListener('fullscreenchange', this.onFs);
  }
  ngOnDestroy() { document.removeEventListener('fullscreenchange', this.onFs); }
  private readonly onFs = () => this.bare.set(!!document.fullscreenElement);

  protected pick(id: string) { this.router.navigate([], { queryParams: { id }, replaceUrl: true }); }
  /** Full screen where the browser allows it (not on iPhone): otherwise just hide the bar. */
  protected fullscreen() {
    const el = document.documentElement;
    if (el.requestFullscreen) el.requestFullscreen().catch(() => this.bare.set(true));
    else this.bare.set(true);
  }
  protected exitBare() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    this.bare.set(false);
  }
}
