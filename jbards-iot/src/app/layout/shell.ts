import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { AuthService } from '../core/services/auth';
import { BillingService } from '../core/services/billing';
import { ToastService } from '../core/services/toast';
import { IotStore } from '../core/services/iot-store';
import { ThemeService } from '../core/services/theme';
import { Icon } from '../shared/icon';
import { CommandPalette } from './command-palette';

@Component({
  selector: 'jb-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon, CommandPalette],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    <div class="layout" [class.nav-open]="navOpen()">
      <aside class="sidebar" aria-label="Main navigation">
        <a class="brand" routerLink="/" (click)="navOpen.set(false)">
          <img src="logo.svg" alt="" width="34" height="34" />
          <div><strong>JBards</strong><span>IoT Platform</span></div>
        </a>

        <nav>
          <div class="nav-label">Monitor</div>
          @for (item of nav.slice(0, 3); track item.path) {
            <a [routerLink]="item.path" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: item.path === '/' }" [class.active]="item.path === '/devices' && inProject()" (click)="navOpen.set(false)">
              <jb-icon [name]="item.icon" /> <span>{{ item.label }}</span>
              @if (item.path === '/events' && store.unackedAlerts()) { <em class="count">{{ store.unackedAlerts() }}</em> }
            </a>
          }
          <div class="nav-label">Build</div>
          @for (item of nav.slice(3); track item.path) {
            <a [routerLink]="item.path" routerLinkActive="active" (click)="navOpen.set(false)">
              <jb-icon [name]="item.icon" /> <span>{{ item.label }}</span>
              @if (item.path === '/agent' && !store.isPro()) { <em class="pro">PRO</em> }
            </a>
          }
          <div class="nav-label">Account</div>
          <a routerLink="/upgrade" routerLinkActive="active" (click)="navOpen.set(false)">
            <jb-icon name="crown" /> <span>{{ store.isPro() ? 'Plan & billing' : 'Upgrade to Pro' }}</span>
            @if (billing.pending()) { <em class="wait" title="Payment waiting for review">PENDING</em> }
          </a>
          @if (store.plan()?.isAdmin) {
            <a routerLink="/admin" routerLinkActive="active" (click)="navOpen.set(false)">
              <jb-icon name="shield" /> <span>Admin</span>
              @if (billing.adminPending()) { <em class="count" title="Payments to review">{{ billing.adminPending() }}</em> }
            </a>
          }
        </nav>

        <div class="sys card">
          <div class="row"><span class="eyebrow">System</span><span class="spacer"></span>
            @if (store.plan(); as p) { <a class="badge plan" [class.pro]="p.plan === 'pro'" routerLink="/upgrade" title="Your plan">{{ p.plan === 'pro' ? 'Pro' : 'Free' }}</a> }
            <span class="badge" [class.success]="store.mode === 'supabase'" [class.info]="store.mode === 'demo'">{{ store.mode === 'demo' ? 'Demo' : 'Live' }}</span>
          </div>
          <div class="meter">
            <div><b>{{ store.onlineCount() }}</b>/{{ store.devices().length }}<small>online</small></div>
            <div><b>{{ store.msgRate() }}</b><small>msg/min</small></div>
          </div>
          <div class="bar"><i [style.width.%]="healthPct()"></i></div>
        </div>
      </aside>
      <div class="scrim" (click)="navOpen.set(false)"></div>

      <div class="main">
        <header class="topbar">
          <button class="btn ghost icon burger" (click)="navOpen.set(!navOpen())" aria-label="Toggle navigation"><jb-icon name="menu" /></button>
          <button class="search" (click)="paletteOpen.set(true)" aria-label="Search (Ctrl+K)">
            <jb-icon name="search" [size]="16" /> <span>Search devices, projects, pages…</span> <kbd>Ctrl K</kbd>
          </button>
          <span class="spacer"></span>
          <button class="btn ghost icon" (click)="theme.toggle()" [attr.aria-label]="'Switch to ' + (theme.theme() === 'dark' ? 'light' : 'dark') + ' theme'">
            <jb-icon [name]="theme.theme() === 'dark' ? 'sun' : 'moon'" />
          </button>
          <a class="btn ghost icon bell" routerLink="/events" aria-label="Alerts">
            <jb-icon name="bell" />
            @if (store.unackedAlerts()) { <i class="ping"></i> }
          </a>
          <div class="user">
            <div class="avatar">{{ initials() }}</div>
            <div class="who"><strong>{{ auth.user()?.displayName }}</strong><span>{{ auth.user()?.email }}</span></div>
            <button class="btn ghost icon" (click)="auth.signOut()" aria-label="Sign out"><jb-icon name="logout" /></button>
          </div>
        </header>

        <main id="content">
          @if (store.loaded()) {
            <router-outlet />
          } @else {
            <div class="page"><div class="grid grid-4">
              @for (i of [1,2,3,4]; track i) { <div class="skeleton" style="height:120px"></div> }
            </div><div class="skeleton mt-4" style="height:360px"></div></div>
          }
        </main>
      </div>
    </div>

    @if (paletteOpen()) { <jb-command-palette (closed)="paletteOpen.set(false)" /> }
  `,
  styleUrl: './shell.scss',
})
export class Shell {
  protected readonly store = inject(IotStore);
  protected readonly auth = inject(AuthService);
  protected readonly billing = inject(BillingService);
  private readonly toast = inject(ToastService);
  protected readonly theme = inject(ThemeService);
  private readonly router = inject(Router);
  /** A project's setup page belongs to Devices in the menu. */
  protected readonly inProject = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url.startsWith('/templates/'))),
    { initialValue: this.router.url.startsWith('/templates/') });

  protected readonly navOpen = signal(false);
  protected readonly paletteOpen = signal(false);

  protected readonly nav = [
    { path: '/', label: 'Overview', icon: 'grid' },
    { path: '/devices', label: 'Devices', icon: 'chip' },
    { path: '/events', label: 'Events & alerts', icon: 'bell' },
    { path: '/automations', label: 'Automations', icon: 'workflow' },
    { path: '/agent', label: 'AI agent', icon: 'sparkles' },
    { path: '/developer', label: 'Developer', icon: 'code' },
    { path: '/settings', label: 'Settings', icon: 'settings' },
  ];

  protected readonly initials = computed(() =>
    (this.auth.user()?.displayName ?? '?').split(/\s+/).map((s) => s[0]).join('').slice(0, 2).toUpperCase());
  protected readonly healthPct = computed(() =>
    this.store.devices().length ? (this.store.onlineCount() / this.store.devices().length) * 100 : 0);

  constructor() {
    this.store.init();
    // Live payment status (and, for admins, payments waiting for review).
    effect(() => {
      const u = this.auth.user();
      untracked(() => (u ? this.billing.start(u.id) : this.billing.stop()));
    });
    effect(() => {
      const p = this.store.plan();
      untracked(() => {
        if (p?.isAdmin) this.billing.refreshAdminPending();
        if (p?.suspended) {
          this.toast.error('Account suspended', 'Please contact the JBards IoT team.');
          this.auth.signOut().then(() => this.router.navigateByUrl('/login'));
        }
      });
    });
  }

  protected onKey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); this.paletteOpen.update((v) => !v); }
    if (e.key === 'Escape') this.paletteOpen.set(false);
    // g-shortcuts: "g d" devices etc. kept minimal for discoverability
    if (e.altKey && !e.ctrlKey) {
      const map: Record<string, string> = { '1': '/', '2': '/devices', '3': '/events', '4': '/automations', '5': '/agent', '6': '/developer', '7': '/settings' };
      if (map[e.key]) { e.preventDefault(); this.router.navigateByUrl(map[e.key]); }
    }
  }
}
