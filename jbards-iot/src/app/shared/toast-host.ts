import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastService } from '../core/services/toast';
import { Icon } from './icon';

@Component({
  selector: 'jb-toast-host',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="host" role="region" aria-live="polite" aria-label="Notifications">
      @for (t of toasts.toasts(); track t.id) {
        <div class="toast" [class]="t.kind" role="status">
          <jb-icon [name]="icon(t.kind)" [size]="18" />
          <div class="body">
            <strong>{{ t.title }}</strong>
            @if (t.message) { <span>{{ t.message }}</span> }
          </div>
          <button class="btn ghost sm icon" (click)="toasts.dismiss(t.id)" aria-label="Dismiss"><jb-icon name="x" [size]="14" /></button>
        </div>
      }
    </div>`,
  styles: `
    .host { position: fixed; right: 20px; bottom: 20px; display: flex; flex-direction: column; gap: 10px; z-index: 200; width: min(380px, calc(100vw - 40px)); }
    .toast { display: flex; gap: 12px; align-items: flex-start; padding: 12px 12px 12px 14px; border-radius: var(--r-md);
      background: var(--surface-strong); border: 1px solid var(--border-strong); box-shadow: var(--shadow-2);
      backdrop-filter: blur(12px); animation: pop var(--dur-med) var(--ease-out); border-left: 3px solid var(--_c); color: var(--text); }
    .toast jb-icon { color: var(--_c); margin-top: 1px; }
    .body { flex: 1; display: flex; flex-direction: column; gap: 2px; font-size: var(--fs-sm); }
    .body span { color: var(--text-muted); }
    .success { --_c: var(--c-success); } .error { --_c: var(--c-danger); }
    .warning { --_c: var(--c-warning); } .info { --_c: var(--c-info); }
  `,
})
export class ToastHost {
  protected readonly toasts = inject(ToastService);
  protected icon(k: string) { return k === 'success' ? 'check' : k === 'info' ? 'info' : 'alert'; }
}
