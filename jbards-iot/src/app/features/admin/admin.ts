import { ChangeDetectionStrategy, Component, effect, inject, OnInit, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IOT_BACKEND } from '../../core/backend/backend';
import { AdminLogEntry, AdminStats, AdminUser, BillingSettings, Payment, PaymentStatus } from '../../core/models';
import { money, monthsLabel, PlanName, shortNumber } from '../../core/plans';
import { BillingService } from '../../core/services/billing';
import { ToastService } from '../../core/services/toast';
import { Icon } from '../../shared/icon';
import { shrinkImage } from '../../shared/image';
import { TimeAgoPipe } from '../../shared/time-ago';

type Tab = 'payments' | 'users' | 'billing' | 'log';

const REASONS = [
  'No payment found with this reference number.',
  'The amount is wrong.',
  'The screenshot is unclear or cut off.',
  'The payment went to the wrong account.',
];

const ACTIONS: Record<string, string> = {
  approve_payment: 'Approved a payment', reject_payment: 'Rejected a payment', set_plan: 'Changed a plan',
  suspend: 'Suspended a user', unsuspend: 'Unsuspended a user', billing_settings: 'Changed prices / payment accounts',
};

@Component({
  selector: 'jb-admin',
  imports: [FormsModule, Icon, DatePipe, TimeAgoPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <div class="page-header"><div><div class="eyebrow">JBards IT Solutions</div><h1>Admin</h1>
        <p class="muted">Check payments, manage users and set prices.</p></div>
        <button class="btn" (click)="reload()"><jb-icon name="refresh" [size]="14" /> Refresh</button></div>

      @if (stats(); as s) {
        <div class="stats">
          <button class="stat" [class.hot]="s.pending > 0" (click)="tab.set('payments'); filter.set('pending')">
            <span>To review</span><b>{{ s.pending }}</b><small>payments</small></button>
          <div class="stat"><span>Pro users</span><b>{{ s.pro }}</b><small>of {{ s.users }} users</small></div>
          <div class="stat"><span>New users</span><b>{{ s.newUsers7d }}</b><small>last 7 days</small></div>
          <div class="stat"><span>This month</span><b>{{ money(s.revenueMonth) }}</b><small>{{ money(s.revenueTotal) }} in total</small></div>
          <div class="stat"><span>Devices</span><b>{{ s.devices }}</b><small>{{ s.online }} online</small></div>
        </div>
      }
      @if (error(); as e) { <div class="card warnbox"><jb-icon name="alert" [size]="16" /> {{ e }}</div> }

      <div class="tabs" role="tablist">
        <button role="tab" [attr.aria-selected]="tab() === 'payments'" [class.on]="tab() === 'payments'" (click)="tab.set('payments')">
          <jb-icon name="wallet" [size]="15" /> Payments @if (billing.adminPending()) { <em class="count">{{ billing.adminPending() }}</em> }</button>
        <button role="tab" [attr.aria-selected]="tab() === 'users'" [class.on]="tab() === 'users'" (click)="tab.set('users')"><jb-icon name="users" [size]="15" /> Users</button>
        <button role="tab" [attr.aria-selected]="tab() === 'billing'" [class.on]="tab() === 'billing'" (click)="tab.set('billing')"><jb-icon name="settings" [size]="15" /> Prices &amp; accounts</button>
        <button role="tab" [attr.aria-selected]="tab() === 'log'" [class.on]="tab() === 'log'" (click)="tab.set('log')"><jb-icon name="clock" [size]="15" /> Activity</button>
      </div>

      @switch (tab()) {
        @case ('payments') {
          <div class="card stack">
            <div class="row wrap">
              @for (f of filters; track f.v) {
                <button class="chip" [class.on]="filter() === f.v" (click)="filter.set(f.v)">{{ f.label }}</button>
              }
            </div>
            @for (p of payments(); track p.id) {
              <div class="pay" [class.pending]="p.status === 'pending'">
                <div class="who grow">
                  <strong>{{ p.displayName || p.email }}</strong>
                  <div class="text-sm muted truncate">{{ p.email }}</div>
                </div>
                <div class="what">
                  <strong>{{ amt(p) }}</strong> <span class="muted">· {{ dur(p.months) }}</span>
                  <div class="text-sm"><span class="m" [class]="p.method">{{ methodName(p.method) }}</span> · <span class="mono">{{ p.reference }}</span></div>
                </div>
                <div class="when text-sm muted" [title]="p.createdAt | date: 'medium'">{{ p.createdAt | timeAgo }}</div>
                <div class="act">
                  @if (p.status === 'pending') {
                    <button class="btn sm primary" (click)="open(p)"><jb-icon name="eye" [size]="14" /> Check</button>
                  } @else {
                    <span class="badge" [class]="'badge ' + p.status">{{ statusText(p.status) }}</span>
                    <button class="btn sm ghost" (click)="open(p)" aria-label="Details"><jb-icon name="eye" [size]="14" /></button>
                  }
                </div>
              </div>
            } @empty {
              <p class="text-sm muted">{{ filter() === 'pending' ? 'Nothing to review right now.' : 'No payments.' }}</p>
            }
          </div>
        }

        @case ('users') {
          <div class="card stack">
            <form class="row" (ngSubmit)="loadUsers()">
              <input class="input grow" name="q" [(ngModel)]="search" placeholder="Search by email or name" aria-label="Search users" />
              <button class="btn"><jb-icon name="search" [size]="14" /> Search</button>
            </form>
            <div class="table-wrap">
              <table class="users text-sm">
                <thead><tr><th>User</th><th>Plan</th><th>Projects / devices</th><th>Messages (month)</th><th>Paid</th><th>Joined</th><th></th></tr></thead>
                <tbody>
                  @for (u of users(); track u.id) {
                    <tr [class.susp]="u.suspended">
                      <td><strong>{{ u.displayName || u.email }}</strong>
                        @if (u.isAdmin) { <span class="badge info">Admin</span> }
                        @if (u.suspended) { <span class="badge danger">Suspended</span> }
                        <div class="muted">{{ u.email }}</div></td>
                      <td><span class="badge plan" [class.pro]="u.plan === 'pro'">{{ u.plan === 'pro' ? 'Pro' : 'Free' }}</span>
                        @if (u.plan === 'pro') { <div class="muted">{{ u.proUntil ? 'until ' + (u.proUntil | date: 'MMM d, y') : 'no end date' }}</div> }</td>
                      <td>{{ u.projects }} / {{ u.devices }}</td>
                      <td>{{ short(u.messages) }}</td>
                      <td>{{ u.paid ? money(u.paid) : '—' }}</td>
                      <td>{{ u.createdAt | date: 'MMM d, y' }}<div class="muted">{{ u.lastSignInAt ? 'seen ' + (u.lastSignInAt | timeAgo) : 'never signed in' }}</div></td>
                      <td class="acts">
                        <select #sel class="input sm" (change)="planAction(u, sel.value); sel.value = ''" [attr.aria-label]="'Change plan of ' + u.email">
                          <option value="" selected disabled>Plan…</option>
                          <option value="1">Give Pro +1 month</option>
                          <option value="3">Give Pro +3 months</option>
                          <option value="12">Give Pro +1 year</option>
                          <option value="forever">Pro, no end date</option>
                          <option value="free">Set to Free</option>
                        </select>
                        @if (!u.isAdmin) {
                          <button class="btn sm" [class.danger]="!u.suspended" (click)="suspend(u)">{{ u.suspended ? 'Unsuspend' : 'Suspend' }}</button>
                        }
                      </td>
                    </tr>
                  } @empty { <tr><td colspan="7" class="muted">No users found.</td></tr> }
                </tbody>
              </table>
            </div>
            <p class="text-sm muted">Suspended people can't sign in. Their boards keep running. To make someone an admin, run <span class="mono">select jb_make_admin('their@email.com');</span> in the Supabase SQL editor.</p>
          </div>
        }

        @case ('billing') {
          @if (draft(); as b) {
            <div class="grid grid-2">
              <div class="card stack">
                <h3>Prices</h3>
                <p class="text-sm muted">What people pay for Pro. The amount is checked again by the server.</p>
                @for (p of b.prices; track $index) {
                  <div class="row">
                    <label class="grow field"><span class="text-sm muted">Months</span>
                      <input class="input" type="number" min="1" max="36" [(ngModel)]="p.months" [name]="'m' + $index" /></label>
                    <label class="grow field"><span class="text-sm muted">Amount ({{ b.currency }})</span>
                      <input class="input" type="number" min="1" step="1" [(ngModel)]="p.amount" [name]="'a' + $index" /></label>
                    <button class="btn sm ghost" (click)="b.prices.splice($index, 1)" [disabled]="b.prices.length <= 1" aria-label="Remove price"><jb-icon name="trash" [size]="14" /></button>
                  </div>
                }
                <div><button class="btn sm" (click)="b.prices.push({ months: 6, amount: 999 })" [disabled]="b.prices.length >= 6"><jb-icon name="plus" [size]="14" /> Add a price</button></div>
              </div>

              <div class="stack" style="gap:var(--sp-4)">
                @for (m of b.methods; track m.id) {
                  <div class="card stack">
                    <div class="card-title"><h3>{{ m.name }}</h3>
                      <label class="row on-off"><input type="checkbox" [(ngModel)]="m.enabled" [name]="'en' + m.id" /> Show to users</label></div>
                    <div class="field"><label>Account name</label><input class="input" [(ngModel)]="m.accountName" [name]="'an' + m.id" placeholder="Juan Dela Cruz" maxlength="80" /></div>
                    <div class="field"><label>{{ m.id === 'gcash' ? 'GCash number' : 'Account number' }}</label><input class="input mono" [(ngModel)]="m.number" [name]="'n' + m.id" placeholder="0917 123 4567" maxlength="40" /></div>
                    <div class="field"><label>Note for users (optional)</label><input class="input" [(ngModel)]="m.note" [name]="'no' + m.id" placeholder="e.g. Use InstaPay if sending from another bank" maxlength="200" /></div>
                    <div class="row wrap">
                      @if (m.qrUrl) { <img class="qr" [src]="m.qrUrl" [alt]="m.name + ' QR code'" /> }
                      <label class="btn sm"><jb-icon name="upload" [size]="14" /> {{ m.qrUrl ? 'Change QR code' : 'Upload QR code' }}
                        <input type="file" accept="image/*" hidden (change)="uploadQr(m, $event)" /></label>
                      @if (m.qrUrl) { <button class="btn sm ghost" (click)="m.qrUrl = null">Remove QR</button> }
                    </div>
                  </div>
                }
              </div>
            </div>
            <div class="row savebar">
              <button class="btn primary" (click)="saveBilling()" [disabled]="busy()"><jb-icon name="check" [size]="14" /> Save prices &amp; accounts</button>
              <button class="btn ghost" (click)="loadBilling()">Undo changes</button>
            </div>
          } @else { <div class="card muted">Loading…</div> }
        }

        @case ('log') {
          <div class="card stack">
            @for (l of log(); track l.id) {
              <div class="logrow text-sm"><span class="muted when">{{ l.createdAt | date: 'MMM d, h:mm a' }}</span>
                <strong>{{ action(l.action) }}</strong> <span class="muted">{{ l.detail }}</span></div>
            } @empty { <p class="text-sm muted">Nothing yet.</p> }
          </div>
        }
      }

      @if (selected(); as p) {
        <div class="modal-backdrop" (click)="close()">
          <div class="modal wide stack" (click)="$event.stopPropagation()" role="dialog" aria-modal="true" aria-label="Check payment">
            <div class="card-title"><h3>{{ p.status === 'pending' ? 'Check this payment' : 'Payment' }}</h3>
              <button class="btn sm ghost" (click)="close()" aria-label="Close"><jb-icon name="x" [size]="14" /></button></div>
            <div class="review">
              <a class="proof" [href]="proofSrc()" target="_blank" rel="noopener">
                @if (proofSrc(); as src) { <img [src]="src" alt="Payment screenshot" /> } @else { <span class="muted">Loading picture…</span> }
              </a>
              <div class="stack" style="gap:var(--sp-2)">
                <dl class="facts">
                  <dt>From</dt><dd>{{ p.displayName || '—' }}<div class="muted">{{ p.email }}</div></dd>
                  <dt>Amount</dt><dd><strong>{{ amt(p) }}</strong> for {{ dur(p.months) }}</dd>
                  <dt>Method</dt><dd>{{ methodName(p.method) }}</dd>
                  <dt>Reference</dt><dd class="mono">{{ p.reference }}
                    <button class="btn sm ghost" (click)="copy(p.reference)" aria-label="Copy reference"><jb-icon name="copy" [size]="12" /></button></dd>
                  <dt>Sent</dt><dd>{{ p.createdAt | date: 'MMM d, y, h:mm a' }} ({{ p.createdAt | timeAgo }})</dd>
                  @if (p.status !== 'pending') {
                    <dt>Status</dt><dd>{{ statusText(p.status) }}{{ p.reviewedAt ? ', ' + (p.reviewedAt | date: 'MMM d, h:mm a') : '' }}</dd>
                    @if (p.note) { <dt>Reason</dt><dd>{{ p.note }}</dd> }
                  }
                </dl>
                @if (p.status === 'pending') {
                  <p class="text-sm muted">Open your {{ methodName(p.method) }} app and check that <b>{{ amt(p) }}</b> arrived with reference <b class="mono">{{ p.reference }}</b>.</p>
                  <div class="row wrap">
                    <button class="btn primary" (click)="review(p, true)" [disabled]="busy()"><jb-icon name="check" [size]="14" /> Approve: give Pro</button>
                  </div>
                  <div class="field"><label for="why">Or reject, with the reason the user will see</label>
                    <select id="why" class="input" [(ngModel)]="reason">
                      <option value="">Choose a reason…</option>
                      @for (r of reasons; track r) { <option [value]="r">{{ r }}</option> }
                      <option value="other">Other (write it)</option>
                    </select>
                    @if (reason === 'other') { <input class="input" [(ngModel)]="otherReason" placeholder="Reason" maxlength="300" aria-label="Reason" /> }
                  </div>
                  <div><button class="btn danger" (click)="review(p, false)" [disabled]="busy() || !rejectNote()"><jb-icon name="x" [size]="14" /> Reject</button></div>
                }
              </div>
            </div>
          </div>
        </div>
      }
    </div>`,
  styles: `
    .page-header { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--sp-3); }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: var(--sp-3); margin-bottom: var(--sp-4); }
    .stat { display: flex; flex-direction: column; gap: 2px; padding: 14px 16px; border-radius: var(--r-lg, 12px); border: 1px solid var(--border); background: var(--surface); text-align: left; color: var(--text); }
    button.stat { cursor: pointer; }
    .stat span { font: 600 11px var(--font-mono); letter-spacing: .08em; text-transform: uppercase; color: var(--text-muted); }
    .stat b { font: 700 24px var(--font-display); }
    .stat small { color: var(--text-muted); }
    .stat.hot { border-color: var(--c-warning); box-shadow: 0 0 0 1px var(--c-warning) inset; } .stat.hot b { color: var(--c-warning); }
    .warnbox { display: flex; gap: 8px; align-items: center; color: var(--c-danger); margin-bottom: var(--sp-3); }
    .tabs { display: flex; gap: 4px; margin-bottom: var(--sp-3); flex-wrap: wrap; }
    .tabs button { display: inline-flex; gap: 6px; align-items: center; padding: 8px 14px; border-radius: var(--r-md); border: 1px solid transparent; background: none; color: var(--text-muted); cursor: pointer; }
    .tabs button.on { color: var(--text); border-color: var(--border); background: var(--surface); }
    .count { font-style: normal; font: 700 11px var(--font-mono); padding: 1px 7px; border-radius: var(--radius-sm); background: var(--c-warning); color: #111; }
    .chip { padding: 5px 12px; border-radius: var(--radius-sm); border: 1px solid var(--border); background: none; color: var(--text-muted); cursor: pointer; font-size: var(--fs-sm); }
    .chip.on { color: var(--text); border-color: var(--c-primary); }
    .pay { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1.2fr) auto auto; gap: var(--sp-3); align-items: center; padding: 10px 12px; border-radius: var(--r-md); border: 1px solid var(--border); background: var(--bg-elev); }
    .pay.pending { border-color: color-mix(in srgb, var(--c-warning) 50%, var(--border)); }
    @media (max-width: 760px) { .pay { grid-template-columns: 1fr auto; } .pay .when { display: none; } }
    .grow { flex: 1; min-width: 0; }
    .m { font-weight: 600; } .m.gcash { color: #3b82f6; } .m.gotyme { color: #2dd4bf; }
    .act { display: flex; gap: 6px; align-items: center; justify-content: flex-end; }
    .badge.pending { color: var(--c-warning); } .badge.approved { color: var(--c-success); } .badge.rejected { color: var(--c-danger); }
    .badge.plan.pro { color: #fbbf24; border-color: color-mix(in srgb, #fbbf24 45%, transparent); background: color-mix(in srgb, #fbbf24 12%, transparent); }
    .table-wrap { overflow-x: auto; }
    .users { width: 100%; border-collapse: collapse; }
    .users th, .users td { text-align: left; padding: 8px; border-bottom: 1px solid var(--border); vertical-align: top; }
    .users th { font: 600 11px var(--font-mono); letter-spacing: .06em; color: var(--text-muted); white-space: nowrap; }
    .users tr.susp td { opacity: .65; }
    .users .badge { margin-left: 6px; }
    .acts { display: flex; gap: 6px; align-items: center; white-space: nowrap; }
    .input.sm { padding: 4px 8px; font-size: var(--fs-sm); width: auto; }
    .on-off { gap: 6px; font-size: var(--fs-sm); }
    .qr { width: 96px; height: 96px; object-fit: contain; border-radius: var(--r-md); background: #fff; padding: 4px; }
    .savebar { margin-top: var(--sp-4); gap: var(--sp-2); }
    .logrow { display: flex; gap: 10px; padding: 6px 0; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
    .logrow .when { min-width: 120px; }
    .modal.wide { width: min(920px, 100%); }
    .review { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--sp-4); }
    @media (max-width: 760px) { .review { grid-template-columns: 1fr; } }
    .proof { display: grid; place-items: center; min-height: 240px; border-radius: var(--r-md); background: var(--bg-elev); border: 1px solid var(--border); overflow: hidden; }
    .proof img { max-width: 100%; max-height: 70vh; }
    .facts { display: grid; grid-template-columns: auto 1fr; gap: 6px 16px; margin: 0; font-size: var(--fs-sm); }
    .facts dt { color: var(--text-muted); } .facts dd { margin: 0; }
  `,
})
export class Admin implements OnInit {
  private readonly api = inject(IOT_BACKEND);
  private readonly toast = inject(ToastService);
  protected readonly billing = inject(BillingService);

  protected readonly tab = signal<Tab>('payments');
  protected readonly filter = signal<PaymentStatus | 'all'>('pending');
  protected readonly filters: { v: PaymentStatus | 'all'; label: string }[] = [
    { v: 'pending', label: 'To review' }, { v: 'approved', label: 'Approved' }, { v: 'rejected', label: 'Rejected' }, { v: 'all', label: 'All' },
  ];
  protected readonly reasons = REASONS;

  protected readonly stats = signal<AdminStats | null>(null);
  protected readonly payments = signal<Payment[]>([]);
  protected readonly users = signal<AdminUser[]>([]);
  protected readonly log = signal<AdminLogEntry[]>([]);
  protected readonly draft = signal<BillingSettings | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly selected = signal<Payment | null>(null);
  protected readonly proofSrc = signal<string | null>(null);
  protected search = '';
  protected reason = '';
  protected otherReason = '';

  constructor() {
    // Reload what's on screen when the tab or filter changes, and when a payment changes anywhere.
    effect(() => {
      const t = this.tab(); this.filter(); this.billing.adminTick();
      untracked(() => {
        this.loadStats();
        if (t === 'payments') this.loadPayments();
        if (t === 'users' && !this.users().length) this.loadUsers();
        if (t === 'billing' && !this.draft()) this.loadBilling();
        if (t === 'log') this.loadLog();
      });
    });
  }
  ngOnInit() { this.billing.loadSettings(); }

  protected reload() {
    this.loadStats();
    ({ payments: () => this.loadPayments(), users: () => this.loadUsers(), billing: () => this.loadBilling(), log: () => this.loadLog() })[this.tab()]();
  }

  private async run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    try { const r = await fn(); this.error.set(null); return r; }
    catch (e) { this.error.set((e as Error).message); return undefined; }
  }
  private async loadStats() { const s = await this.run(() => this.api.adminStats()); if (s) this.stats.set(s); }
  private async loadPayments() {
    const f = this.filter();
    const list = await this.run(() => this.api.adminPayments(f === 'all' ? undefined : f));
    if (list) this.payments.set(list);
  }
  protected async loadUsers() { const l = await this.run(() => this.api.adminUsers(this.search.trim() || undefined)); if (l) this.users.set(l); }
  private async loadLog() { const l = await this.run(() => this.api.adminLog()); if (l) this.log.set(l); }
  protected async loadBilling() {
    const b = await this.run(() => this.api.getBilling());
    if (b) this.draft.set(structuredClone(b));
  }

  /* ---------- payments ---------- */
  protected async open(p: Payment) {
    this.selected.set(p);
    this.reason = ''; this.otherReason = '';
    this.proofSrc.set(null);
    try { this.proofSrc.set(await this.api.proofUrl(p.proofPath)); }
    catch (e) { this.toast.error('Could not open the picture', (e as Error).message); }
  }
  protected close() { this.selected.set(null); this.proofSrc.set(null); }
  protected rejectNote() { return this.reason === 'other' ? this.otherReason.trim() : this.reason; }
  protected async review(p: Payment, approve: boolean) {
    if (approve && !confirm(`Approve ${this.amt(p)} from ${p.email}? They get Pro for ${this.dur(p.months)}.`)) return;
    this.busy.set(true);
    try {
      await this.api.reviewPayment(p.id, approve, approve ? undefined : this.rejectNote());
      this.toast.success(approve ? 'Approved: Pro is on for this user' : 'Rejected: the user sees the reason');
      this.close();
      await Promise.all([this.loadPayments(), this.loadStats(), this.billing.refreshAdminPending()]);
    } catch (e) {
      this.toast.error('Could not save', (e as Error).message);
      this.loadPayments();
    } finally {
      this.busy.set(false);
    }
  }

  /* ---------- users ---------- */
  protected async planAction(u: AdminUser, v: string) {
    if (!v) return;
    const plan: PlanName = v === 'free' ? 'free' : 'pro';
    const months = v === 'free' || v === 'forever' ? null : Number(v);
    const what = plan === 'free' ? 'set to Free' : months ? `given ${monthsLabel(months)} of Pro` : 'given Pro with no end date';
    if (!confirm(`${u.email} will be ${what}. Continue?`)) return;
    try { await this.api.adminSetPlan(u.id, plan, months); this.toast.success('Plan changed'); }
    catch (e) { this.toast.error('Could not change the plan', (e as Error).message); }
    this.loadUsers(); this.loadStats();
  }
  protected async suspend(u: AdminUser) {
    const on = !u.suspended;
    if (on && !confirm(`Suspend ${u.email}? They can't sign in until you unsuspend them.`)) return;
    try { await this.api.adminSuspend(u.id, on); this.toast.success(on ? 'User suspended' : 'User unsuspended'); }
    catch (e) { this.toast.error('Could not change it', (e as Error).message); }
    this.loadUsers();
  }

  /* ---------- prices & accounts ---------- */
  protected async uploadQr(m: { qrUrl: string | null }, e: Event) {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    try { m.qrUrl = await this.api.uploadQr(await shrinkImage(f, 900, 0.92)); this.draft.set(structuredClone(this.draft()!)); this.toast.success('QR code uploaded: save to use it'); }
    catch (err) { this.toast.error('Could not upload', (err as Error).message); }
  }
  protected async saveBilling() {
    const b = this.draft();
    if (!b) return;
    const clean: BillingSettings = {
      ...b,
      prices: b.prices.map((p) => ({ months: Math.round(Number(p.months)), amount: Math.round(Number(p.amount) * 100) / 100 })).sort((x, y) => x.months - y.months),
      methods: b.methods.map((m) => ({ ...m, name: m.name.trim(), accountName: m.accountName.trim(), number: m.number.trim(), note: (m.note ?? '').trim() })),
    };
    if (new Set(clean.prices.map((p) => p.months)).size !== clean.prices.length) { this.toast.error('Two prices have the same number of months'); return; }
    this.busy.set(true);
    try { await this.api.saveBilling(clean); this.draft.set(structuredClone(clean)); this.billing.settings.set(clean); this.toast.success('Saved: users see the new prices and accounts'); }
    catch (e) { this.toast.error('Could not save', (e as Error).message); }
    finally { this.busy.set(false); }
  }

  /* ---------- text ---------- */
  protected money(n: number) { return money(n, this.billing.settings()?.currency ?? 'PHP'); }
  protected amt(p: Payment) { return money(p.amount, p.currency); }
  protected dur(m: number) { return monthsLabel(m); }
  protected short(n: number) { return shortNumber(n); }
  protected methodName(id: string) { return this.billing.settings()?.methods.find((m) => m.id === id)?.name ?? id; }
  protected statusText(s: PaymentStatus) { return { pending: 'To review', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' }[s]; }
  protected action(a: string) { return ACTIONS[a] ?? a; }
  protected copy(t: string) { navigator.clipboard.writeText(t).then(() => this.toast.success('Copied')); }
}
