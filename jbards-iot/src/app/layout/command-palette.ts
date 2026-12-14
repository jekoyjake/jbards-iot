import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, output, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { IotStore } from '../core/services/iot-store';
import { ThemeService } from '../core/services/theme';
import { Icon } from '../shared/icon';

interface Cmd { label: string; hint: string; icon: string; run: () => void; }

@Component({
  selector: 'jb-command-palette',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="modal-backdrop" (click)="closed.emit()">
      <div class="palette" role="dialog" aria-modal="true" aria-label="Command palette" (click)="$event.stopPropagation()">
        <div class="in">
          <jb-icon name="search" />
          <input #q [value]="query()" (input)="query.set(q.value); active.set(0)" (keydown)="key($event)"
                 placeholder="Type a command or search…" aria-label="Search" role="combobox" aria-controls="cmd-list" [attr.aria-activedescendant]="'cmd-' + active()" />
          <kbd>Esc</kbd>
        </div>
        <ul id="cmd-list" role="listbox">
          @for (c of results(); track c.label; let i = $index) {
            <li [id]="'cmd-' + i" role="option" [attr.aria-selected]="i === active()" [class.on]="i === active()"
                (mouseenter)="active.set(i)" (click)="exec(c)">
              <jb-icon [name]="c.icon" [size]="16" /> <span>{{ c.label }}</span> <small>{{ c.hint }}</small>
            </li>
          } @empty { <li class="none">No matches</li> }
        </ul>
      </div>
    </div>`,
  styles: `
    .modal-backdrop { place-items: start center; padding-top: 12vh; }
    .palette { width: min(620px, 94vw); background: var(--surface-strong); border: 1px solid var(--border-strong); border-radius: var(--r-xl);
      box-shadow: var(--shadow-2); overflow: hidden; animation: pop var(--dur-med) var(--ease-out); }
    .in { display: flex; align-items: center; gap: 12px; padding: 16px 18px; border-bottom: 1px solid var(--border); color: var(--c-primary); }
    input { flex: 1; background: none; border: none; outline: none; color: var(--text); font: 500 var(--fs-lg) var(--font-body); }
    ul { list-style: none; margin: 0; padding: 8px; max-height: 50vh; overflow: auto; }
    li { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: var(--r-md); cursor: pointer; color: var(--text-muted); }
    li.on { background: var(--surface-hover); color: var(--text); box-shadow: inset 2px 0 0 var(--c-primary); }
    li span { flex: 1; } li small { font: 11px var(--font-mono); color: var(--text-faint); }
    .none { justify-content: center; cursor: default; }
  `,
})
export class CommandPalette {
  readonly closed = output<void>();
  private readonly router = inject(Router);
  private readonly store = inject(IotStore);
  private readonly theme = inject(ThemeService);
  private readonly input = viewChild.required<ElementRef<HTMLInputElement>>('q');

  protected readonly query = signal('');
  protected readonly active = signal(0);

  constructor() { afterNextRender(() => this.input().nativeElement.focus()); }

  private readonly all = computed<Cmd[]>(() => {
    const go = (url: string) => () => this.router.navigateByUrl(url);
    return [
      { label: 'Overview', hint: 'Alt+1', icon: 'grid', run: go('/') },
      { label: 'Devices', hint: 'Alt+2', icon: 'chip', run: go('/devices') },
      { label: 'Events & alerts', hint: 'Alt+3', icon: 'bell', run: go('/events') },
      { label: 'Projects', hint: 'Alt+4', icon: 'layers', run: go('/templates') },
      { label: 'Automations', hint: 'Alt+5', icon: 'workflow', run: go('/automations') },
      { label: 'Developer API', hint: 'REST, MQTT, webhooks', icon: 'code', run: go('/developer') },
      { label: 'Settings', hint: 'Alt+6', icon: 'settings', run: go('/settings') },
      { label: 'New device', hint: 'action', icon: 'plus', run: go('/devices?new=1') },
      { label: 'Toggle theme', hint: 'action', icon: 'moon', run: () => this.theme.toggle() },
      ...this.store.devices().map((d) => ({ label: d.name, hint: 'device · ' + d.status, icon: 'cpu', run: go('/devices/' + d.id) })),
      ...this.store.ownTemplates().map((t) => ({ label: t.name, hint: 'project', icon: 'layers', run: go('/templates/' + t.id) })),
    ];
  });

  protected readonly results = computed(() => {
    const q = this.query().trim().toLowerCase();
    return (q ? this.all().filter((c) => (c.label + ' ' + c.hint).toLowerCase().includes(q)) : this.all()).slice(0, 12);
  });

  protected key(e: KeyboardEvent) {
    const n = this.results().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.active.update((i) => (i + 1) % Math.max(n, 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.active.update((i) => (i - 1 + n) % Math.max(n, 1)); }
    else if (e.key === 'Enter') { const c = this.results()[this.active()]; if (c) this.exec(c); }
  }
  protected exec(c: Cmd) { c.run(); this.closed.emit(); }
}
