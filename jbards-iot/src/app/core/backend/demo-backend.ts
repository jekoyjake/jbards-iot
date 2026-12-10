import {
  AgentReply, AgentRequest, ApiToken, Automation, AutomationAction, CompareOp, Device, DeviceEvent, EventLevel, Template, TelemetryPoint, UserProfile,
  generateToken, newApiToken, newAppId, newAppKey, uid,
} from '../models';
import { IotBackend, LiveChange } from './backend';
import { demoSeed } from './demo-seed';
import { PlanName, planInfo } from '../plans';

interface DemoDb {
  templates: Template[];
  devices: Device[];
  automations: Automation[];
  events: DeviceEvent[];
  state: Record<string, Record<number, string>>;
  apiTokens?: ApiToken[];
  plan?: PlanName;
}

const DB_KEY = 'jb.demo.v1';
const USER_KEY = 'jb.demo.user';
const TICK_MS = 2000;
const BUFFER = 1800;           // live points kept per series (~1h at 2s)

const compare = (a: number, op: CompareOp, b: number) =>
  op === '>' ? a > b : op === '>=' ? a >= b : op === '<' ? a < b : op === '<=' ? a <= b : op === '==' ? a === b : a !== b;

/**
 * Browser-only backend. Persists to localStorage, simulates hardware,
 * and runs the same rule semantics as the Postgres trigger engine.
 */
export class DemoBackend implements IotBackend {
  readonly mode = 'demo' as const;
  private db: DemoDb;
  private live = new Map<string, TelemetryPoint[]>();     // `${device}:${pin}`
  private listeners = new Set<(c: LiveChange) => void>();
  private authListeners = new Set<(u: UserProfile | null) => void>();
  private saveTimer?: ReturnType<typeof setTimeout>;
  private lastMinute = '';

  constructor() {
    this.db = this.load();
    setInterval(() => this.tick(), TICK_MS);
  }

  /* ---------- persistence ---------- */
  private load(): DemoDb {
    try {
      const raw = localStorage.getItem(DB_KEY);
      if (raw) return withAppKeys(JSON.parse(raw) as DemoDb);
    } catch { /* corrupted → reseed */ }
    const s = withAppKeys({ ...demoSeed(), events: [] });
    return { ...s, events: [this.mkEvent('info', 'WELCOME', 'Demo workspace ready. Devices are simulated in your browser.', null)] };
  }
  private persist() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => localStorage.setItem(DB_KEY, JSON.stringify(this.db)), 400);
  }
  static reset() { localStorage.removeItem(DB_KEY); }

  private emit(c: LiveChange) { this.listeners.forEach((l) => l(c)); }
  private delay<T>(v: T, ms = 120): Promise<T> {
    return new Promise((r) => setTimeout(() => r(structuredClone(v)), ms));
  }

  /* ---------- auth ---------- */
  async currentUser() {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as UserProfile) : null;
  }
  async signIn(email: string, _password: string) {
    const u: UserProfile = { id: 'demo-user', email, displayName: email.split('@')[0] || 'Operator' };
    localStorage.setItem(USER_KEY, JSON.stringify(u));
    this.authListeners.forEach((l) => l(u));
    return this.delay(u, 300);
  }
  async signUp(email: string, password: string, displayName: string): Promise<UserProfile> {
    const u = await this.signIn(email, password);
    u.displayName = displayName || u.displayName;
    localStorage.setItem(USER_KEY, JSON.stringify(u));
    return u;
  }
  async sendPasswordReset(_email: string) { await this.delay(null, 300); }
  async updatePassword(_password: string) { await this.delay(null, 300); }
  async signOut() {
    localStorage.removeItem(USER_KEY);
    this.authListeners.forEach((l) => l(null));
  }
  onAuthChange(cb: (u: UserProfile | null) => void) { this.authListeners.add(cb); }

  /* ---------- templates ---------- */
  listTemplates() { return this.delay(this.db.templates); }
  async saveTemplate(t: Template) {
    t = { ...t, appId: t.appId || newAppId(), appKey: t.appKey || newAppKey() };
    const i = this.db.templates.findIndex((x) => x.id === t.id);
    if (i >= 0) this.db.templates[i] = structuredClone(t); else this.db.templates.push(structuredClone(t));
    this.persist();
    return this.delay(t);
  }
  async rotateAppKey(id: string) {
    const t = this.db.templates.find((x) => x.id === id)!;
    t.appKey = newAppKey();
    this.persist();
    return this.delay(t);
  }
  async deleteTemplate(id: string) {
    if (this.db.devices.some((d) => d.templateId === id)) throw new Error('Delete the devices in this project first.');
    this.db.templates = this.db.templates.filter((t) => t.id !== id);
    this.persist();
  }

  /* ---------- devices ---------- */
  listDevices() { return this.delay(this.db.devices.map((d) => ({ contacts: {}, ...d }))); }
  async createDevice(templateId: string, name: string, tags: string[]) {
    const tpl = this.db.templates.find((t) => t.id === templateId);
    const d: Device = {
      id: uid('dev-'), templateId, name, tags, authToken: generateToken(), status: 'offline', lastSeenAt: null,
      firmwareVersion: null, ip: null, lat: 14.58 + Math.random() * 0.08, lng: 120.98 + Math.random() * 0.08,
      createdAt: new Date().toISOString(),
    };
    this.db.devices.push(d);
    this.db.state[d.id] = Object.fromEntries((tpl?.datastreams ?? []).filter((s) => s.defaultValue).map((s) => [s.pin, s.defaultValue!]));
    this.persist();
    this.event('info', 'DEVICE_CREATED', `${name} was provisioned. Flash the firmware with its auth token to bring it online.`, d.id);
    // In demo mode a new device "boots" a few seconds after creation.
    setTimeout(() => this.setStatus(d.id, 'online'), 6000);
    return this.delay(d);
  }
  /** Same contract as the `device_connect` SQL function: a board registers itself with App ID + App Key. */
  async connectBoard(appId: string, appKey: string, hardwareId: string, name?: string) {
    const t = this.db.templates.find((x) => x.appId === appId && x.appKey === appKey);
    if (!t) throw new Error('Invalid App ID or App Key');
    let d = this.db.devices.find((x) => x.templateId === t.id && x.hardwareId === hardwareId);
    if (!d) {
      const n = this.db.devices.filter((x) => x.templateId === t.id).length + 1;
      d = {
        id: uid('dev-'), templateId: t.id, name: name || `${t.name} #${n}`, tags: [], authToken: generateToken(), hardwareId,
        status: 'offline', lastSeenAt: null, firmwareVersion: '1.0.0', ip: '192.168.1.' + (20 + n),
        lat: 14.58 + Math.random() * 0.08, lng: 120.98 + Math.random() * 0.08, createdAt: new Date().toISOString(),
      };
      this.db.devices.push(d);
      this.db.state[d.id] = Object.fromEntries(t.datastreams.filter((s) => s.defaultValue).map((s) => [s.pin, s.defaultValue!]));
      this.persist();
      this.emit({ kind: 'device', device: structuredClone(d) });
      this.event('info', 'DEVICE_REGISTERED', `${d.name} joined ${t.name}`, d.id);
    }
    this.setStatus(d.id, 'online');
    return structuredClone(d);
  }
  async updateDevice(d: Device) {
    const i = this.db.devices.findIndex((x) => x.id === d.id);
    if (i >= 0) this.db.devices[i] = structuredClone(d);
    this.persist();
    return this.delay(d);
  }
  async deleteDevice(id: string) {
    this.db.devices = this.db.devices.filter((d) => d.id !== id);
    delete this.db.state[id];
    this.db.automations = this.db.automations.filter((a) => !('deviceId' in a.trigger) || a.trigger.deviceId !== id);
    this.persist();
  }
  async rotateToken(id: string) {
    const d = this.db.devices.find((x) => x.id === id)!;
    d.authToken = generateToken();
    this.persist();
    this.event('warning', 'TOKEN_ROTATED', `Auth token for ${d.name} was regenerated. Re-flash the device.`, id);
    return this.delay(d);
  }

  /* ---------- state ---------- */
  loadState() { return this.delay(this.db.state, 60); }

  async writePin(deviceId: string, pin: number, value: string) {
    this.applyPin(deviceId, pin, value, 'app');
    const tpl = this.templateOf(deviceId);
    const ds = tpl?.datastreams.find((s) => s.pin === pin);
    if (ds?.dataType === 'string' && ds.writable) this.terminalReply(deviceId, pin, value);
  }

  async history(deviceId: string, pin: number, fromMs: number): Promise<TelemetryPoint[]> {
    const live = this.live.get(`${deviceId}:${pin}`) ?? [];
    const tpl = this.templateOf(deviceId);
    const ds = tpl?.datastreams.find((s) => s.pin === pin);
    const now = Date.now();
    const liveFrom = live[0]?.t ?? now;
    const out: TelemetryPoint[] = [];
    if (ds && fromMs < liveFrom && ds.dataType !== 'string') {
      // Synthesize plausible history (daily cycle + noise) for the period before the session started.
      const min = ds.min ?? 0, max = ds.max ?? 100, mid = Number(this.db.state[deviceId]?.[pin] ?? (min + max) / 2);
      const amp = (max - min) * (ds.dataType === 'bool' ? 0 : 0.08);
      const steps = 240, step = (liveFrom - fromMs) / steps;
      const seed = (deviceId.length * 31 + pin * 17) % 100;
      // Curve is anchored so it lands exactly on the current live value at `liveFrom`.
      const wave = (t: number) =>
        Math.sin((t / 86_400_000) * Math.PI * 2 + seed) * amp +
        Math.sin(t / 900_000 + seed) * amp * 0.25 + Math.sin(t / 97_000) * amp * 0.1;
      const anchor = wave(liveFrom);
      for (let i = 0; i < steps; i++) {
        const t = fromMs + i * step;
        let v = mid + wave(t) - anchor;
        if (ds.dataType === 'bool') v = Math.sin(t / 3_600_000 + seed) > 0.6 ? 1 : 0;
        out.push({ t, v: Math.min(max, Math.max(min, v)) });
      }
    }
    for (const p of live) if (p.t >= fromMs) out.push(p);
    return this.delay(out, 80);
  }

  subscribe(cb: (c: LiveChange) => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /* ---------- events ---------- */
  listEvents(limit = 200) { return this.delay(this.db.events.slice(0, limit)); }
  async acknowledge(ids: string[]) {
    for (const e of this.db.events) if (ids.includes(e.id)) e.acknowledged = true;
    this.persist();
  }

  /* ---------- automations ---------- */
  listAutomations() { return this.delay(this.db.automations); }
  async saveAutomation(a: Automation) {
    const i = this.db.automations.findIndex((x) => x.id === a.id);
    if (i >= 0) this.db.automations[i] = structuredClone(a); else this.db.automations.push(structuredClone(a));
    this.persist();
    return this.delay(a);
  }
  async deleteAutomation(id: string) {
    this.db.automations = this.db.automations.filter((a) => a.id !== id);
    this.persist();
  }

  /* ---------- API tokens (demo: listed only, no server to use them) ---------- */
  async listApiTokens() { return this.delay(this.db.apiTokens ?? []); }
  async createApiToken(name: string, readOnly: boolean) {
    const t = await newApiToken();
    const info: ApiToken = { id: uid(), name, prefix: t.prefix, readOnly, createdAt: new Date().toISOString(), lastUsedAt: null };
    this.db.apiTokens = [...(this.db.apiTokens ?? []), info];
    this.persist();
    return this.delay({ token: t.token, info });
  }
  async deleteApiToken(id: string) {
    this.db.apiTokens = (this.db.apiTokens ?? []).filter((t) => t.id !== id);
    this.persist();
  }

  /* ---------- plans & AI agent (demo: switch plans freely; no AI server) ---------- */
  async getPlan() { return this.delay(planInfo(this.db.plan ?? 'free')); }
  async setDemoPlan(plan: PlanName) { this.db.plan = plan; this.persist(); }
  async agentChat(_req: AgentRequest, _onMessage?: unknown): Promise<AgentReply> {
    throw new Error('The AI agent runs on your real server (Supabase + your DeepSeek key). Demo mode has no server, so it can\'t chat here.');
  }

  /* =================================================================
     Simulation & rule engine
     ================================================================= */
  private templateOf(deviceId: string) {
    const d = this.db.devices.find((x) => x.id === deviceId);
    return this.db.templates.find((t) => t.id === d?.templateId);
  }

  private mkEvent(level: EventLevel, code: string, message: string, deviceId: string | null): DeviceEvent {
    return { id: uid('evt-'), level, code, message, deviceId, createdAt: new Date().toISOString(), acknowledged: false };
  }
  private event(level: EventLevel, code: string, message: string, deviceId: string | null) {
    const e = this.mkEvent(level, code, message, deviceId);
    this.db.events.unshift(e);
    this.db.events = this.db.events.slice(0, 500);
    this.persist();
    this.emit({ kind: 'event', event: e });
  }

  private applyPin(deviceId: string, pin: number, value: string, source: 'app' | 'device' | 'automation', depth = 0) {
    const st = (this.db.state[deviceId] ??= {});
    const old = st[pin];
    if (old === value && source === 'device') return;
    st[pin] = value;
    const now = Date.now();
    const num = Number(value);
    if (!Number.isNaN(num) && value.trim() !== '') {
      const key = `${deviceId}:${pin}`;
      const buf = this.live.get(key) ?? [];
      buf.push({ t: now, v: num });
      if (buf.length > BUFFER) buf.shift();
      this.live.set(key, buf);
    }
    this.persist();
    this.emit({ kind: 'state', deviceId, pin, value, at: now });
    if (depth < 3) this.evaluate(deviceId, pin, old, value, depth);
  }

  private evaluate(deviceId: string, pin: number, oldV: string | undefined, newV: string, depth: number) {
    const n = Number(newV), o = oldV === undefined ? NaN : Number(oldV);
    if (Number.isNaN(n)) return;
    for (const a of this.db.automations) {
      const t = a.trigger;
      if (!a.enabled || t.type !== 'datastream' || t.deviceId !== deviceId || t.pin !== pin) continue;
      const now = compare(n, t.op, t.value);
      const before = !Number.isNaN(o) && compare(o, t.op, t.value);
      if (now && !before && this.ready(a)) this.fire(a, deviceId, depth);
    }
  }

  private ready(a: Automation) {
    return !a.lastTriggeredAt || Date.now() - Date.parse(a.lastTriggeredAt) > a.cooldownSec * 1000;
  }

  private fire(a: Automation, deviceId: string | null, depth = 0) {
    a.lastTriggeredAt = new Date().toISOString();
    for (const act of a.actions as AutomationAction[]) {
      if (act.type === 'set_pin') this.applyPin(act.deviceId, act.pin, act.value, 'automation', depth + 1);
      else if (act.type === 'notify') this.event(act.level, 'AUTOMATION', act.message || a.name, deviceId);
      else if (act.type === 'webhook') {
        fetch(act.url, { method: 'POST', mode: 'no-cors', body: JSON.stringify({ automation: a.name, firedAt: a.lastTriggeredAt }) })
          .catch(() => this.event('warning', 'WEBHOOK_FAILED', `Webhook for "${a.name}" failed`, deviceId));
      }
    }
    this.persist();
  }

  private setStatus(id: string, status: 'online' | 'offline') {
    const d = this.db.devices.find((x) => x.id === id);
    if (!d || d.status === status) return;
    d.status = status;
    d.lastSeenAt = new Date().toISOString();
    if (status === 'online') { d.firmwareVersion ??= '1.0.0'; d.ip ??= '192.168.1.' + (20 + Math.floor(Math.random() * 200)); }
    this.persist();
    this.emit({ kind: 'device', device: structuredClone(d) });
    this.event(status === 'offline' ? 'warning' : 'info', `DEVICE_${status.toUpperCase()}`, `${d.name} is ${status}`, id);
    for (const a of this.db.automations) {
      if (a.enabled && a.trigger.type === 'device_status' && a.trigger.deviceId === id && a.trigger.status === status && this.ready(a)) this.fire(a, id);
    }
  }

  /** Called every TICK_MS: drifts sensor values the way real hardware would. */
  private tick() {
    for (const d of this.db.devices) {
      if (d.status !== 'online') continue;
      d.lastSeenAt = new Date().toISOString();
      const tpl = this.templateOf(d.id);
      if (!tpl) continue;
      const st = (this.db.state[d.id] ??= {});
      for (const ds of tpl.datastreams) {
        if (ds.writable || !['double', 'int'].includes(ds.dataType)) continue;
        const min = ds.min ?? 0, max = ds.max ?? 100;
        let v = Number(st[ds.pin] ?? (min + max) / 2);
        const span = max - min;
        v += (Math.random() - 0.5) * span * 0.012;
        v += ((min + max) / 2 - v) * 0.002; // mean reversion

        // Physical couplings make the demo feel alive.
        if (tpl.id === 'tpl-greenhouse' && ds.pin === 2) v += st[3] === '1' ? 1.6 : -0.35;            // pump wets soil
        if (tpl.id === 'tpl-greenhouse' && ds.pin === 0) v += st[5] === '2' ? -0.12 : st[5] === '0' ? 0.06 : 0;
        if (tpl.id === 'tpl-energy' && ds.pin === 2) v = st[3] === '1' ? Number(st[0] ?? 230) * Number(st[1] ?? 10) : 0;
        if (tpl.id === 'tpl-energy' && ds.pin === 1 && st[3] !== '1') v = 0;
        if (tpl.id === 'tpl-energy' && ds.pin === 4) v = Number(st[4] ?? 0) + Number(st[2] ?? 0) * (TICK_MS / 3_600_000) / 1000;
        if (tpl.id === 'tpl-air' && ds.pin === 0 && st[4] === '1') v -= 1.5;

        v = Math.min(max, Math.max(min, v));
        const dec = ds.dataType === 'int' ? 0 : ds.decimals ?? 1;
        this.applyPin(d.id, ds.pin, v.toFixed(dec), 'device');
      }
      // Derived/string pins
      if (tpl.id === 'tpl-greenhouse' && st[3] === '1' && Number(st[2]) > 75) this.applyPin(d.id, 3, '0', 'device');
      if (tpl.id === 'tpl-energy') {
        const over = Number(st[1]) > 25 ? '1' : '0';
        if (st[5] !== over) this.applyPin(d.id, 5, over, 'device');
      }
      if (tpl.id === 'tpl-air') {
        const pm = Number(st[0]);
        const label = pm < 12 ? 'Good' : pm < 35 ? 'Moderate' : pm < 55 ? 'Unhealthy (sensitive)' : 'Unhealthy';
        if (st[3] !== label) this.applyPin(d.id, 3, label, 'device');
      }
    }

    // Schedule triggers: evaluate once per wall-clock minute.
    const nowD = new Date();
    const hhmm = nowD.toTimeString().slice(0, 5);
    if (hhmm !== this.lastMinute) {
      this.lastMinute = hhmm;
      for (const a of this.db.automations) {
        const t = a.trigger;
        if (a.enabled && t.type === 'schedule' && t.time === hhmm && t.days.includes(nowD.getDay()) && this.ready(a)) this.fire(a, null);
      }
    }
  }

  private terminalReply(deviceId: string, pin: number, cmd: string) {
    const d = this.db.devices.find((x) => x.id === deviceId);
    const c = cmd.trim().toLowerCase();
    const st = this.db.state[deviceId] ?? {};
    const reply =
      c === 'help' ? 'commands: help, status, uptime, reboot, pins' :
      c === 'status' ? `fw ${d?.firmwareVersion} · ip ${d?.ip} · rssi -${50 + Math.floor(Math.random() * 20)} dBm` :
      c === 'uptime' ? `up ${Math.floor(performance.now() / 60000)} min` :
      c === 'pins' ? Object.entries(st).filter(([p]) => p !== String(pin)).map(([p, v]) => `V${p}=${v}`).join('  ') :
      c === 'reboot' ? 'rebooting… ok' :
      `unknown command "${cmd}" — try help`;
    setTimeout(() => this.applyPin(deviceId, pin, '< ' + reply, 'device'), 450);
  }
}

/** Older demo workspaces were saved before projects had App IDs. */
function withAppKeys(db: DemoDb): DemoDb {
  for (const t of db.templates) { t.appId ||= newAppId(); t.appKey ||= newAppKey(); }
  return db;
}
