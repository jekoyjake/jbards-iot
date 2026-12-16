import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IOT_BACKEND } from '../../core/backend/backend';
import { DemoBackend } from '../../core/backend/demo-backend';
import { Device, HARDWARE, generateToken } from '../../core/models';
import { IotStore } from '../../core/services/iot-store';
import { Icon } from '../../shared/icon';
import { ConnectPanel } from './connect-panel';

/**
 * "Add device" for non-developers:
 *   1. pick (or create) a project,
 *   2. copy the ready-made code with the project's App ID + App Key and upload it,
 *   3. the dialog waits and opens the board as soon as it registers itself.
 */
@Component({
  selector: 'jb-provision-dialog',
  imports: [FormsModule, Icon, ConnectPanel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'closed.emit(null)' },
  template: `
    <div class="modal-backdrop" (click)="closed.emit(null)">
      <div class="modal" [class.wide]="step() === 'flash'" role="dialog" aria-modal="true" aria-labelledby="pv-title" (click)="$event.stopPropagation()">
        <header><div><div class="eyebrow">Step {{ step() === 'pick' ? 1 : 2 }} of 2</div>
          <h2 id="pv-title">{{ step() === 'pick' ? 'Which project is this board for?' : 'Upload the code to your board' }}</h2></div>
          <button type="button" class="btn ghost icon" (click)="closed.emit(null)" aria-label="Close"><jb-icon name="x" /></button></header>

        @if (step() === 'pick') {
          <div class="stack" style="gap:var(--sp-4)">
            <div class="tpls" role="radiogroup" aria-label="Project">
              @for (t of store.ownTemplates(); track t.id) {
                <button type="button" role="radio" class="tpl" [class.on]="templateId() === t.id" [attr.aria-checked]="templateId() === t.id"
                        (click)="templateId.set(t.id)" [style.--c]="t.color">
                  <jb-icon [name]="t.icon" /><div><strong>{{ t.name }}</strong><small>{{ t.hardware }} · {{ countFor(t.id) }} board{{ countFor(t.id) === 1 ? '' : 's' }}</small></div>
                </button>
              }
              <button type="button" role="radio" class="tpl" [class.on]="templateId() === NEW" [attr.aria-checked]="templateId() === NEW"
                      (click)="templateId.set(NEW)" style="--c: var(--c-primary)">
                <jb-icon name="plus" /><div><strong>New project</strong><small>Get a fresh App ID and App Key</small></div>
              </button>
            </div>
            @if (templateId() === NEW) {
              <div class="grid grid-2">
                <div class="field"><label for="pn">Project name</label>
                  <input id="pn" class="input" [(ngModel)]="projectName" maxlength="80" placeholder="e.g. Kitchen sensors" /></div>
                <div class="field"><label for="hw">Board</label>
                  <select id="hw" class="input" [(ngModel)]="hardware">@for (h of hardwareList; track h) { <option>{{ h }}</option> }</select></div>
              </div>
            }
          </div>
          <footer>
            <button type="button" class="btn ghost" (click)="closed.emit(null)">Cancel</button>
            <button class="btn primary" (click)="next()" [disabled]="!templateId() || busy() || (templateId() === NEW && !projectName.trim())">
              {{ busy() ? 'Creating…' : 'Next' }} <jb-icon name="arrowRight" [size]="16" /></button>
          </footer>
        } @else if (chosen(); as t) {
          <div class="wait" role="status" aria-live="polite">
            <span class="radar"><i></i><jb-icon name="wifi" [size]="18" /></span>
            <div><strong>Waiting for your board…</strong>
              <p class="text-sm muted">Keep this window open. It opens the board as soon as it connects.</p></div>
          </div>
          <jb-connect-panel [template]="t" [allowRotate]="false" [compact]="true" />
          <footer>
            <details class="manual">
              <summary class="text-sm muted">No board yet?</summary>
              <div class="row" style="margin-top:var(--sp-2)">
                <input class="input" [(ngModel)]="manualName" placeholder="Name, e.g. Garage" aria-label="Device name" maxlength="80" />
                <button class="btn" (click)="createManual()" [disabled]="!manualName.trim() || busy()">Add it now</button>
              </div>
            </details>
            <span class="spacer"></span>
            @if (isDemo) { <button class="btn" (click)="simulate()"><jb-icon name="sparkles" [size]="16" /> Simulate a board</button> }
            <button type="button" class="btn ghost" (click)="step.set('pick')">Back</button>
          </footer>
        }
      </div>
    </div>`,
  styles: `
    .tpls { display: grid; gap: 8px; }
    .tpl { display: flex; gap: 12px; align-items: center; text-align: left; padding: 12px; border-radius: var(--r-md); cursor: pointer;
      background: var(--bg-elev); border: 1px solid var(--border); color: var(--text); font: inherit; }
    .tpl jb-icon { color: var(--c); }
    .tpl small { display: block; color: var(--text-faint); font-size: 11px; }
    .tpl.on { border-color: var(--c); box-shadow: 0 0 0 1px var(--c), 0 0 20px color-mix(in srgb, var(--c) 25%, transparent); }
    .wait { display: flex; gap: var(--sp-4); align-items: center; margin-bottom: var(--sp-4); padding: var(--sp-4); border-radius: var(--r-md);
      border: 1px dashed color-mix(in srgb, var(--c-primary) 50%, transparent); background: color-mix(in srgb, var(--c-primary) 6%, transparent); }
    .wait p { margin: 2px 0 0; }
    .radar { position: relative; width: 44px; height: 44px; flex: none; border-radius: 50%; display: grid; place-items: center; color: var(--c-primary);
      background: color-mix(in srgb, var(--c-primary) 14%, transparent); }
    .radar i { position: absolute; inset: 0; border-radius: 50%; border: 2px solid var(--c-primary); animation: ping 1.8s var(--ease-out) infinite; }
    @keyframes ping { from { transform: scale(.7); opacity: .9; } to { transform: scale(1.6); opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { .radar i { animation: none; } }
    footer { align-items: center; flex-wrap: wrap; }
    .manual summary { cursor: pointer; }
  `,
})
export class ProvisionDialog implements OnInit {
  readonly closed = output<Device | null>();
  /** Opened from a project's "Add device": skip the project question. */
  readonly project = input<string>();
  protected readonly store = inject(IotStore);
  private readonly api = inject(IOT_BACKEND);
  protected readonly isDemo = this.api instanceof DemoBackend;
  protected readonly NEW = '__new__';
  protected readonly hardwareList = HARDWARE;

  protected readonly step = signal<'pick' | 'flash'>('pick');
  protected readonly templateId = signal(this.store.ownTemplates()[0]?.id ?? this.NEW);
  protected readonly busy = signal(false);
  protected readonly chosen = computed(() => this.store.templateMap().get(this.templateId()));
  protected projectName = '';
  protected hardware = 'ESP32';
  protected manualName = '';

  /** Devices that existed when the dialog opened; anything new in the chosen project is "the board". */
  private readonly known = new Set(this.store.devices().map((d) => d.id));

  constructor() {
    effect(() => {
      if (this.step() !== 'flash') return;
      const fresh = this.store.devices().find((d) => d.templateId === this.templateId() && !this.known.has(d.id));
      if (fresh) this.closed.emit(fresh);
    });
  }

  ngOnInit() {
    const p = this.project();
    if (p && this.store.templateMap().has(p)) { this.templateId.set(p); this.step.set('flash'); }
  }

  protected countFor(id: string) { return this.store.devices().filter((d) => d.templateId === id).length; }

  protected async next() {
    if (this.templateId() === this.NEW) {
      this.busy.set(true);
      const t = await this.store.saveTemplate({ ...this.store.newTemplate(), name: this.projectName.trim(), hardware: this.hardware });
      this.busy.set(false);
      if (!t) return;
      this.templateId.set(t.id);
    }
    this.step.set('flash');
  }

  protected async createManual() {
    this.busy.set(true);
    const d = await this.store.createDevice(this.templateId(), this.manualName.trim(), []);
    this.busy.set(false);
    if (d) this.closed.emit(d);
  }

  /** Demo only: behave exactly like a real board calling device_connect. */
  protected async simulate() {
    const t = this.chosen();
    if (!t || !(this.api instanceof DemoBackend)) return;
    const d = await this.api.connectBoard(t.appId, t.appKey, generateToken().slice(0, 12).toUpperCase());
    this.store.devices.update((l) => (l.some((x) => x.id === d.id) ? l : [...l, d]));
  }
}
