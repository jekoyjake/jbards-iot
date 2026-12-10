import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { shortNumber } from '../core/plans';

/** "AI today ████░░ 40% · 4M of 10M tokens · resets 8:00 AM" */
@Component({
  selector: 'jb-usage-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="head"><span class="lbl">{{ label() }}</span><span class="pct mono" [class.warn]="pct() >= 80" [class.full]="pct() >= 100">{{ pct() }}%</span></div>
    <div class="bar" role="progressbar" [attr.aria-valuenow]="pct()" aria-valuemin="0" aria-valuemax="100" [attr.aria-label]="label()">
      <i [style.width.%]="pct()" [class.warn]="pct() >= 80" [class.full]="pct() >= 100"></i>
    </div>
    <div class="sub text-sm muted">{{ short(used()) }} of {{ short(limit()) }} {{ unit() }}@if (note()) { · {{ note() }} }</div>`,
  styles: `
    :host { display: block; }
    .head { display: flex; justify-content: space-between; align-items: baseline; font-size: 13px; margin-bottom: 5px; }
    .lbl { font-weight: 600; }
    .pct { font-size: 12px; color: var(--text-muted); }
    .bar { height: 8px; border-radius: 999px; background: var(--surface-2, color-mix(in srgb, var(--text) 8%, transparent)); overflow: hidden; }
    .bar i { display: block; height: 100%; border-radius: inherit; background: var(--c-primary); transition: width .4s ease; }
    .warn { color: var(--c-warning) !important; }
    .bar i.warn { background: var(--c-warning); }
    .full { color: var(--c-danger) !important; }
    .bar i.full { background: var(--c-danger); }
    .sub { margin-top: 4px; }
  `,
})
export class UsageBar {
  readonly label = input.required<string>();
  readonly used = input.required<number>();
  readonly limit = input.required<number>();
  readonly unit = input('');
  readonly note = input('');
  protected readonly pct = computed(() => this.limit() > 0 ? Math.min(100, Math.round((this.used() / this.limit()) * 100)) : 0);
  protected short(n: number) { return shortNumber(n); }
}
