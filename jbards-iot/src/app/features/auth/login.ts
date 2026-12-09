import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IOT_BACKEND } from '../../core/backend/backend';
import { AuthService } from '../../core/services/auth';
import { Icon } from '../../shared/icon';

@Component({
  selector: 'jb-login',
  imports: [FormsModule, Icon, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap">
      <section class="hero" aria-hidden="true">
        <div class="brand"><img src="logo.svg" alt="" width="44" height="44" /><span>JBards <b>IoT</b></span></div>
        <div class="orbit">
          <div class="ring r1"></div><div class="ring r2"></div><div class="ring r3"></div>
          <div class="core"><jb-icon name="cpu" [size]="40" [stroke]="1.4" /></div>
          @for (n of nodes; track n.icon) {
            <div class="node" [style.--a]="n.a + 'deg'" [style.--r]="n.r + 'px'"><jb-icon [name]="n.icon" [size]="18" /></div>
          }
        </div>
        <h1>Build, connect and control <span class="gradient-text">anything</span>.</h1>
        <ul>
          <li><jb-icon name="zap" /> Live dashboards for your ESP32, ESP8266 and Pico W</li>
          <li><jb-icon name="key" /> One App ID + App Key per project — boards add themselves</li>
          <li><jb-icon name="workflow" /> Automations that keep running when your browser is closed</li>
        </ul>
      </section>

      <section class="panel">
        @if (mode() === 'sent') {
          <div class="card hud sent" role="status">
            <span class="mail"><jb-icon name="check" [size]="28" /></span>
            <h2>Check your email</h2>
            <p class="muted">We sent a link to <b>{{ email }}</b>. {{ sentFor() === 'up' ? 'Click it to activate your account, then come back and sign in.' : 'Click it to choose a new password.' }}</p>
            <p class="text-sm faint">Nothing there after a minute? Look in your spam folder.</p>
            <button class="btn block" type="button" (click)="mode.set('in')"><jb-icon name="arrowLeft" [size]="16" /> Back to sign in</button>
          </div>
        } @else {
        <form class="card hud" (ngSubmit)="submit()" #f="ngForm">
          <span class="eyebrow">{{ mode() === 'in' ? 'Welcome back' : mode() === 'up' ? 'Free account' : 'Forgot password' }}</span>
          <h2>{{ mode() === 'in' ? 'Sign in to JBards IoT' : mode() === 'up' ? 'Create your account' : 'Reset your password' }}</h2>

          @if (mode() !== 'forgot') {
            <div class="tabs" role="tablist">
              <button type="button" role="tab" class="tab" [class.active]="mode() === 'in'" [attr.aria-selected]="mode() === 'in'" (click)="switchMode('in')">Sign in</button>
              <button type="button" role="tab" class="tab" [class.active]="mode() === 'up'" [attr.aria-selected]="mode() === 'up'" (click)="switchMode('up')">Create account</button>
            </div>
          } @else {
            <p class="text-sm muted">Enter the email you signed up with and we\u2019ll send you a reset link.</p>
          }

          @if (mode() === 'up') {
            <div class="field"><label for="name">Your name</label>
              <input id="name" class="input" name="name" [(ngModel)]="name" autocomplete="name" required placeholder="e.g. Maria" /></div>
          }
          <div class="field"><label for="email">Email</label>
            <input id="email" class="input" type="email" name="email" [(ngModel)]="email" autocomplete="email" required email placeholder="you@example.com" /></div>
          @if (mode() !== 'forgot') {
            <div class="field">
              <div class="row"><label for="pw" class="label spacer">Password</label>
                @if (mode() === 'in') { <button type="button" class="link text-xs" (click)="switchMode('forgot')">Forgot password?</button> }</div>
              <div class="input-group">
                <input id="pw" class="input" [type]="showPw() ? 'text' : 'password'" name="pw" [(ngModel)]="password" minlength="6" required
                       [attr.autocomplete]="mode() === 'in' ? 'current-password' : 'new-password'" />
                <button type="button" class="btn icon" (click)="showPw.set(!showPw())" [attr.aria-label]="showPw() ? 'Hide password' : 'Show password'"><jb-icon name="eye" /></button>
              </div>
              @if (mode() === 'up') { <span class="hint">At least 6 characters.</span> }
            </div>
          }

          @if (error()) { <div class="err" role="alert"><jb-icon name="alert" [size]="16" /> {{ error() }}</div> }

          <button class="btn primary block" type="submit" [disabled]="busy() || f.invalid">
            {{ busy() ? 'Please wait…' : mode() === 'in' ? 'Sign in' : mode() === 'up' ? 'Create my account' : 'Send reset link' }} <jb-icon name="arrowRight" [size]="16" />
          </button>
          @if (mode() === 'forgot') { <button type="button" class="btn ghost block" (click)="switchMode('in')">Back to sign in</button> }

          @if (isDemo) {
            <div class="demo">
              <jb-icon name="sparkles" [size]="16" />
              <p><b>Demo mode.</b> No server is connected, so devices are simulated in your browser. Any email works.
                <a routerLink="/login" (click)="quickDemo($event)">Enter the demo now →</a></p>
            </div>
          }
        </form>
        }
        <p class="foot faint text-xs">JBards IoT · v1.1</p>
      </section>
    </div>`,
  styleUrl: './login.scss',
})
export class Login {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly isDemo = inject(IOT_BACKEND).mode === 'demo';

  protected readonly mode = signal<'in' | 'up' | 'forgot' | 'sent'>('in');
  protected readonly sentFor = signal<'up' | 'forgot'>('up');
  protected readonly showPw = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected email = this.isDemo ? 'operator@jbards.io' : '';
  protected password = this.isDemo ? 'demo1234' : '';
  protected name = '';

  protected readonly nodes = [
    { icon: 'thermo', a: 0, r: 150 }, { icon: 'droplet', a: 72, r: 150 }, { icon: 'bolt', a: 144, r: 150 },
    { icon: 'wifi', a: 216, r: 150 }, { icon: 'bulb', a: 288, r: 150 }, { icon: 'shield', a: 36, r: 100 }, { icon: 'activity', a: 200, r: 100 },
  ];

  async submit() {
    this.busy.set(true);
    this.error.set('');
    try {
      const m = this.mode();
      if (m === 'forgot') {
        await this.auth.sendPasswordReset(this.email.trim());
        this.sentFor.set('forgot'); this.mode.set('sent');
        return;
      }
      if (m === 'in') await this.auth.signIn(this.email.trim(), this.password);
      else if (!(await this.auth.signUp(this.email.trim(), this.password, this.name.trim()))) {
        this.sentFor.set('up'); this.mode.set('sent');
        return;
      }
      this.router.navigateByUrl('/');
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
  switchMode(m: 'in' | 'up' | 'forgot') { this.mode.set(m); this.error.set(''); }
  quickDemo(e: Event) { e.preventDefault(); this.mode.set('in'); this.submit(); }
}
