import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { activeServer } from '../../core/backend/backend';
import { Template } from '../../core/models';
import { IotStore } from '../../core/services/iot-store';
import { ToastService } from '../../core/services/toast';
import { Icon } from '../../shared/icon';
import { arduinoPhoneSketch, arduinoSketch, httpExamples, microPython, setupCode } from './snippets';

/**
 * "Connect hardware" for a project: App ID + App Key, step-by-step setup
 * for people who have never flashed a board, and ready-to-upload code.
 */
@Component({
  selector: 'jb-connect-panel',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let t = template();
    <div class="cp" [class.compact]="compact()">
      <section class="card hud keys">
        <div class="card-title"><h3><jb-icon name="key" [size]="16" /> Project keys</h3>
          <span class="badge info">{{ deviceCount() }} board{{ deviceCount() === 1 ? '' : 's' }}</span></div>
        <div class="field"><span class="label">App ID</span>
          <div class="input-group">
            <input class="input mono" [value]="t.appId" readonly aria-label="App ID" />
            <button class="btn icon" (click)="copy(t.appId, 'App ID')" aria-label="Copy App ID"><jb-icon name="copy" /></button>
          </div></div>
        <div class="field"><span class="label">App Key</span>
          <div class="input-group">
            <input class="input mono" [type]="showKey() ? 'text' : 'password'" [value]="t.appKey" readonly aria-label="App Key" />
            <button class="btn icon" (click)="showKey.set(!showKey())" [attr.aria-label]="showKey() ? 'Hide App Key' : 'Show App Key'"><jb-icon name="eye" /></button>
            <button class="btn icon" (click)="copy(t.appKey, 'App Key')" aria-label="Copy App Key"><jb-icon name="copy" /></button>
          </div>
          <span class="hint">Use the same App ID and App Key on every board in this project. Keep the key private, like a password.</span></div>
        <div class="field"><span class="label">Setup code <small class="faint">(App ID + App Key in one)</small></span>
          <div class="input-group">
            <input class="input mono" [type]="showKey() ? 'text' : 'password'" [value]="code()" readonly aria-label="Setup code" />
            <button class="btn primary icon" (click)="copy(code(), 'Setup code')" aria-label="Copy setup code"><jb-icon name="copy" /></button>
          </div>
          <span class="hint">Paste this on the board's setup page (phone setup).</span></div>
        @if (allowRotate()) {
          <button class="btn sm ghost rot" (click)="rotate()" [disabled]="rotating()"><jb-icon name="refresh" [size]="14" /> {{ rotating() ? 'Creating…' : 'Make a new App Key' }}</button>
        }
      </section>

      <section class="card steps">
        <h3>Set up your board</h3>
        <ol>
          <li><b>Install the Arduino IDE</b> and add ESP32 support
            <span class="text-sm muted">Arduino IDE → Tools → Board → Boards Manager → search “esp32” → Install.</span></li>
          <li><b>Add the JBards IoT library</b>
            <span class="text-sm muted"><a href="downloads/JBardsIoT.zip" download>Download JBardsIoT.zip</a>, then Sketch → Include Library → Add .ZIP Library. Also install “ArduinoJson” from the Library Manager.</span></li>
          @if (lang() === 'Phone setup') {
            <li><b>Upload the code below</b> as it is. No WiFi or keys to type into it.</li>
            <li><b>On your phone, join the WiFi “JBards-XXXX”</b>. A setup page opens by itself (or visit 192.168.4.1).
              <span class="text-sm muted">Pick your home WiFi, type its password, paste the <b>Setup code</b> above and tap Connect. The board checks everything, then appears in <b>Devices</b>.</span></li>
            <li><b>Changing WiFi later?</b> <span class="text-sm muted">Hold the board's BOOT button for 5 seconds and the setup page comes back.</span></li>
          } @else {
            <li><b>Copy the code below</b> into a new sketch and type your WiFi name and password.</li>
            <li><b>Upload</b> with your board plugged in by USB. Within a few seconds it shows up in <b>Devices</b>. No other setup needed.</li>
          }
        </ol>
      </section>

      <section class="card code-card">
        <div class="card-title">
          <h3><jb-icon name="code" [size]="16" /> Code</h3>
          <div class="row" style="gap:4px">
            @for (l of langs; track l) { <button class="btn sm" [class.ghost]="lang() !== l" (click)="lang.set(l)">{{ l }}</button> }
            <button class="btn sm primary" (click)="copy(snippet(), 'Code')"><jb-icon name="copy" [size]="14" /> Copy</button>
          </div>
        </div>
        <pre class="code">{{ snippet() }}</pre>
      </section>
    </div>`,
  styles: `
    .cp { display: grid; grid-template-columns: minmax(280px, 380px) 1fr; gap: var(--sp-4); align-items: start; }
    .cp > .code-card { grid-column: 1 / -1; }
    .cp.compact { grid-template-columns: 1fr; }
    .label small { text-transform: none; letter-spacing: 0; font-weight: 400; }
    .card-title h3, h3 { display: flex; gap: 8px; align-items: center; margin: 0; }
    .keys { display: flex; flex-direction: column; gap: var(--sp-3); }
    .rot { align-self: flex-start; }
    .steps ol { margin: var(--sp-3) 0 0; padding-left: 1.3em; display: grid; gap: var(--sp-3); }
    .steps li span { display: block; margin-top: 2px; }
    .steps li::marker { color: var(--c-primary); font-weight: 700; }
    .code { max-height: 420px; overflow: auto; margin: 0; }
    .compact .code { max-height: 260px; }
    @media (max-width: 860px) { .cp { grid-template-columns: 1fr; } }
  `,
})
export class ConnectPanel {
  readonly template = input.required<Template>();
  readonly allowRotate = input(true);
  readonly compact = input(false);
  private readonly store = inject(IotStore);
  private readonly toast = inject(ToastService);

  protected readonly langs = ['Phone setup', 'Keys in code', 'MicroPython', 'HTTP'] as const;
  protected readonly lang = signal<(typeof this.langs)[number]>('Phone setup');
  protected readonly code = computed(() => setupCode(this.template()));
  protected readonly showKey = signal(false);
  protected readonly rotating = signal(false);
  protected readonly deviceCount = computed(() => this.store.devices().filter((d) => d.templateId === this.template().id).length);
  protected readonly snippet = computed(() => {
    const t = this.template(), s = activeServer();
    switch (this.lang()) {
      case 'Phone setup': return arduinoPhoneSketch(t);
      case 'Keys in code': return arduinoSketch(t);
      case 'MicroPython': return microPython(t, s.url, s.anonKey);
      default: return httpExamples(t, s.url, s.anonKey);
    }
  });

  protected copy(text: string, what: string) {
    navigator.clipboard.writeText(text).then(() => this.toast.success(`${what} copied`));
  }
  protected async rotate() {
    if (!confirm('Make a new App Key?\n\nBoards already added keep working. New boards will need the new key in their code.')) return;
    this.rotating.set(true);
    await this.store.rotateAppKey(this.template().id);
    this.rotating.set(false);
  }
}
