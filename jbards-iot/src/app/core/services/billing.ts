import { computed, inject, Injectable, signal } from '@angular/core';
import { IOT_BACKEND } from '../backend/backend';
import { BillingSettings, Payment } from '../models';
import { money } from '../plans';
import { IotStore } from './iot-store';
import { ToastService } from './toast';

/**
 * Paying for Pro: the price list, the user's payments, and the live status of a payment
 * that waits for review. For admins also the number of payments waiting.
 */
@Injectable({ providedIn: 'root' })
export class BillingService {
  private readonly api = inject(IOT_BACKEND);
  private readonly store = inject(IotStore);
  private readonly toast = inject(ToastService);

  readonly settings = signal<BillingSettings | null>(null);
  readonly payments = signal<Payment[]>([]);
  /** The payment waiting for review, if any. */
  readonly pending = computed(() => this.payments().find((p) => p.status === 'pending') ?? null);
  /** Admins: payments waiting for review (all users). */
  readonly adminPending = signal(0);
  /** Admins: bumps on every payment change, so the Admin page can reload. */
  readonly adminTick = signal(0);
  readonly error = signal<string | null>(null);

  private stopWatch?: () => void;
  private me?: string;

  /** Called once the user is signed in (shell). */
  start(userId: string) {
    if (this.me === userId && this.stopWatch) return;
    this.stop();
    this.me = userId;
    this.loadPayments();
    this.stopWatch = this.api.watchPayments((p) => this.onChange(p));
  }
  stop() {
    this.stopWatch?.();
    this.stopWatch = undefined;
    this.me = undefined;
    this.payments.set([]);
    this.adminPending.set(0);
  }

  async loadSettings() {
    try { this.settings.set(await this.api.getBilling()); this.error.set(null); }
    catch (e) { this.error.set((e as Error).message); }
  }
  async loadPayments() {
    try { this.payments.set(await this.api.myPayments()); } catch { /* the server may not have payments yet */ }
  }
  async refreshAdminPending() {
    try { this.adminPending.set((await this.api.adminPayments('pending')).length); } catch { /* not an admin, or no update yet */ }
  }

  upsert(p: Payment) {
    this.payments.update((l) => [p, ...l.filter((x) => x.id !== p.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }

  private onChange(p: Payment) {
    if (this.store.plan()?.isAdmin) {
      this.adminTick.update((n) => n + 1);
      const before = this.adminPending();
      this.refreshAdminPending().then(() => {
        if (p.status === 'pending' && p.ownerId !== this.me && this.adminPending() > before) {
          this.toast.show('info', 'New payment to review', `${money(p.amount, p.currency)} by ${p.method.toUpperCase()}. Open Admin → Payments.`, 8000);
        }
      });
    }
    if (p.ownerId !== this.me) return;
    const old = this.payments().find((x) => x.id === p.id);
    this.upsert(p);
    if (old?.status === 'pending' && p.status === 'approved') {
      this.toast.success('Payment approved', 'You are on Pro now. Thank you!');
      this.store.refreshPlan();
    } else if (old?.status === 'pending' && p.status === 'rejected') {
      this.toast.error('Payment not approved', p.note ?? 'Open Upgrade to see why.');
    }
  }
}
