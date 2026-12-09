import { Injectable, signal } from '@angular/core';

export type ToastKind = 'success' | 'error' | 'warning' | 'info';
export interface Toast { id: number; kind: ToastKind; title: string; message?: string; }

@Injectable({ providedIn: 'root' })
export class ToastService {
  readonly toasts = signal<Toast[]>([]);
  private seq = 0;

  show(kind: ToastKind, title: string, message?: string, ms = 4500) {
    const t: Toast = { id: ++this.seq, kind, title, message };
    this.toasts.update((l) => [...l.slice(-3), t]);
    setTimeout(() => this.dismiss(t.id), ms);
  }
  success(title: string, message?: string) { this.show('success', title, message, 2500); }
  error(title: string, message?: string) { this.show('error', title, message, 7000); }
  dismiss(id: number) { this.toasts.update((l) => l.filter((t) => t.id !== id)); }
}
