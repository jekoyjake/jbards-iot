import { Injectable, effect, signal } from '@angular/core';

export type Theme = 'dark' | 'light';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly theme = signal<Theme>((localStorage.getItem('jb.theme') as Theme) || 'dark');

  constructor() {
    effect(() => {
      const t = this.theme();
      document.documentElement.dataset['theme'] = t;
      document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'dark' ? '#05070d' : '#eef3fb');
      localStorage.setItem('jb.theme', t);
    });
  }
  toggle() { this.theme.update((t) => (t === 'dark' ? 'light' : 'dark')); }
}
