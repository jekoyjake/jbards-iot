import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { IotStore } from '../../core/services/iot-store';
import { Icon } from '../../shared/icon';

@Component({
  selector: 'jb-template-list',
  imports: [RouterLink, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <div class="page-header">
        <div><div class="eyebrow">Your work</div><h1>Projects</h1><p>A project holds the dashboard and data for one kind of gadget. Every board you flash with its App ID and App Key joins it automatically.</p></div>
        <button class="btn primary" (click)="create()"><jb-icon name="plus" /> New project</button>
      </div>
      <div class="grid grid-auto">
        @for (t of store.ownTemplates(); track t.id) {
          <a class="card hud interactive tpl" [routerLink]="['/templates', t.id]" [style.--c]="t.color">
            <div class="row">
              <span class="ico"><jb-icon [name]="t.icon" [size]="22" /></span>
              <div class="stack" style="gap:0;min-width:0"><h3 class="truncate">{{ t.name }}</h3><span class="text-xs faint">{{ t.hardware }} · {{ t.connection }}</span></div>
            </div>
            <p class="muted text-sm desc">{{ t.description || 'No description' }}</p>
            <div class="mini" aria-hidden="true">
              @for (w of t.widgets; track w.id) {
                <i [style.grid-column]="(w.x + 1) + ' / span ' + w.w" [style.grid-row]="(w.y + 1) + ' / span ' + w.h"></i>
              }
            </div>
            <div class="appid"><jb-icon name="key" [size]="13" /> <span class="mono">{{ t.appId || '—' }}</span></div>
            <div class="stats">
              <div><b>{{ t.datastreams.length }}</b><small>datastreams</small></div>
              <div><b>{{ t.widgets.length }}</b><small>widgets</small></div>
              <div><b>{{ deviceCount(t.id) }}</b><small>devices</small></div>
            </div>
          </a>
        }
        <button class="card new" (click)="create()"><jb-icon name="plus" [size]="28" /><strong>Create project</strong><span class="text-sm muted">Get an App ID and App Key for your boards</span></button>
      </div>
    </div>`,
  styles: `
    .tpl { display: flex; flex-direction: column; gap: var(--sp-4); color: var(--text); text-decoration: none !important; }
    .tpl.card.hud::before, .tpl.card.hud::after { border-color: var(--c); }
    .ico { width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center; color: var(--c); background: color-mix(in srgb, var(--c) 14%, transparent); flex: none; }
    .desc { min-height: 2.6em; }
    .mini { display: grid; grid-template-columns: repeat(12, 1fr); grid-auto-rows: 8px; gap: 3px; padding: 10px; border-radius: 10px; background: var(--bg-elev); border: 1px solid var(--border); min-height: 70px; }
    .mini i { border-radius: 3px; background: color-mix(in srgb, var(--c) 30%, transparent); border: 1px solid color-mix(in srgb, var(--c) 45%, transparent); }
    .stats { display: grid; grid-template-columns: repeat(3, 1fr); border-top: 1px solid var(--border); padding-top: var(--sp-3); }
    .stats b { font: 600 var(--fs-xl) var(--font-display); display: block; }
    .stats small { font: 500 10px var(--font-mono); text-transform: uppercase; letter-spacing: .1em; color: var(--text-faint); }
    .appid { display: flex; align-items: center; gap: 6px; font-size: var(--fs-sm); color: var(--text-muted); }
    .appid jb-icon { color: var(--c); }
    .new { display: grid; place-items: center; align-content: center; gap: 8px; min-height: 280px; border-style: dashed; cursor: pointer; color: var(--text); font: inherit; }
    .new:hover { border-color: var(--c-primary); color: var(--c-primary); }
  `,
})
export class TemplateList {
  protected readonly store = inject(IotStore);
  private readonly router = inject(Router);
  protected deviceCount(id: string) { return this.store.devices().filter((d) => d.templateId === id).length; }
  protected async create() {
    const t = await this.store.saveTemplate(this.store.newTemplate());
    if (t) this.router.navigate(['/templates', t.id]);
  }
}
