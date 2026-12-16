import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { createClient } from '@supabase/supabase-js';
import { activeServer, forceDemo, IOT_BACKEND, platformConfigured, readSupabaseSettings, writeSupabaseSettings } from '../../core/backend/backend';
import { ApiToken } from '../../core/models';
import { SUPABASE_DEFAULTS } from '../../core/config';
import { DemoBackend } from '../../core/backend/demo-backend';
import { AuthService } from '../../core/services/auth';
import { IotStore } from '../../core/services/iot-store';
import { ThemeService } from '../../core/services/theme';
import { ToastService } from '../../core/services/toast';
import { Icon } from '../../shared/icon';
import { UsageBar } from '../../shared/usage-bar';
import { SecretsCard } from './secrets-card';
import { PLAN_LIMITS, PlanName, shortNumber } from '../../core/plans';

@Component({
  selector: 'jb-settings',
  imports: [FormsModule, RouterLink, Icon, DatePipe, UsageBar, SecretsCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <div class="page-header"><div><div class="eyebrow">Workspace</div><h1>Settings</h1></div></div>
      <div class="grid grid-2">
        <div class="stack" style="gap:var(--sp-4)">
        <div class="card hud stack" id="plan">
          @let p = store.plan();
          <div class="card-title"><h3><jb-icon name="zap" [size]="16" /> Plan &amp; usage</h3>
            @if (p) { <span class="badge plan" [class.pro]="p.plan === 'pro'">{{ p.plan === 'pro' ? 'Pro' : 'Free' }}</span> }</div>
          @if (!p) { <p class="text-sm muted">Loading…</p> }
          @else if (!p.ready) { <p class="text-sm muted">The server doesn't have the plans update yet (database update 0009), so nothing is limited.</p> }
          @else {
            <jb-usage-bar label="Messages this month" [used]="p.messages" [limit]="p.limits.messages" unit="messages" [note]="'resets ' + (p.messagesResetAt | date: 'MMM d')" />
            @if (p.plan === 'pro') {
              <jb-usage-bar label="AI agent today" [used]="p.aiTokens" [limit]="p.limits.aiTokens" unit="tokens" [note]="'resets ' + (p.aiResetsAt | date: 'shortTime')" />
            }
            <p class="text-sm muted">A message is a value that changes: a board sending a reading, or a command to a board. If you go over, live values and controls keep working, but history stops being saved until next month.</p>
            <table class="plans text-sm">
              <tr><th></th><th>Free</th><th>Pro</th></tr>
              <tr><td>Datastreams per project</td><td>{{ free.datastreams }}</td><td>Unlimited</td></tr>
              <tr><td>Messages a month</td><td>{{ short(free.messages) }}</td><td>{{ short(pro.messages) }}</td></tr>
              <tr><td>Motors &amp; robots, GSM / SMS, radios, custom modules</td><td>—</td><td><jb-icon name="check" [size]="14" /></td></tr>
              <tr><td>AI agent chat</td><td>—</td><td>{{ short(pro.aiTokens) }} tokens a day</td></tr>
            </table>
            @if (p.plan === 'pro') {
              <div class="row wrap"><span class="text-sm">Pro {{ p.proUntil ? 'until ' + (p.proUntil | date: 'MMM d, y') : 'with no end date' }}</span>
                <a class="btn sm" routerLink="/upgrade"><jb-icon name="crown" [size]="14" /> Plan &amp; billing</a></div>
            } @else {
              <div><a class="btn primary" routerLink="/upgrade"><jb-icon name="crown" [size]="14" /> Upgrade to Pro</a>
                <span class="text-sm muted"> Pay with GCash or GoTyme.</span></div>
            }
          }
          @if (store.mode === 'demo') {
            <div class="row wrap"><span class="text-sm muted">Demo: try the app as</span>
              <button class="btn sm" [class.primary]="p?.plan === 'free'" (click)="demoPlan('free')">Free</button>
              <button class="btn sm" [class.primary]="p?.plan === 'pro'" (click)="demoPlan('pro')">Pro</button></div>
          }
        </div>
        @if (platform) {
          <div class="card hud stack">
            <div class="card-title"><h3><jb-icon name="key" [size]="16" /> Your App IDs &amp; keys</h3>
              <a class="btn sm" routerLink="/devices"><jb-icon name="layers" [size]="14" /> Projects & devices</a></div>
            <p class="text-sm muted">Each project has its own App ID and App Key. Put them in your board's code and the board adds itself to your account.</p>
            @for (t of store.ownTemplates(); track t.id) {
              <div class="keyrow" [style.--c]="t.color">
                <jb-icon [name]="t.icon" [size]="18" />
                <div class="grow"><strong class="truncate">{{ t.name }}</strong><div class="mono text-sm muted">{{ t.appId }}</div></div>
                <button class="btn sm" (click)="copy(t.appId, 'App ID')" [attr.aria-label]="'Copy App ID of ' + t.name"><jb-icon name="copy" [size]="13" /> ID</button>
                <button class="btn sm" (click)="copy(t.appKey, 'App Key')" [attr.aria-label]="'Copy App Key of ' + t.name"><jb-icon name="copy" [size]="13" /> Key</button>
              </div>
            } @empty {
              <div class="text-sm muted">No projects yet. <a routerLink="/devices">Create your first project</a> to get an App ID and App Key.</div>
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

        @if (auth.user()) { <jb-secrets-card /> }

        <div class="card hud stack" id="ai">
          <div class="card-title"><h3><jb-icon name="sparkles" [size]="16" /> API keys: AI agents &amp; Developer API</h3>
            <span class="badge info">{{ tokens().length }} {{ tokens().length === 1 ? 'key' : 'keys' }}</span></div>
          <p class="text-sm muted">Let an AI assistant (Claude, ChatGPT, Cursor…) read and change your projects, devices, datastreams, dashboards, board logic and automations. Give it the server address and an agent key. The same keys work for the <a routerLink="/developer">Developer REST API</a>.</p>
          @if (store.mode === 'demo') { <div class="note"><jb-icon name="info" [size]="14" /> Demo mode: keys are only listed here. They work once the app is connected to a server.</div> }
          <div class="field"><label>Server address</label>
            <div class="row"><input class="input mono grow" readonly [value]="mcpUrl" aria-label="MCP server address" />
              <button class="btn sm" (click)="copy(mcpUrl, 'Address')"><jb-icon name="copy" [size]="13" /> Copy</button></div></div>

          @if (newToken(); as nt) {
            <div class="newkey stack">
              <strong><jb-icon name="check" [size]="14" /> Key "{{ nt.name }}" created. Copy it now; it is shown only once.</strong>
              <div class="row"><input class="input mono grow" readonly [value]="nt.token" aria-label="New agent key" />
                <button class="btn sm primary" (click)="copy(nt.token, 'Key')"><jb-icon name="copy" [size]="13" /> Copy key</button></div>
              <div class="text-sm muted">Claude Code (terminal):</div>
              <pre class="snippet">{{ claudeCmd(nt.token) }}</pre>
              <button class="btn sm" (click)="copy(claudeCmd(nt.token), 'Command')"><jb-icon name="copy" [size]="13" /> Copy command</button>
              <div class="text-sm muted">Cursor, VS Code, Windsurf and others (mcp.json):</div>
              <pre class="snippet">{{ jsonCfg(nt.token) }}</pre>
              <button class="btn sm" (click)="copy(jsonCfg(nt.token), 'Settings')"><jb-icon name="copy" [size]="13" /> Copy settings</button>
              <div class="text-sm muted">Apps that only take an address (claude.ai or ChatGPT connectors): use the address with the key in it. Anyone who sees this address can use the key.</div>
              <button class="btn sm" (click)="copy(mcpUrl + '?token=' + nt.token, 'Address with key')"><jb-icon name="copy" [size]="13" /> Copy address with key</button>
              <div><button class="btn sm ghost" (click)="newToken.set(null)">Done</button></div>
            </div>
          }

          <form class="row wrap" (ngSubmit)="createToken()">
            <input class="input grow" name="tname" [(ngModel)]="tokenName" placeholder="Key name, e.g. Claude on my laptop" maxlength="60" aria-label="Key name" />
            <label class="row ro"><input type="checkbox" name="ro" [(ngModel)]="tokenReadOnly" /> Read only</label>
            <button class="btn primary" [disabled]="!tokenName.trim() || busy() || tokensError()"><jb-icon name="plus" [size]="14" /> New key</button>
          </form>
          @if (tokensError(); as e) { <div class="test"><jb-icon name="alert" [size]="16" /> {{ e }}</div> }
          @for (t of tokens(); track t.id) {
            <div class="keyrow">
              <jb-icon name="key" [size]="16" />
              <div class="grow"><strong class="truncate">{{ t.name }}</strong>
                <div class="text-sm muted"><span class="mono">{{ t.prefix }}…</span> · {{ t.readOnly ? 'read only' : 'read and change' }} ·
                  {{ t.lastUsedAt ? 'used ' + (t.lastUsedAt | date: 'MMM d, HH:mm') : 'never used' }}</div></div>
              <button class="btn sm danger" (click)="deleteToken(t)" [attr.aria-label]="'Delete key ' + t.name"><jb-icon name="trash" [size]="13" /></button>
            </div>
          }
          <p class="text-sm muted">The AI can do what you can: change projects, switch outputs, delete things. Use a read-only key if it only needs to look. Delete a key to cut its access at once.</p>
        </div>
        </div>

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
    .badge.plan.pro { color: #fbbf24; border-color: color-mix(in srgb, #fbbf24 45%, transparent); background: color-mix(in srgb, #fbbf24 12%, transparent); }
    .plans { width: 100%; border-collapse: collapse; }
    .plans th, .plans td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border); }
    .plans th { font: 600 11px var(--font-mono); letter-spacing: .08em; color: var(--text-muted); }
    .plans td:not(:first-child), .plans th:not(:first-child) { text-align: center; white-space: nowrap; }
    .test { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-radius: var(--r-md); font-size: var(--fs-sm); background: rgba(248, 113, 113, .1); color: var(--c-danger); }
    .test.ok { background: rgba(52, 211, 153, .1); color: var(--c-success); }
    .keyrow { display: flex; gap: var(--sp-3); align-items: center; padding: var(--sp-3); border-radius: var(--r-md); background: var(--bg-elev); border: 1px solid var(--border); }
    .keyrow > jb-icon { color: var(--c); flex: none; }
    .keyrow .grow { min-width: 0; display: flex; flex-direction: column; }
    .keyrow .mono { white-space: nowrap; }
    .keyrow .btn { flex: none; }
    .avatar { width: 44px; height: 44px; border-radius: var(--radius-lg); display: grid; place-items: center; font: 700 var(--fs-lg) var(--font-display); background: var(--c-primary); color: var(--c-on-primary); }
    .keys { display: grid; grid-template-columns: auto 1fr; gap: 10px 16px; margin: 0; align-items: center; }
    .note { display: flex; gap: 8px; align-items: center; font-size: var(--fs-sm); color: var(--c-info, var(--text-muted)); }
    .newkey { padding: var(--sp-3); border-radius: var(--r-md); border: 1px solid var(--c-success); background: rgba(52, 211, 153, .06); gap: var(--sp-2); }
    .newkey strong { display: flex; gap: 6px; align-items: center; color: var(--c-success); }
    .snippet { margin: 0; padding: 10px 12px; border-radius: var(--r-md); background: var(--bg-elev); border: 1px solid var(--border); font: 12px/1.5 var(--font-mono); white-space: pre-wrap; word-break: break-all; }
    .ro { gap: 6px; font-size: var(--fs-sm); white-space: nowrap; }
    .grow { flex: 1; min-width: 0; }
    .keys dd { margin: 0; color: var(--text-muted); font-size: var(--fs-sm); }
  `,
})
export class Settings implements OnInit {
  protected readonly free = PLAN_LIMITS.free;
  protected readonly pro = PLAN_LIMITS.pro;
  protected short(n: number) { return shortNumber(n); }
  protected demoPlan(p: PlanName) { this.store.setDemoPlan(p); }

  protected readonly store = inject(IotStore);
  protected readonly auth = inject(AuthService);
  protected readonly theme = inject(ThemeService);
  private readonly toast = inject(ToastService);
  private readonly api = inject(IOT_BACKEND);

  /* AI agents (MCP) */
  protected readonly mcpUrl = activeServer().url.replace(/\/$/, '') + '/functions/v1/mcp';
  protected readonly tokens = signal<ApiToken[]>([]);
  protected readonly tokensError = signal<string | null>(null);
  protected readonly newToken = signal<{ name: string; token: string } | null>(null);
  protected readonly busy = signal(false);
  protected tokenName = '';
  protected tokenReadOnly = false;

  ngOnInit() { this.loadTokens(); this.store.refreshPlan(); }
  private async loadTokens() {
    try { this.tokens.set(await this.api.listApiTokens()); this.tokensError.set(null); }
    catch (e) { this.tokensError.set(/api_tokens/.test((e as Error).message) ? 'The server needs database update 0007 first (supabase db push).' : (e as Error).message); }
  }
  async createToken() {
    const name = this.tokenName.trim();
    if (!name) return;
    this.busy.set(true);
    try {
      const { token, info } = await this.api.createApiToken(name, this.tokenReadOnly);
      this.tokens.update((l) => [...l, info]);
      this.newToken.set({ name, token });
      this.tokenName = '';
      this.tokenReadOnly = false;
    } catch (e) { this.toast.error((e as Error).message); }
    finally { this.busy.set(false); }
  }
  async deleteToken(t: ApiToken) {
    if (!confirm(`Delete the key "${t.name}"? Agents using it lose access at once.`)) return;
    try { await this.api.deleteApiToken(t.id); this.tokens.update((l) => l.filter((x) => x.id !== t.id)); this.toast.success('Key deleted'); }
    catch (e) { this.toast.error((e as Error).message); }
  }
  protected claudeCmd(token: string) {
    return `claude mcp add --transport http jbards ${this.mcpUrl} --header "Authorization: Bearer ${token}"`;
  }
  protected jsonCfg(token: string) {
    return JSON.stringify({ mcpServers: { jbards: { url: this.mcpUrl, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
  }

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
