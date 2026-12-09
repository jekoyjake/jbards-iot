import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { createClient } from '@supabase/supabase-js';
import { forceDemo, platformConfigured, readSupabaseSettings, writeSupabaseSettings } from '../../core/backend/backend';
import { SUPABASE_DEFAULTS } from '../../core/config';
import { DemoBackend } from '../../core/backend/demo-backend';
import { AuthService } from '../../core/services/auth';
import { IotStore } from '../../core/services/iot-store';
import { ThemeService } from '../../core/services/theme';
import { ToastService } from '../../core/services/toast';
import { Icon } from '../../shared/icon';

@Component({
  selector: 'jb-settings',
  imports: [FormsModule, RouterLink, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <div class="page-header"><div><div class="eyebrow">Workspace</div><h1>Settings</h1></div></div>
      <div class="grid grid-2">
        @if (platform) {
          <div class="card hud stack">
            <div class="card-title"><h3><jb-icon name="key" [size]="16" /> Your App IDs &amp; keys</h3>
              <a class="btn sm" routerLink="/templates"><jb-icon name="layers" [size]="14" /> Projects</a></div>
            <p class="text-sm muted">Each project has its own App ID and App Key. Put them in your board's code and the board adds itself to your account.</p>
            @for (t of store.templates(); track t.id) {
              <div class="keyrow" [style.--c]="t.color">
                <jb-icon [name]="t.icon" [size]="18" />
                <div class="grow"><strong class="truncate">{{ t.name }}</strong><div class="mono text-sm muted">{{ t.appId }}</div></div>
                <button class="btn sm" (click)="copy(t.appId, 'App ID')" [attr.aria-label]="'Copy App ID of ' + t.name"><jb-icon name="copy" [size]="13" /> ID</button>
                <button class="btn sm" (click)="copy(t.appKey, 'App Key')" [attr.aria-label]="'Copy App Key of ' + t.name"><jb-icon name="copy" [size]="13" /> Key</button>
              </div>
            } @empty {
              <div class="text-sm muted">No projects yet. <a routerLink="/templates">Create your first project</a> to get an App ID and App Key.</div>
            }
          </div>
        } @else {
        <form class="card hud stack" (ngSubmit)="connect()">
          <div class="card-title"><h3><jb-icon name="database" [size]="16" /> Backend</h3>
            <span class="badge" [class.success]="store.mode === 'supabase'" [class.info]="store.mode === 'demo'">{{ store.mode === 'demo' ? 'Demo mode' : 'Connected' }}</span></div>
          <p class="text-sm muted">Point JBards IoT at your Supabase project.</p>
          <div class="field"><label for="u">Server URL</label><input id="u" class="input mono" name="url" [(ngModel)]="url" placeholder="https://YOUR-PROJECT.supabase.co" /></div>
          <div class="field"><label for="k">Public key</label><input id="k" class="input mono" name="key" [(ngModel)]="key" placeholder="sb_publishable_..." />
            <span class="hint">Supabase → Project Settings → API Keys → publishable key.</span></div>
          @if (testResult(); as r) { <div class="test" [class.ok]="r.ok"><jb-icon [name]="r.ok ? 'check' : 'alert'" [size]="16" /> {{ r.msg }}</div> }
          <div class="row wrap">
            <button type="button" class="btn" (click)="test()" [disabled]="!url || !key || testing()">{{ testing() ? 'Testing…' : 'Test connection' }}</button>
            <button class="btn primary" [disabled]="!url || !key">Connect & reload</button>
            @if (store.mode === 'supabase') { <button type="button" class="btn ghost" (click)="useDemo()">Switch to demo</button> }
          </div>
        </form>
        }

        <div class="stack" style="gap:var(--sp-4)">
          <div class="card stack">
            <h3>Profile</h3>
            <div class="row"><div class="avatar">{{ (auth.user()?.displayName ?? '?')[0].toUpperCase() }}</div>
              <div><strong>{{ auth.user()?.displayName }}</strong><div class="text-sm muted">{{ auth.user()?.email }}</div></div></div>
          </div>
          <div class="card stack">
            <h3>Appearance</h3>
            <div class="row"><div class="spacer"><strong>Dark theme</strong><p class="text-sm muted">The HUD look. Light theme keeps AA contrast for daylight use.</p></div>
              <button class="switch" role="switch" [attr.aria-checked]="theme.theme() === 'dark'" (click)="theme.toggle()" aria-label="Dark theme"></button></div>
          </div>
          <div class="card stack">
            <h3>Keyboard shortcuts</h3>
            <dl class="keys">
              <dt><kbd>Ctrl</kbd> <kbd>K</kbd></dt><dd>Command palette</dd>
              <dt><kbd>Alt</kbd> <kbd>1–6</kbd></dt><dd>Jump to section</dd>
              <dt><kbd>Ctrl</kbd> <kbd>S</kbd></dt><dd>Save project</dd>
              <dt><kbd>Ctrl</kbd> <kbd>Z</kbd></dt><dd>Undo in editor</dd>
              <dt><kbd>←↑→↓</kbd></dt><dd>Move focused widget (Shift = resize)</dd>
            </dl>
          </div>
          @if (store.mode === 'demo') {
            <div class="card stack">
              <h3>Demo data</h3>
              <p class="text-sm muted">Restore the sample greenhouse, energy and air-quality devices.</p>
              <div><button class="btn danger" (click)="resetDemo()"><jb-icon name="refresh" /> Reset demo workspace</button></div>
            </div>
          }
        </div>
      </div>
    </div>`,
  styles: `
    .card-title h3 { display: flex; gap: 8px; align-items: center; }
    .test { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-radius: var(--r-md); font-size: var(--fs-sm); background: rgba(248, 113, 113, .1); color: var(--c-danger); }
    .test.ok { background: rgba(52, 211, 153, .1); color: var(--c-success); }
    .keyrow { display: flex; gap: var(--sp-3); align-items: center; padding: var(--sp-3); border-radius: var(--r-md); background: var(--bg-elev); border: 1px solid var(--border); }
    .keyrow > jb-icon { color: var(--c); flex: none; }
    .keyrow .grow { min-width: 0; display: flex; flex-direction: column; }
    .keyrow .mono { white-space: nowrap; }
    .keyrow .btn { flex: none; }
    .avatar { width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center; font: 700 var(--fs-lg) var(--font-display); background: var(--grad-brand); color: #04121a; }
    .keys { display: grid; grid-template-columns: auto 1fr; gap: 10px 16px; margin: 0; align-items: center; }
    .keys dd { margin: 0; color: var(--text-muted); font-size: var(--fs-sm); }
  `,
})
export class Settings {
  protected readonly store = inject(IotStore);
  protected readonly auth = inject(AuthService);
  protected readonly theme = inject(ThemeService);
  private readonly toast = inject(ToastService);

  /** Platform owner baked the server into the build: end users never see backend settings. */
  protected readonly platform = platformConfigured;
  protected url = readSupabaseSettings()?.url ?? SUPABASE_DEFAULTS.url;
  protected key = readSupabaseSettings()?.anonKey ?? SUPABASE_DEFAULTS.anonKey;
  protected readonly testing = signal(false);
  protected readonly testResult = signal<{ ok: boolean; msg: string } | null>(null);

  protected copy(text: string, what: string) {
    navigator.clipboard.writeText(text).then(() => this.toast.success(`${what} copied`));
  }
  async test() {
    this.testing.set(true);
    try {
      const sb = createClient(this.url.trim(), this.key.trim(), { auth: { persistSession: false } });
      const { error } = await sb.from('templates').select('id', { head: true, count: 'exact' });
      this.testResult.set(error ? { ok: false, msg: error.message } : { ok: true, msg: 'Connected. Schema found.' });
    } catch (e) {
      this.testResult.set({ ok: false, msg: (e as Error).message });
    } finally {
      this.testing.set(false);
    }
  }
  connect() {
    writeSupabaseSettings({ url: this.url.trim().replace(/\/$/, ''), anonKey: this.key.trim() });
    forceDemo.set(false);
    this.toast.success('Saved. Reloading…');
    setTimeout(() => location.assign('/login'), 600);
  }
  useDemo() {
    writeSupabaseSettings(null);
    forceDemo.set(true);
    location.assign('/login');
  }
  resetDemo() {
    if (!confirm('Reset all demo devices, projects and automations?')) return;
    DemoBackend.reset();
    location.reload();
  }
}
