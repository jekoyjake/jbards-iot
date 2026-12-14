import {
  DeviceShare, ShareRole, HookInfo, HookLogEntry, IoModule, NetRun, NetTestResult, SecretInfo, SmsLogEntry,
  AdminLogEntry, AdminStats, AdminUser, AgentReply, AgentRequest, ApiToken, Automation, BillingSettings, Payment, Photo, PaymentRequest, PaymentStatus, AutomationAction, CompareOp, Device, DeviceEvent, EventLevel, Template, TelemetryPoint, UserProfile,
  generateToken, newApiToken, newAppId, newAppKey, uid,
} from '../models';
import { IotBackend, LiveChange } from './backend';
import { demoSeed } from './demo-seed';
import { PRESETS, mapValues } from '../net-presets';
import { PlanName, planInfo } from '../plans';

interface DemoDb {
  templates: Template[];
  devices: Device[];
  automations: Automation[];
  events: DeviceEvent[];
  state: Record<string, Record<number, string>>;
  apiTokens?: ApiToken[];
  plan?: PlanName;
  proUntil?: number | null;
  billing?: BillingSettings;
  payments?: Payment[];
  adminLog?: AdminLogEntry[];
  shares?: DeviceShare[];
  secrets?: SecretInfo[];
  hooks?: HookInfo[];
}

/** Demo payment accounts (not real: for trying the flow). */
const DEMO_BILLING: BillingSettings = {
  currency: 'PHP',
  prices: [{ months: 1, amount: 199 }, { months: 3, amount: 549 }, { months: 12, amount: 1990 }],
  methods: [
    { id: 'gcash', name: 'GCash', accountName: 'JBards IT Solutions (demo)', number: '0917 000 0000', qrUrl: null, note: '', enabled: true },
    { id: 'gotyme', name: 'GoTyme Bank', accountName: 'JBards IT Solutions (demo)', number: '0000 0000 0000', qrUrl: null, note: '', enabled: true },
  ],
};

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

  /* ---------- virtual device (demo) ---------- */
  /** Devices driven by the simulator (the demo's own sensor drift leaves them alone). */
  private readonly simulated = new Map<string, number>();
  private readonly simSent = new Map<string, Record<number, string>>();
  async simSync(token: string, values: Record<string, string>, _since: string | null) {
    const d = this.db.devices.find((x) => x.authToken === token);
    if (!d) throw new Error('The board token changed: open the simulator again.');
    this.simulated.set(d.id, Date.now());
    if (d.status !== 'online') this.setStatus(d.id, 'online');
    d.lastSeenAt = new Date().toISOString();
    const last = this.simSent.get(d.id) ?? {};
    for (const [k, v] of Object.entries(values)) {
      const pin = Number(k.replace(/^V/i, ''));
      if (!Number.isInteger(pin) || pin < 0 || pin > 255) continue;
      this.applyPin(d.id, pin, String(v), 'device');
      last[pin] = String(v);   // the board's own values aren't sent back to it
    }
    // Writable datastreams the app changed since the last sync.
    const st = this.db.state[d.id] ?? {}, pins: Record<string, string> = {};
    for (const ds of this.templateOf(d.id)?.datastreams ?? []) {
      if (!ds.writable || st[ds.pin] === undefined) continue;
      if (last[ds.pin] !== st[ds.pin]) pins['V' + ds.pin] = st[ds.pin];
      last[ds.pin] = st[ds.pin];
    }
    this.simSent.set(d.id, last);
    return this.delay({ serverTime: new Date().toISOString(), pins }, 80);
  }

  /* ---------- Internet modules (demo: presets are fetched straight from the browser) ---------- */
  async netTest(module: IoModule): Promise<NetTestResult> {
    const o = module.opt ?? {};
    if ((o['preset'] ?? 'weather') === 'custom') {
      return { ok: false, status: 'Demo mode can only test the presets (custom URLs run on the server)', ms: 0, http: null, values: {}, json: null, text: null };
    }
    const p = PRESETS.find((x) => x.id === (o['preset'] ?? 'weather')) ?? PRESETS[0];
    const t0 = performance.now();
    try {
      const res = await fetch(p.url(o));
      const json = await res.json();
      const { values, missing } = mapValues(json, module.map ?? []);
      return { ok: res.ok, status: res.ok ? (missing.length ? 'ok, missing: ' + missing.join(', ') : 'ok') : 'error: ' + res.status, ms: Math.round(performance.now() - t0), http: res.status, values, json, text: null };
    } catch (e) {
      return { ok: false, status: 'error: ' + (e as Error).message, ms: Math.round(performance.now() - t0), http: null, values: {}, json: null, text: null };
    }
  }
  netRuns(): Promise<NetRun[]> { return this.delay([]); }
  private get hooks() { return (this.db.hooks ??= []); }
  hookList(templateId: string) { return this.delay(this.hooks.filter((h) => h.url.includes(templateId.slice(0, 6)))); }
  async hookSetup(templateId: string, moduleId: string) {
    let hook = this.hooks.find((h) => h.moduleId === moduleId && h.url.includes(templateId.slice(0, 6)));
    if (!hook) {
      const id = templateId.slice(0, 6).replace(/[^A-Za-z0-9]/g, 'x') + generateToken().slice(0, 22);
      hook = { id, moduleId, url: `https://demo.jbards.local/functions/v1/net/hook/${id}?t=${templateId.slice(0, 6)}`, lastAt: null, lastStatus: null };
      this.hooks.push(hook);
      this.persist();
    }
    return this.delay({ hook, secret: 'v1,whsec_' + btoa(generateToken().slice(0, 24)) });
  }
  hookLog(): Promise<HookLogEntry[]> { return this.delay([]); }
  smsLog(): Promise<SmsLogEntry[]> { return this.delay([]); }
  private get secretList() { return (this.db.secrets ??= []); }
  listSecrets() { return this.delay([...this.secretList]); }
  async saveSecret(name: string, _value: string) {
    if (!/^[A-Z][A-Z0-9_]{0,39}$/.test(name)) throw new Error('Use capital letters, numbers and _ (like WEATHER_KEY)');
    this.db.secrets = [...this.secretList.filter((s) => s.name !== name), { name, updatedAt: new Date().toISOString() }].sort((a, b) => a.name.localeCompare(b.name));
    this.persist();
    await this.delay(null);
  }
  async deleteSecret(name: string) {
    this.db.secrets = this.secretList.filter((s) => s.name !== name);
    this.persist();
    await this.delay(null);
  }

  /* ---------- sharing (demo: kept in this browser) ---------- */
  private get shares() { return (this.db.shares ??= []); }
  listShares(deviceId: string) { return this.delay(this.shares.filter((s) => s.deviceId === deviceId)); }
  async shareDevice(deviceId: string, email: string, role: ShareRole) {
    const e = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error('Enter a valid email address.');
    if (this.shares.some((s) => s.deviceId === deviceId && s.email === e)) throw new Error('This device is already shared with that email.');
    const max = (this.db.plan ?? 'free') === 'pro' ? 25 : 3;
    if (this.shares.filter((s) => s.deviceId === deviceId).length >= max) throw new Error(`This device is already shared with ${max} people (the most on your plan)`);
    const share: DeviceShare = { id: crypto.randomUUID(), deviceId, email: e, role, createdAt: new Date().toISOString() };
    this.shares.push(share);
    this.persist();
    return this.delay(share);
  }
  async updateShare(id: string, role: ShareRole) {
    const s = this.shares.find((x) => x.id === id);
    if (s) { s.role = role; this.persist(); }
    await this.delay(null);
  }
  async removeShare(id: string) {
    this.db.shares = this.shares.filter((x) => x.id !== id);
    this.persist();
    await this.delay(null);
  }
  async leaveDevice(deviceId: string) { await this.removeShare(this.shares.find((s) => s.deviceId === deviceId)?.id ?? ''); }

  /* ---------- state ---------- */
  loadState() { return this.delay(this.db.state, 60); }

  async writePin(deviceId: string, pin: number, value: string) {
    this.applyPin(deviceId, pin, value, 'app');
    const tpl = this.templateOf(deviceId);
    const ds = tpl?.datastreams.find((s) => s.pin === pin);
    if (ds?.dataType === 'string' && ds.writable) this.terminalReply(deviceId, pin, value);
    const cam = tpl?.io?.modules?.find((m) => m.type === 'camera');
    if (cam && cam.in?.['shot'] === pin) setTimeout(() => this.demoPhoto(deviceId, 'app'), 1200);
    if (cam && cam.in?.['live'] === pin) this.demoLive(deviceId, Number(value) !== 0);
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
  async getPlan() {
    const until = this.db.proUntil ?? null;
    const plan: PlanName = this.db.plan === 'pro' && (until === null || until > Date.now()) ? 'pro' : 'free';
    return this.delay({ ...planInfo(plan), proUntil: plan === 'pro' ? until : null, isAdmin: true });
  }
  async setDemoPlan(plan: PlanName) { this.db.plan = plan; this.db.proUntil = null; this.persist(); }

  /* ---------- paying for Pro (demo: you are the admin too) ---------- */
  private proofs = new Map<string, string>();   // proof path → picture (this tab only)
  private payWatchers = new Set<(p: Payment) => void>();
  private get billing() { return (this.db.billing ??= structuredClone(DEMO_BILLING)); }
  private get payments() { return (this.db.payments ??= []); }
  private log(action: string, detail: string) {
    this.db.adminLog = [{ id: Date.now(), action, targetId: 'demo-user', detail, createdAt: new Date().toISOString() }, ...(this.db.adminLog ?? [])].slice(0, 200);
  }
  private changed(p: Payment) { this.persist(); for (const cb of this.payWatchers) cb(structuredClone(p)); }

  async getBilling() { return this.delay(this.billing); }
  async myPayments() { return this.delay(this.payments); }
  async uploadProof(file: File) {
    const path = `demo-user/${Date.now()}.jpg`;
    this.proofs.set(path, URL.createObjectURL(file));
    return this.delay(path, 400);
  }
  async submitPayment(req: PaymentRequest) {
    const price = this.billing.prices.find((p) => p.months === req.months);
    const ref = req.reference.replace(/\s/g, '').toUpperCase();
    if (!this.billing.methods.some((m) => m.id === req.method && m.enabled)) throw new Error('That payment method is not available right now.');
    if (!price) throw new Error('Pick one of the listed plans.');
    if (!/^[A-Z0-9-]{6,40}$/.test(ref)) throw new Error('Enter the reference number from your receipt (6–40 letters or numbers).');
    if (this.payments.some((p) => p.status === 'pending')) throw new Error('You already have a payment waiting for review.');
    if (this.payments.some((p) => p.method === req.method && p.reference === ref && (p.status === 'pending' || p.status === 'approved'))) throw new Error('This reference number was already used.');
    const p: Payment = { id: uid(), ownerId: 'demo-user', method: req.method, months: req.months, amount: price.amount, currency: this.billing.currency,
      reference: ref, proofPath: req.proofPath, status: 'pending', note: null, createdAt: new Date().toISOString(), reviewedAt: null, proUntil: null,
      email: 'operator@jbards.io', displayName: 'operator' };
    this.payments.unshift(p);
    this.changed(p);
    return this.delay(p, 300);
  }
  async cancelPayment(id: string) {
    const p = this.payments.find((x) => x.id === id && x.status === 'pending');
    if (!p) throw new Error('This payment can no longer be cancelled.');
    p.status = 'cancelled';
    this.changed(p);
  }
  async proofUrl(path: string) {
    return this.proofs.get(path) ?? 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="100%" height="100%" fill="#1e293b"/><text x="50%" y="50%" fill="#94a3b8" font-family="sans-serif" font-size="14" text-anchor="middle">Demo: picture kept only in the tab it was sent from</text></svg>');
  }
  watchPayments(cb: (p: Payment) => void) { this.payWatchers.add(cb); return () => { this.payWatchers.delete(cb); }; }

  async adminStats(): Promise<AdminStats> {
    const paid = this.payments.filter((p) => p.status === 'approved');
    const month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0);
    return this.delay({ users: 3, newUsers7d: 1, pro: (await this.getPlan()).plan === 'pro' ? 2 : 1, pending: this.payments.filter((p) => p.status === 'pending').length,
      revenueMonth: paid.filter((p) => Date.parse(p.reviewedAt ?? '') >= month.getTime()).reduce((s, p) => s + p.amount, 0),
      revenueTotal: paid.reduce((s, p) => s + p.amount, 0), devices: this.db.devices.length, online: this.db.devices.filter((d) => d.status === 'online').length });
  }
  async adminPayments(status?: PaymentStatus) {
    const list = this.payments.filter((p) => !status || p.status === status);
    return this.delay([...list.filter((p) => p.status === 'pending').reverse(), ...list.filter((p) => p.status !== 'pending')]);
  }
  async reviewPayment(id: string, approve: boolean, note?: string) {
    const p = this.payments.find((x) => x.id === id);
    if (!p) throw new Error('Payment not found.');
    if (p.status !== 'pending') throw new Error(`This payment was already ${p.status}.`);
    if (!approve && !note?.trim()) throw new Error('Write the reason, so the user knows what to fix.');
    p.reviewedAt = new Date().toISOString();
    if (approve) {
      const plan = await this.getPlan();
      const from = plan.plan === 'pro' ? (plan.proUntil ?? null) : Date.now();
      if (from !== null || plan.plan !== 'pro') {
        const d = new Date(Math.max(from ?? Date.now(), Date.now())); d.setMonth(d.getMonth() + p.months);
        this.db.proUntil = d.getTime();
      }
      this.db.plan = 'pro';
      p.status = 'approved'; p.proUntil = this.db.proUntil ? new Date(this.db.proUntil).toISOString() : null;
      this.log('approve_payment', `${p.method} ${p.amount} ${p.currency}, ${p.months} month(s), ref ${p.reference}`);
    } else {
      p.status = 'rejected'; p.note = note!.trim();
      this.log('reject_payment', `ref ${p.reference}: ${p.note}`);
    }
    this.changed(p);
  }
  async adminUsers(search?: string): Promise<AdminUser[]> {
    const plan = await this.getPlan();
    const paid = this.payments.filter((p) => p.status === 'approved').reduce((s, p) => s + p.amount, 0);
    const now = new Date().toISOString();
    const users: AdminUser[] = [
      { id: 'demo-user', email: 'operator@jbards.io', displayName: 'operator', plan: plan.plan, proUntil: plan.proUntil ? new Date(plan.proUntil).toISOString() : null,
        isAdmin: true, suspended: false, createdAt: now, lastSignInAt: now, projects: this.db.templates.length, devices: this.db.devices.length, messages: 1240, paid },
      { id: 'demo-2', email: 'maria@example.com', displayName: 'Maria (sample)', plan: 'pro', proUntil: new Date(Date.now() + 40 * 864e5).toISOString(),
        isAdmin: false, suspended: false, createdAt: now, lastSignInAt: now, projects: 2, devices: 5, messages: 18200, paid: 549 },
      { id: 'demo-3', email: 'ben@example.com', displayName: 'Ben (sample)', plan: 'free', proUntil: null,
        isAdmin: false, suspended: false, createdAt: now, lastSignInAt: null, projects: 1, devices: 1, messages: 300, paid: 0 },
    ];
    const q = (search ?? '').toLowerCase();
    return this.delay(users.filter((u) => !q || u.email.includes(q) || (u.displayName ?? '').toLowerCase().includes(q)));
  }
  async adminSetPlan(userId: string, plan: PlanName, months: number | null) {
    if (userId !== 'demo-user') throw new Error('Demo: sample users can\'t be changed. Try it on your own account (operator).');
    this.db.plan = plan;
    if (plan === 'free' || months === null) this.db.proUntil = null;
    else { const cur = (await this.getPlan()).proUntil; const d = new Date(Math.max(cur ?? Date.now(), Date.now())); d.setMonth(d.getMonth() + months); this.db.proUntil = d.getTime(); }
    this.log('set_plan', plan + (months ? ` +${months} month(s)` : ''));
    this.persist();
  }
  async adminSuspend(_userId: string, _on: boolean) { throw new Error('Demo: suspending works on the real server.'); }
  async saveBilling(b: BillingSettings) {
    if (b.methods.some((m) => m.enabled && (!m.number.trim() || !m.accountName.trim()))) throw new Error('Payment methods: each needs an account name and number before it can be turned on.');
    this.db.billing = structuredClone(b);
    this.log('billing_settings', '');
    this.persist();
  }
  async uploadQr(file: File) {
    return new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('Could not read the picture.')); r.readAsDataURL(file); });
  }
  async adminLog() { return this.delay(this.db.adminLog ?? []); }

  /* ---------- camera (demo: drawn pictures, kept only in this tab) ---------- */
  private photos: Photo[] = [];
  private liveSeq = new Map<string, number>();
  private liveTimers = new Map<string, { timer: ReturnType<typeof setInterval>; until: number }>();
  private camWatchers = new Set<{ deviceId: string; onPhoto: (p: Photo) => void; onLive: (seq: number) => void }>();
  async listPhotos(deviceId: string, limit = 24) { return this.delay(this.photos.filter((p) => p.deviceId === deviceId).slice(0, limit)); }
  async photoUrl(path: string) { return path; }
  async deletePhoto(id: string) { this.photos = this.photos.filter((p) => p.id !== id); }
  async liveFrame(deviceId: string) { return this.liveSeq.has(deviceId) ? drawDemoFrame(this.deviceName(deviceId), true) : null; }
  watchCamera(deviceId: string, onPhoto: (p: Photo) => void, onLive: (seq: number) => void) {
    const w = { deviceId, onPhoto, onLive };
    this.camWatchers.add(w);
    return () => { this.camWatchers.delete(w); };
  }
  private deviceName(id: string) { return this.db.devices.find((d) => d.id === id)?.name ?? 'Camera'; }
  private demoPhoto(deviceId: string, reason: string) {
    const now = new Date();
    const p: Photo = { id: uid('photo-'), deviceId, path: drawDemoFrame(this.deviceName(deviceId), false), bytes: 42_000, reason,
      createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 86_400_000).toISOString() };
    this.photos = [p, ...this.photos].slice(0, 60);
    for (const w of this.camWatchers) if (w.deviceId === deviceId) w.onPhoto(p);
  }
  private demoLive(deviceId: string, on: boolean) {
    const cur = this.liveTimers.get(deviceId);
    if (!on) { if (cur) clearInterval(cur.timer); this.liveTimers.delete(deviceId); return; }
    if (cur) { cur.until = Date.now() + 45_000; return; }
    const entry = { until: Date.now() + 45_000, timer: setInterval(() => {
      if (Date.now() > entry.until) { clearInterval(entry.timer); this.liveTimers.delete(deviceId); return; }
      const seq = (this.liveSeq.get(deviceId) ?? 0) + 1;
      this.liveSeq.set(deviceId, seq);
      for (const w of this.camWatchers) if (w.deviceId === deviceId) w.onLive(seq);
    }, 500) };
    this.liveTimers.set(deviceId, entry);
  }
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
      else if (act.type === 'sms') this.event('info', 'SMS_QUEUED', `Demo: an SMS to ${act.to} would be sent by the board's GSM module`, deviceId);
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
      if (Date.now() - (this.simulated.get(d.id) ?? 0) < 15_000) continue;   // the simulator drives it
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

/** A made-up camera picture for demo mode: a little yard scene with the time on it. */
function drawDemoFrame(name: string, live: boolean): string {
  const c = document.createElement('canvas');
  c.width = 640; c.height = 480;
  const g = c.getContext('2d')!;
  const t = Date.now() / 1000;
  const sky = g.createLinearGradient(0, 0, 0, 300);
  sky.addColorStop(0, '#1e3a5f'); sky.addColorStop(1, '#6b8fb5');
  g.fillStyle = sky; g.fillRect(0, 0, 640, 300);
  g.fillStyle = '#3f5f2f'; g.fillRect(0, 300, 640, 180);
  g.fillStyle = '#8a6a4a'; g.fillRect(380, 170, 180, 140);                 // house
  g.fillStyle = '#5a3a2a'; g.beginPath(); g.moveTo(370, 175); g.lineTo(470, 110); g.lineTo(570, 175); g.fill();
  g.fillStyle = '#f5d76e'; g.fillRect(410, 200, 40, 34);                    // window
  g.fillStyle = '#2b2b2b'; g.fillRect(480, 240, 44, 70);                    // door
  const x = 60 + ((t * 40) % 300);                                          // a walking dot
  g.fillStyle = '#e2e8f0'; g.beginPath(); g.arc(x, 330 + Math.sin(t * 6) * 4, 14, 0, Math.PI * 2); g.fill();
  g.fillRect(x - 10, 344, 20, 40);
  g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, 440, 640, 40);
  g.fillStyle = '#fff'; g.font = '20px monospace';
  g.fillText(`${name} · ${new Date().toLocaleTimeString()}`, 14, 467);
  g.fillStyle = live ? '#ef4444' : '#ff5b1f';
  g.fillText(live ? '● LIVE (demo)' : 'DEMO PHOTO', 470, 30);
  return c.toDataURL('image/jpeg', 0.8);
}
