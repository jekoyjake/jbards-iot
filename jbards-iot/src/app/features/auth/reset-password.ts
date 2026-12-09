import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/services/auth';
import { ToastService } from '../../core/services/toast';
import { Icon } from '../../shared/icon';

/** Landing page of the "reset password" email link (the link signs the user in for this one step). */
@Component({
  selector: 'jb-reset-password',
  imports: [FormsModule, Icon, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="center">
      <form class="card hud" (ngSubmit)="save()" #f="ngForm">
        <div class="brand"><img src="logo.svg" alt="" width="32" height="32" /><span>JBards <b>IoT</b></span></div>
        @if (auth.isAuthed()) {
          <span class="eyebrow">Almost done</span>
          <h2>Choose a new password</h2>
          <div class="field"><label for="pw">New password</label>
            <input id="pw" class="input" type="password" name="pw" [(ngModel)]="password" minlength="6" required autocomplete="new-password" />
            <span class="hint">At least 6 characters.</span></div>
          <div class="field"><label for="pw2">Type it again</label>
            <input id="pw2" class="input" type="password" name="pw2" [(ngModel)]="confirm" required autocomplete="new-password" /></div>
          @if (error()) { <div class="err" role="alert"><jb-icon name="alert" [size]="16" /> {{ error() }}</div> }
          <button class="btn primary block" [disabled]="busy() || f.invalid">{{ busy() ? 'Saving…' : 'Save new password' }}</button>
        } @else {
          <h2>This link has expired</h2>
          <p class="muted">Reset links work once and only for a short time. Ask for a new one from the sign-in page.</p>
          <a class="btn primary block" routerLink="/login">Back to sign in</a>
        }
      </form>
    </div>`,
  styles: `
    .center { min-height: 100vh; display: grid; place-items: center; padding: var(--sp-6); }
    form { width: min(420px, 100%); display: flex; flex-direction: column; gap: var(--sp-4); padding: var(--sp-8); }
    .brand { display: flex; align-items: center; gap: var(--sp-2); font: 600 var(--fs-lg) var(--font-display); }
    .brand b { color: var(--c-primary); }
    h2, p { margin: 0; }
    .err { display: flex; gap: var(--sp-2); align-items: center; padding: var(--sp-3); border-radius: var(--r-md); background: rgba(248, 113, 113, .1); color: var(--c-danger); font-size: var(--fs-sm); }
  `,
})
export class ResetPassword {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected password = '';
  protected confirm = '';

  constructor() { this.auth.restore(); }

  async save() {
    if (this.password !== this.confirm) { this.error.set('The two passwords are different.'); return; }
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.updatePassword(this.password);
      this.toast.success('Password changed');
      this.router.navigateByUrl('/');
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
}
