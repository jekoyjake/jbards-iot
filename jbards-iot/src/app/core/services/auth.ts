import { Injectable, computed, inject, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { IOT_BACKEND } from '../backend/backend';
import { UserProfile } from '../models';
import { IotStore } from './iot-store';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(IOT_BACKEND);
  private readonly store = inject(IotStore);
  private readonly router = inject(Router);

  readonly user = signal<UserProfile | null>(null);
  readonly ready = signal(false);
  readonly isAuthed = computed(() => !!this.user());
  private boot?: Promise<void>;

  /** Resolves once the persisted session (if any) is restored. */
  restore(): Promise<void> {
    this.boot ??= (async () => {
      this.user.set(await this.api.currentUser());
      this.api.onAuthChange((u) => {
        this.user.set(u);
        if (!u) { this.store.reset(); this.router.navigateByUrl('/login'); }
      });
      this.ready.set(true);
    })();
    return this.boot;
  }

  async signIn(email: string, password: string) { this.user.set(await this.api.signIn(email, password)); }
  /** Returns false when the user must click the confirmation email before signing in. */
  async signUp(email: string, password: string, name: string): Promise<boolean> {
    const u = await this.api.signUp(email, password, name);
    this.user.set(u);
    return !!u;
  }
  sendPasswordReset(email: string) { return this.api.sendPasswordReset(email); }
  updatePassword(password: string) { return this.api.updatePassword(password); }
  async signOut() {
    await this.api.signOut();
    this.user.set(null);
    this.store.reset();
    this.router.navigateByUrl('/login');
  }
}

// inject() must run before the first await (injection context ends there).
export const authGuard: CanActivateFn = async () => {
  const auth = inject(AuthService), router = inject(Router);
  await auth.restore();
  return auth.isAuthed() ? true : router.parseUrl('/login');
};

export const guestGuard: CanActivateFn = async () => {
  const auth = inject(AuthService), router = inject(Router);
  await auth.restore();
  return auth.isAuthed() ? router.parseUrl('/') : true;
};
