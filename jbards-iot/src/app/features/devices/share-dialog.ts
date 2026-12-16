import { ChangeDetectionStrategy, Component, inject, input, output, signal, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Device, DeviceShare, ShareRole } from '../../core/models';
import { IotStore } from '../../core/services/iot-store';
import { ToastService } from '../../core/services/toast';
import { Icon } from '../../shared/icon';

/** Owner's dialog: share a device with people by email, as viewer or editor. */
@Component({
  selector: 'jb-share-dialog',
  imports: [FormsModule, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="modal-backdrop" (click)="closed.emit()">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="share-title" (click)="$event.stopPropagation()">
        <header>
          <div>
            <div class="eyebrow">Share</div>
            <h2 id="share-title">{{ device().name }}</h2>
          </div>
          <button class="btn ghost icon" (click)="closed.emit()" aria-label="Close"><jb-icon name="x" /></button>
        </header>

        <form class="add" (ngSubmit)="add()">
          <input class="input" type="email" name="email" [(ngModel)]="email" placeholder="name@example.com" aria-label="Email" required autocomplete="off" />
          <select class="input role" name="role" [(ngModel)]="role" aria-label="Access">
            <option value="viewer">Viewer</option>
            <option value="editor">Editor</option>
          </select>
          <button class="btn primary" [disabled]="busy() || !email.trim()">Share</button>
        </form>
        <ul class="roles text-sm muted">
          <li><b>Viewer:</b> sees the dashboard, history, events and photos.</li>
          <li><b>Editor:</b> can also switch, slide and press (control the device).</li>
          <li>Only you can rename, delete or rewire it, and nobody else sees its token or keys.</li>
        </ul>

        <div class="label">People with access</div>
        @if (loading()) {
          <div class="skeleton" style="height:44px"></div>
        } @else {
          <div class="list">
            @for (s of shares(); track s.id) {
              <div class="person">
                <span class="avatar">{{ s.email[0].toUpperCase() }}</span>
                <span class="truncate grow">{{ s.email }}</span>
                <select class="input sm" [ngModel]="s.role" (ngModelChange)="setRole(s, $event)" [attr.aria-label]="'Access for ' + s.email">
                  <option value="viewer">Viewer</option>
                  <option value="editor">Editor</option>
                </select>
                <button class="btn ghost sm icon" (click)="remove(s)" [attr.aria-label]="'Remove ' + s.email"><jb-icon name="trash" [size]="14" /></button>
              </div>
            } @empty {
              <p class="muted text-sm">Only you. Add someone above.</p>
            }
          </div>
        }
        <p class="text-xs faint mt-4">They sign in with that email (it must be verified). Free shares a device with 3 people, Pro with 25.</p>
      </div>
    </div>`,
  styles: [`
    .add { display: flex; gap: var(--sp-2); }
    .add .input { flex: 1; }
    .add .role { flex: 0 0 120px; }
    .roles { margin: var(--sp-3) 0 var(--sp-5); padding-left: var(--sp-5); display: grid; gap: 2px; }
    .list { display: grid; gap: var(--sp-2); margin-top: var(--sp-2); }
    .person { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-2) var(--sp-3); border: 1px solid var(--border); border-radius: var(--r-md); }
    .person .grow { flex: 1; }
    .person .input.sm { width: 110px; height: 32px; }
    .avatar { width: 28px; height: 28px; border-radius: var(--radius-md); display: grid; place-items: center; background: var(--c-primary); color: var(--c-on-primary); font-weight: 700; font-size: 12px; flex: none; }
    @media (max-width: 520px) { .add { flex-wrap: wrap; } .add .role { flex: 1; } }
  `],
})
export class ShareDialog implements OnInit {
  readonly device = input.required<Device>();
  readonly closed = output<void>();
  private readonly store = inject(IotStore);
  private readonly toast = inject(ToastService);

  protected email = '';
  protected role: ShareRole = 'viewer';
  protected readonly shares = signal<DeviceShare[]>([]);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);

  async ngOnInit() {
    try { this.shares.set(await this.store.listShares(this.device().id)); }
    catch (e) { this.toast.error('Could not load sharing', (e as Error).message); }
    finally { this.loading.set(false); }
  }

  protected async add() {
    const email = this.email.trim();
    if (!email) return;
    this.busy.set(true);
    try {
      const s = await this.store.shareDevice(this.device().id, email, this.role);
      this.shares.update((l) => [...l, s]);
      this.email = '';
    } catch (e) {
      this.toast.error('Could not share', (e as Error).message);
    } finally { this.busy.set(false); }
  }
  protected async setRole(s: DeviceShare, role: ShareRole) {
    try {
      await this.store.updateShare(s.id, role);
      this.shares.update((l) => l.map((x) => (x.id === s.id ? { ...x, role } : x)));
    } catch (e) { this.toast.error('Could not change access', (e as Error).message); }
  }
  protected async remove(s: DeviceShare) {
    if (!confirm(`Stop sharing with ${s.email}?`)) return;
    try {
      await this.store.removeShare(s.id);
      this.shares.update((l) => l.filter((x) => x.id !== s.id));
    } catch (e) { this.toast.error('Could not remove', (e as Error).message); }
  }
}
