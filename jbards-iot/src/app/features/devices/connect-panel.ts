import { CUSTOM_ELEMENTS_SCHEMA, ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toDataURL } from 'qrcode';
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
  schemas: [CUSTOM_ELEMENTS_SCHEMA],   // <esp-web-install-button> (ESP Web Tools)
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
          <span class="hint">Paste this on the board's setup page, or scan the QR code below.</span></div>
        <div class="qr-box">
          @if (showQr()) {
            @if (qrImage()) {
              <img class="qr" [src]="qrImage()" width="200" height="200" alt="QR code that opens the board's setup page with this project's setup code filled in" />
            } @else { <div class="qr skeleton"></div> }
            <span class="hint">Join the board's <b>JBards-XXXX</b> WiFi first, then scan with your phone camera. The setup page opens with the code filled in.</span>
            <button class="btn sm ghost" (click)="showQr.set(false)"><jb-icon name="eye" [size]="14" /> Hide QR code</button>
          } @else {
            <button class="btn sm" (click)="showQr.set(true)"><jb-icon name="eye" [size]="14" /> Show setup QR code</button>
          }
        </div>
        @if (allowRotate()) {
          <button class="btn sm ghost rot" (click)="rotate()" [disabled]="rotating()"><jb-icon name="refresh" [size]="14" /> {{ rotating() ? 'Creating…' : 'Make a new App Key' }}</button>
        }
      </section>

      <section class="card steps">
        <h3>Set up your board</h3>
        <ol>
          @if (lang() === 'UNO R4 WiFi') {
            <li><b>Install the Arduino IDE</b> and add the UNO R4 board
              <span class="text-sm muted">Tools → Board → Boards Manager → search “UNO R4” → install <b>Arduino UNO R4 Boards</b>.</span></li>
            <li><b>Add the libraries</b> from Tools → Manage Libraries:
              <span class="text-sm muted">ArduinoJson, DHT sensor library, OneWire, DallasTemperature, LiquidCrystal I2C, Adafruit SSD1306 (say yes to its extra libraries) and Servo.</span></li>
            <li><b>Type your WiFi</b> and download the sketch: it already has this project's keys.
              <div class="wifi">
                <input class="input" placeholder="WiFi name" [value]="wifiName()" (input)="wifiName.set($any($event.target).value)" aria-label="WiFi name" autocomplete="off" />
                <input class="input" type="password" placeholder="WiFi password" [value]="wifiPass()" (input)="wifiPass.set($any($event.target).value)" aria-label="WiFi password" autocomplete="new-password" />
                <button class="btn primary" (click)="downloadUno()" [disabled]="unoBusy()"><jb-icon name="download" [size]="16" /> Download sketch</button>
              </div>
              <span class="text-sm muted">Your WiFi password goes only into the file on this computer. UNO R4 WiFi works with 2.4 GHz WiFi only.</span></li>
            <li><b>Open the file in the Arduino IDE and Upload</b> (it asks to put it in a folder: click OK).
              <span class="text-sm muted">The board appears in <b>Devices</b> within a few seconds. Change WiFi later in the Serial Monitor: <code>wifi NAME PASSWORD</code>.</span></li>
            <li><b>Choose what's on each pin</b> in the <b>Hardware</b> tab: relays, buttons, sensors, LCD, OLED…
              <span class="text-sm muted">The UNO R4 runs a light version: pins, Logic (16 rules) and the LCD, OLED, HC-SR04 and buzzer modules.</span></li>
          }
          @if (lang() !== 'Install firmware' && lang() !== 'UNO R4 WiFi') {
          <li><b>Install the Arduino IDE</b> and add ESP32 support
            <span class="text-sm muted">Arduino IDE → Tools → Board → Boards Manager → search “esp32” → Install.</span></li>
          <li><b>Add the JBards IoT library</b>
            <span class="text-sm muted"><a href="downloads/JBardsIoT.zip" download>Download JBardsIoT.zip</a>, then Sketch → Include Library → Add .ZIP Library. Also install “ArduinoJson” from the Library Manager.</span></li>
          }
          @if (lang() === 'Install firmware') {
            <li><b>Plug the board into this computer</b> with a USB <i>data</i> cable.
              <span class="text-sm muted">Works with ESP32, S2, S3, C3, C5 and C6 boards. Use Chrome or Edge.</span></li>
            <li><b>Install the JBards firmware</b>, then pick the board's port.
              <esp-web-install-button [attr.manifest]="manifestUrl" class="ewt">
                <button slot="activate" class="btn primary"><jb-icon name="download" [size]="16" /> Install JBards firmware</button>
                <span slot="unsupported" class="text-sm warn">Your browser can't install firmware. Open JBards IoT in Chrome or Edge on a computer.</span>
                <span slot="not-allowed" class="text-sm warn">Installing needs a secure (https) page.</span>
              </esp-web-install-button>
              <span class="text-sm muted">No port in the list? Hold the board's BOOT button while you plug it in.</span></li>
            <li><b>On your phone, join the WiFi “JBards-XXXX”</b>, then scan the <b>setup QR code</b> above.
              <span class="text-sm muted">Pick your home WiFi, type its password and tap Connect. The board appears in <b>Devices</b>.</span></li>
            <li><b>Choose what's on each pin</b> in this project's <b>Hardware</b> tab: relays, buttons, sensors…
              <span class="text-sm muted">No code. Boards apply changes by themselves a few seconds after you save.</span></li>
          } @else if (lang() === 'UNO R4 WiFi') {
          } @else if (lang() === 'Phone setup') {
            <li><b>Upload the code below</b> as it is. No WiFi or keys to type into it.</li>
            <li><b>On your phone, join the WiFi “JBards-XXXX”</b>, then scan the <b>setup QR code</b> above with your camera.
              <span class="text-sm muted">The setup page opens with your project filled in. Pick your home WiFi, type its password and tap Connect. The board checks everything, then appears in <b>Devices</b>. (No camera? The page also opens by itself when you join, or visit 192.168.4.1, and paste the Setup code.)</span></li>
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
            @if (lang() !== 'Install firmware' && lang() !== 'UNO R4 WiFi') { <button class="btn sm primary" (click)="copy(snippet(), 'Code')"><jb-icon name="copy" [size]="14" /> Copy</button> }
          </div>
        </div>
        @if (lang() === 'UNO R4 WiFi') {
          <p class="text-sm muted fw">The UNO R4 sketch is a ready-made program like the ESP32 firmware: press <b>Download sketch</b> above.
            Pins, sensors and rules are set in the <b>Hardware</b> and <b>Logic</b> tabs, so you never edit the code.</p>
        } @else if (lang() === 'Install firmware') {
          <p class="text-sm muted fw">Nothing to copy: the JBards firmware is a ready-made program for ESP32 boards. Pins and sensors are set in the <b>Hardware</b> tab,
            so the same firmware works for every project. Write your own code instead with the other tabs.</p>
        } @else {
          <pre class="code">{{ snippet() }}</pre>
        }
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
    .qr-box { display: flex; flex-direction: column; align-items: flex-start; gap: var(--sp-2); }
    .qr { width: 200px; height: 200px; border-radius: var(--r-md); background: #fff; padding: 8px; border: 2px solid var(--c-primary); }
    .steps ol { margin: var(--sp-3) 0 0; padding-left: 1.3em; display: grid; gap: var(--sp-3); }
    .steps li span { display: block; margin-top: 2px; }
    .steps li::marker { color: var(--c-primary); font-weight: 700; }
    .code { max-height: 420px; overflow: auto; margin: 0; }
    .ewt { display: block; margin: 8px 0 4px; }
    .warn { color: var(--c-warning); }
    .fw { margin: 0; }
    .wifi { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 4px; }
    .wifi .input { flex: 1 1 160px; }
    .compact .code { max-height: 260px; }
    @media (max-width: 860px) { .cp { grid-template-columns: 1fr; } }
  `,
})
export class ConnectPanel {
  /** A unique URL each visit, so the installer never uses an old cached manifest. */
  protected readonly manifestUrl = `/firmware/manifest.json?t=${Date.now()}`;
  readonly template = input.required<Template>();
  readonly allowRotate = input(true);
  readonly compact = input(false);
  private readonly store = inject(IotStore);
  private readonly toast = inject(ToastService);

  protected readonly langs = ['Install firmware', 'UNO R4 WiFi', 'Phone setup', 'Keys in code', 'MicroPython', 'HTTP'] as const;
  protected readonly lang = signal<(typeof this.langs)[number]>('Install firmware');
  protected readonly wifiName = signal('');
  protected readonly wifiPass = signal('');
  protected readonly unoBusy = signal(false);
  protected readonly code = computed(() => setupCode(this.template()));
  protected readonly showKey = signal(false);
  /** The QR holds the App Key, so it stays hidden until asked for, like the masked fields. */
  protected readonly showQr = signal(false);
  /** The board's setup page (always 192.168.4.1 on its own hotspot) reads ?code= and fills it in. */
  protected readonly qrUrl = computed(() => `http://192.168.4.1/?code=${encodeURIComponent(this.code())}`);
  protected readonly qrImage = signal('');

  constructor() {
    // ESP Web Tools (browser flashing) loads only when the Install option is shown.
    effect(() => { if (this.lang() === 'Install firmware') loadEspWebTools(); });
    // UNO R4 projects open on their own instructions.
    effect(() => { if (this.template().hardware === 'Arduino UNO R4 WiFi') untracked(() => this.lang.set('UNO R4 WiFi')); });
    effect(() => {
      const url = this.qrUrl();
      if (!this.showQr()) return;
      this.qrImage.set('');
      toDataURL(url, { width: 400, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0b1324', light: '#ffffff' } })
        .then((img) => { if (url === this.qrUrl()) this.qrImage.set(img); })
        .catch(() => this.toast.error('Could not create the QR code'));
    });
  }
  protected readonly rotating = signal(false);
  protected readonly deviceCount = computed(() => this.store.devices().filter((d) => d.templateId === this.template().id).length);
  protected readonly snippet = computed(() => {
    const t = this.template(), s = activeServer();
    switch (this.lang()) {
      case 'Install firmware': case 'UNO R4 WiFi': return '';
      case 'Phone setup': return arduinoPhoneSketch(t);
      case 'Keys in code': return arduinoSketch(t);
      case 'MicroPython': return microPython(t, s.url, s.anonKey);
      default: return httpExamples(t, s.url, s.anonKey);
    }
  });

  /** The UNO R4 sketch with this project's keys, the server and the WiFi filled in. */
  protected async downloadUno() {
    if (!this.wifiName().trim()) { this.toast.error('Type your WiFi name first'); return; }
    this.unoBusy.set(true);
    try {
      const res = await fetch('/firmware/uno-r4/JBardsUnoR4.ino', { cache: 'no-cache' });
      if (!res.ok) throw new Error('The sketch is missing on the website.');
      const t = this.template(), s = activeServer();
      const c = (v: string) => '"' + v.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
      const set = (src: string, name: string, v: string) => src.replace(new RegExp(`(#define ${name}\\s+)".*"`), (_m, p: string) => p + c(v));
      let code = await res.text();
      code = set(code, 'JB_APP_ID', t.appId);
      code = set(code, 'JB_APP_KEY', t.appKey);
      code = set(code, 'JB_WIFI_SSID', this.wifiName().trim());
      code = set(code, 'JB_WIFI_PASS', this.wifiPass());
      code = set(code, 'JB_SERVER', s.url);
      code = set(code, 'JB_PUBLIC_KEY', s.anonKey);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([code], { type: 'text/plain' }));
      a.download = 'JBardsUnoR4.ino';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      this.toast.success('Sketch downloaded', 'Open it in the Arduino IDE and press Upload.');
    } catch (e) {
      this.toast.error('Could not make the sketch', (e as Error).message);
    } finally {
      this.unoBusy.set(false);
    }
  }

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

/** Loads the <esp-web-install-button> element (copied from esp-web-tools into /esp-web-tools). */
function loadEspWebTools() {
  if (customElements.get('esp-web-install-button') || document.getElementById('esp-web-tools')) return;
  const s = document.createElement('script');
  s.id = 'esp-web-tools';
  s.type = 'module';
  s.src = '/esp-web-tools/install-button.js';
  document.head.appendChild(s);
}
