import { ChangeDetectionStrategy, Component, computed, effect, inject, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IOT_BACKEND } from '../../core/backend/backend';
import { Payment, PayMethod } from '../../core/models';
import { money, monthsLabel, PLAN_LIMITS, shortNumber } from '../../core/plans';
import { BillingService } from '../../core/services/billing';
import { IotStore } from '../../core/services/iot-store';
import { ToastService } from '../../core/services/toast';
import { Icon } from '../../shared/icon';
import { shrinkImage } from '../../shared/image';
import { TimeAgoPipe } from '../../shared/time-ago';

/** Upgrade to Pro: pick a duration, pay by GCash / GoTyme, upload the proof, wait for the review. */
@Component({
  selector: 'jb-upgrade',
  imports: [FormsModule, Icon, DatePipe, TimeAgoPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <div class="page-header"><div><div class="eyebrow">Account</div><h1>{{ isPro() ? 'Your Pro plan' : 'Upgrade to Pro' }}</h1>
        <p class="muted">Unlimited datastreams, every module, the AI agent and 1M messages a month.</p></div></div>

      <div class="grid main">
        <div class="stack" style="gap:var(--sp-4)">
          @let plan = store.plan();
          @if (plan?.plan === 'pro') {
            <div class="card hud status ok">
              <jb-icon name="crown" [size]="22" />
              <div><strong>You're on Pro{{ plan?.proUntil ? ' until ' + (plan!.proUntil | date: 'MMM d, y') : '' }}</strong>
                <p class="text-sm muted">{{ plan?.proUntil ? daysLeft(plan!.proUntil!) + ' days left. Paying again adds the time to what you have left.' : 'No end date.' }}</p></div>
            </div>
          }

          @if (billing.pending(); as p) {
            <div class="card hud status wait" role="status" aria-live="polite">
              <span class="spin" aria-hidden="true"></span>
              <div class="grow">
                <strong>Payment pending</strong>
                <p>We're checking your payment. This usually takes <b>1 to 3 minutes</b>. You can leave this page: we'll tell you when it's done.</p>
                <dl class="facts">
                  <dt>Amount</dt><dd>{{ amt(p) }}</dd>
                  <dt>Plan</dt><dd>Pro, {{ dur(p.months) }}</dd>
                  <dt>Paid with</dt><dd>{{ methodName(p.method) }}</dd>
                  <dt>Reference</dt><dd class="mono">{{ p.reference }}</dd>
                  <dt>Sent</dt><dd>{{ p.createdAt | timeAgo }}</dd>
                </dl>
                <div class="row wrap">
                  <button class="btn sm" (click)="openProof(p)"><jb-icon name="image" [size]="14" /> See my proof</button>
                  <button class="btn sm ghost" (click)="cancel(p)" [disabled]="busy()">Cancel payment</button>
                </div>
              </div>
            </div>
          } @else {
            @if (justReviewed(); as r) {
              @if (r.status === 'approved') {
                <div class="card hud status ok" role="status">
                  <jb-icon name="check" [size]="22" />
                  <div class="grow"><strong>Payment approved. Thank you!</strong>
                    <p class="text-sm">You're on Pro{{ r.proUntil ? ' until ' + (r.proUntil | date: 'MMM d, y') : '' }}. Everything is unlocked.</p></div>
                  <button class="btn sm ghost" (click)="dismiss(r)" aria-label="Close"><jb-icon name="x" [size]="14" /></button>
                </div>
              } @else {
                <div class="card hud status bad" role="alert">
                  <jb-icon name="alert" [size]="22" />
                  <div class="grow"><strong>Payment not approved</strong>
                    <p class="text-sm">{{ r.note }}</p>
                    <p class="text-sm muted">Fix it and send it again below. If you already paid, check the reference number and the screenshot.</p></div>
                  <button class="btn sm ghost" (click)="dismiss(r)" aria-label="Close"><jb-icon name="x" [size]="14" /></button>
                </div>
              }
            }

            @if (billing.error(); as e) {
              <div class="card note-card"><jb-icon name="info" [size]="16" /> {{ e }}</div>
            } @else if (!billing.settings()) {
              <div class="card muted">Loading…</div>
            } @else if (!methods().length) {
              <div class="card note-card"><jb-icon name="info" [size]="16" /> Payments aren't open yet. Please check back soon, or contact the JBards IoT team.</div>
            } @else {
              <form class="card hud stack" (ngSubmit)="pay()">
                <h3 class="step"><span>1</span> {{ isPro() ? 'Add more Pro time' : 'Choose how long' }}</h3>
                <div class="prices" role="radiogroup" aria-label="Duration">
                  @for (o of prices(); track o.months) {
                    <button type="button" class="price" role="radio" [attr.aria-checked]="months() === o.months" [class.on]="months() === o.months" (click)="months.set(o.months)">
                      <span class="dur">{{ dur(o.months) }}</span>
                      <b>{{ money(o.amount) }}</b>
                      <small>{{ perMonth(o.amount, o.months) }}/month</small>
                      @if (save(o); as s) { <em>Save {{ s }}%</em> }
                    </button>
                  }
                </div>

                <h3 class="step"><span>2</span> Pay {{ money(amount()) }}</h3>
                <div class="tabs" role="tablist" aria-label="Payment method">
                  @for (m of methods(); track m.id) {
                    <button type="button" role="tab" [attr.aria-selected]="method()?.id === m.id" [class.on]="method()?.id === m.id" (click)="methodId.set(m.id)">
                      <span class="logo" [class]="m.id">{{ m.name }}</span>
                    </button>
                  }
                </div>
                @if (method(); as m) {
                  <div class="payto">
                    @if (m.qrUrl) { <img class="qr" [src]="m.qrUrl" [alt]="m.name + ' QR code'" /> }
                    <div class="stack" style="gap:var(--sp-2)">
                      <ol class="howto text-sm">
                        <li>Open your <b>{{ m.name }}</b> app{{ m.qrUrl ? ' and scan the QR code, or send to the number below' : ' and send money to the number below' }}.</li>
                        <li>Send exactly <b>{{ money(amount()) }}</b>.</li>
                        <li>Take a screenshot of the receipt, then upload it below.</li>
                      </ol>
                      <div class="kv"><span>Account name</span><strong>{{ m.accountName }}</strong></div>
                      <div class="kv"><span>{{ m.id === 'gcash' ? 'GCash number' : 'Account number' }}</span>
                        <strong class="mono">{{ m.number }}</strong>
                        <button type="button" class="btn sm" (click)="copy(m.number.replace(' ', ''), 'Number')"><jb-icon name="copy" [size]="13" /></button></div>
                      <div class="kv"><span>Amount</span><strong class="mono">{{ money(amount()) }}</strong>
                        <button type="button" class="btn sm" (click)="copy(String(amount()), 'Amount')"><jb-icon name="copy" [size]="13" /></button></div>
                      @if (m.note) { <p class="text-sm muted">{{ m.note }}</p> }
                    </div>
                  </div>
                }

                <h3 class="step"><span>3</span> Upload your proof</h3>
                <label class="drop" [class.has]="preview()" (dragover)="$event.preventDefault()" (drop)="onDrop($event)">
                  <input type="file" accept="image/*" (change)="onFile($event)" aria-label="Payment screenshot" />
                  @if (preview(); as src) {
                    <img [src]="src" alt="Your payment screenshot" />
                    <span class="text-sm">Tap to choose another picture</span>
                  } @else {
                    <jb-icon name="upload" [size]="26" />
                    <strong>Add the screenshot of your receipt</strong>
                    <span class="text-sm muted">JPG or PNG, up to 5 MB</span>
                  }
                </label>
                <div class="field"><label for="ref">Reference number</label>
                  <input id="ref" class="input mono" name="ref" [(ngModel)]="reference" placeholder="e.g. 1234 567 890123" maxlength="40" autocomplete="off" />
                  <span class="hint">It's on the receipt ("Ref No."). We use it to find your payment.</span></div>

                @if (formError(); as e) { <div class="err"><jb-icon name="alert" [size]="14" /> {{ e }}</div> }
                <button class="btn primary big" [disabled]="busy() || !file() || !reference.trim()">
                  @if (busy()) { <span class="spin sm"></span> Sending… } @else { <jb-icon name="wallet" [size]="16" /> Pay {{ money(amount()) }} }
                </button>
                <p class="text-sm muted">Every payment is checked by a person. It usually takes 1 to 3 minutes, then Pro turns on by itself.</p>
              </form>
            }
          }
        </div>

        <div class="stack" style="gap:var(--sp-4)">
          <div class="card stack">
            <h3>What Pro gives you</h3>
            <ul class="perks text-sm">
              <li><jb-icon name="check" [size]="14" /> Unlimited datastreams (Free: {{ free.datastreams }} per project)</li>
              <li><jb-icon name="check" [size]="14" /> {{ short(pro.messages) }} messages a month (Free: {{ short(free.messages) }})</li>
              <li><jb-icon name="check" [size]="14" /> Motors &amp; robots, GSM / SMS, radios, custom modules</li>
              <li><jb-icon name="check" [size]="14" /> AI agent: build projects by chatting ({{ short(pro.aiTokens) }} tokens a day)</li>
            </ul>
          </div>
          <div class="card stack">
            <h3>Your payments</h3>
            @for (p of billing.payments(); track p.id) {
              <div class="hist">
                <div class="grow"><strong>{{ amt(p) }}</strong> · {{ dur(p.months) }} · {{ methodName(p.method) }}
                  <div class="text-sm muted">{{ p.createdAt | date: 'MMM d, y, h:mm a' }} · <span class="mono">{{ p.reference }}</span></div>
                  @if (p.status === 'rejected' && p.note) { <div class="text-sm bad-text">{{ p.note }}</div> }</div>
                <span class="badge" [class]="badgeClass(p)">{{ statusText(p) }}</span>
              </div>
            } @empty { <p class="text-sm muted">No payments yet.</p> }
          </div>
        </div>
      </div>

      @if (proofSrc(); as src) {
        <div class="viewer" (click)="proofSrc.set(null)" role="dialog" aria-label="Payment screenshot">
          <img [src]="src" alt="Payment screenshot" />
        </div>
      }
    </div>`,
  styles: `
    .main { grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); align-items: start; }
    @media (max-width: 960px) { .main { grid-template-columns: 1fr; } }
    .status { display: flex; gap: var(--sp-3); align-items: flex-start; }
    .status p { margin: 4px 0 0; }
    .status.ok { border-color: color-mix(in srgb, var(--c-success) 45%, var(--border)); } .status.ok > jb-icon { color: var(--c-success); }
    .status.bad { border-color: color-mix(in srgb, var(--c-danger) 45%, var(--border)); } .status.bad > jb-icon { color: var(--c-danger); }
    .status.wait { border-color: color-mix(in srgb, var(--c-warning) 45%, var(--border)); background: color-mix(in srgb, var(--c-warning) 6%, var(--surface)); }
    .status.wait strong { color: var(--c-warning); font-size: var(--fs-lg); }
    .facts { display: grid; grid-template-columns: auto 1fr; gap: 4px 16px; margin: var(--sp-3) 0; font-size: var(--fs-sm); }
    .facts dt { color: var(--text-muted); } .facts dd { margin: 0; }
    .spin { flex: none; width: 22px; height: 22px; border-radius: 50%; border: 3px solid var(--c-warning); border-right-color: transparent; animation: spin .9s linear infinite; margin-top: 2px; }
    .spin.sm { width: 14px; height: 14px; border-width: 2px; border-color: currentColor; border-right-color: transparent; margin: 0; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .grow { flex: 1; min-width: 0; }
    .note-card { display: flex; gap: 8px; align-items: center; }
    .step { display: flex; gap: 10px; align-items: center; margin: var(--sp-2) 0 0; font-size: var(--fs-md, 15px); }
    .step span { width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; font: 700 12px var(--font-mono); background: var(--c-primary); color: var(--c-on-primary); }
    .prices { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: var(--sp-2); }
    .price { position: relative; display: flex; flex-direction: column; gap: 2px; align-items: flex-start; padding: 12px 14px; border-radius: var(--r-md);
      border: 1px solid var(--border); background: var(--bg-elev); color: var(--text); cursor: pointer; text-align: left; }
    .price.on { border-color: var(--c-primary); box-shadow: 0 0 0 1px var(--c-primary) inset; background: color-mix(in srgb, var(--c-primary) 8%, var(--bg-elev)); }
    .price .dur { font-size: var(--fs-sm); color: var(--text-muted); }
    .price b { font: 700 20px var(--font-display); }
    .price small { color: var(--text-muted); }
    .price em { position: absolute; top: 8px; right: 8px; font: 600 10px var(--font-mono); font-style: normal; color: var(--c-success); }
    .tabs { display: flex; gap: var(--sp-2); flex-wrap: wrap; }
    .tabs button { padding: 8px 14px; border-radius: var(--r-md); border: 1px solid var(--border); background: var(--bg-elev); cursor: pointer; color: var(--text); }
    .tabs button.on { border-color: var(--c-primary); box-shadow: 0 0 0 1px var(--c-primary) inset; }
    .logo { font-weight: 700; }
    .logo.gcash { color: #3b82f6; } .logo.gotyme { color: #2dd4bf; }
    .payto { display: flex; gap: var(--sp-4); align-items: flex-start; padding: var(--sp-3); border-radius: var(--r-md); border: 1px solid var(--border); background: var(--bg-elev); flex-wrap: wrap; }
    .qr { width: 170px; height: 170px; object-fit: contain; border-radius: var(--r-md); background: #fff; padding: 6px; }
    .howto { margin: 0; padding-left: 18px; display: grid; gap: 4px; }
    .kv { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .kv span { color: var(--text-muted); font-size: var(--fs-sm); min-width: 110px; }
    .drop { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; min-height: 150px; padding: var(--sp-3);
      border: 2px dashed var(--border); border-radius: var(--r-md); cursor: pointer; text-align: center; color: var(--text-muted); }
    .drop:hover, .drop:focus-within { border-color: var(--c-primary); color: var(--text); }
    .drop input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
    .drop img { max-height: 260px; max-width: 100%; border-radius: var(--r-sm, 6px); }
    .drop.has { border-style: solid; }
    .err { display: flex; gap: 6px; align-items: center; color: var(--c-danger); font-size: var(--fs-sm); }
    .big { padding: 12px 18px; font-size: var(--fs-md, 15px); justify-content: center; }
    .perks { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
    .perks li { display: flex; gap: 8px; align-items: flex-start; } .perks jb-icon { color: var(--c-success); margin-top: 2px; }
    .hist { display: flex; gap: var(--sp-3); align-items: center; padding: 8px 0; border-bottom: 1px solid var(--border); font-size: var(--fs-sm); }
    .hist:last-child { border-bottom: 0; }
    .bad-text { color: var(--c-danger); }
    .badge.pending { color: var(--c-warning); } .badge.approved { color: var(--c-success); } .badge.rejected { color: var(--c-danger); }
    .viewer { position: fixed; inset: 0; z-index: 100; display: grid; place-items: center; background: rgba(0, 0, 0, .75); padding: 24px; cursor: zoom-out; }
    .viewer img { max-width: 100%; max-height: 100%; border-radius: var(--r-md); }
  `,
})
export class Upgrade implements OnInit {
  protected readonly store = inject(IotStore);
  protected readonly billing = inject(BillingService);
  private readonly api = inject(IOT_BACKEND);
  private readonly toast = inject(ToastService);

  protected readonly free = PLAN_LIMITS.free;
  protected readonly pro = PLAN_LIMITS.pro;
  protected readonly String = String;

  protected readonly months = signal(1);
  protected readonly methodId = signal<string | null>(null);
  protected readonly file = signal<File | null>(null);
  protected readonly preview = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly formError = signal<string | null>(null);
  protected readonly proofSrc = signal<string | null>(null);
  protected reference = '';

  protected readonly isPro = computed(() => this.store.plan()?.plan === 'pro');
  protected readonly prices = computed(() => [...(this.billing.settings()?.prices ?? [])].sort((a, b) => a.months - b.months));
  protected readonly methods = computed(() => (this.billing.settings()?.methods ?? []).filter((m) => m.enabled));
  protected readonly method = computed<PayMethod | null>(() => this.methods().find((m) => m.id === this.methodId()) ?? this.methods()[0] ?? null);
  protected readonly amount = computed(() => this.prices().find((p) => p.months === this.months())?.amount ?? 0);

  /** A payment reviewed in the last day that the user hasn't closed yet. */
  private readonly dismissed = signal<string[]>(JSON.parse(localStorage.getItem('jb.pay.seen') ?? '[]'));
  protected readonly justReviewed = computed(() => this.billing.payments().find((p) =>
    (p.status === 'approved' || p.status === 'rejected') && !this.dismissed().includes(p.id) && Date.now() - Date.parse(p.reviewedAt ?? p.createdAt) < 864e5) ?? null);

  constructor() {
    // Start on the cheapest option of the list once it has loaded.
    effect(() => { const p = this.prices(); if (p.length && !p.some((o) => o.months === this.months())) this.months.set(p[0].months); });
  }

  ngOnInit() {
    this.billing.loadSettings();
    this.billing.loadPayments();
    this.store.refreshPlan();
  }

  protected money(n: number) { return money(n, this.billing.settings()?.currency); }
  protected amt(p: Payment) { return money(p.amount, p.currency); }
  protected dur(m: number) { return monthsLabel(m); }
  protected short(n: number) { return shortNumber(n); }
  protected perMonth(amount: number, months: number) { return this.money(Math.round((amount / months) * 100) / 100); }
  protected save(o: { months: number; amount: number }) {
    const base = this.prices()[0];
    if (!base || o.months === base.months) return 0;
    const pct = Math.round((1 - o.amount / o.months / (base.amount / base.months)) * 100);
    return pct >= 3 ? pct : 0;
  }
  protected daysLeft(until: number) { return Math.max(0, Math.ceil((until - Date.now()) / 864e5)); }
  protected methodName(id: string) { return this.billing.settings()?.methods.find((m) => m.id === id)?.name ?? id; }
  protected statusText(p: Payment) { return { pending: 'Pending', approved: 'Approved', rejected: 'Not approved', cancelled: 'Cancelled' }[p.status]; }
  protected badgeClass(p: Payment) { return 'badge ' + p.status; }

  protected copy(text: string, what: string) { navigator.clipboard.writeText(text).then(() => this.toast.success(`${what} copied`)); }

  protected onFile(e: Event) {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) this.setFile(f);
  }
  protected onDrop(e: DragEvent) {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) this.setFile(f);
  }
  private setFile(f: File) {
    this.formError.set(null);
    if (!f.type.startsWith('image/')) { this.formError.set('Choose a picture (JPG or PNG) of your receipt.'); return; }
    if (f.size > 15_000_000) { this.formError.set('This picture is too big. Use a normal screenshot.'); return; }
    const old = this.preview();
    if (old) URL.revokeObjectURL(old);
    this.file.set(f);
    this.preview.set(URL.createObjectURL(f));
  }

  async pay() {
    const f = this.file(), m = this.method();
    if (!f || !m || this.busy()) return;
    this.formError.set(null);
    this.busy.set(true);
    try {
      const small = await shrinkImage(f);
      if (small.size > 5_000_000) throw new Error('The picture is still over 5 MB. Use a normal screenshot.');
      const proofPath = await this.api.uploadProof(small);
      const p = await this.api.submitPayment({ method: m.id, months: this.months(), reference: this.reference.trim(), proofPath });
      this.billing.upsert(p);
      this.file.set(null);
      this.preview.set(null);
      this.reference = '';
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      this.formError.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }

  async cancel(p: Payment) {
    if (!confirm('Cancel this payment? Only do this if you didn\'t pay or sent the wrong proof.')) return;
    this.busy.set(true);
    try { await this.api.cancelPayment(p.id); this.billing.upsert({ ...p, status: 'cancelled' }); }
    catch (e) { this.toast.error((e as Error).message); }
    finally { this.busy.set(false); }
  }

  async openProof(p: Payment) {
    try { this.proofSrc.set(await this.api.proofUrl(p.proofPath)); }
    catch (e) { this.toast.error((e as Error).message); }
  }

  protected dismiss(p: Payment) {
    const next = [...this.dismissed(), p.id].slice(-20);
    this.dismissed.set(next);
    localStorage.setItem('jb.pay.seen', JSON.stringify(next));
  }
}
