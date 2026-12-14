import { Injectable, computed, inject, signal } from '@angular/core';
import { IOT_BACKEND, LiveChange } from '../backend/backend';
import {
  AgentMessage, AgentRequest, Automation, Device, DeviceEvent, Template, TelemetryPoint, ShareRole, IoModule } from '../models';
import { PlanInfo, PlanName, planProblem } from '../plans';
import { ToastService } from './toast';

/**
 * Single source of truth for the UI (signal-based store).
 * Components read signals; all mutations go through methods here,
 * which call the backend and reconcile with realtime pushes.
 */
@Injectable({ providedIn: 'root' })
export class IotStore {
  private readonly api = inject(IOT_BACKEND);
  private readonly toast = inject(ToastService);
  private unsub?: () => void;

  readonly mode = this.api.mode;
  readonly loaded = signal(false);
  readonly templates = signal<Template[]>([]);
  readonly devices = signal<Device[]>([]);
  readonly events = signal<DeviceEvent[]>([]);
  readonly automations = signal<Automation[]>([]);
  /** deviceId → pin → value */
  readonly state = signal<Record<string, Record<number, string>>>({});
  /** Short rolling buffer for sparklines: `${device}:${pin}` → points */
  readonly sparks = signal<Record<string, TelemetryPoint[]>>({});
  /** Messages per minute, used by the throughput meter. */
  readonly msgRate = signal(0);
  private msgCount = 0;

  /** Free / Pro and this month's usage; null until loaded. */
  readonly plan = signal<PlanInfo | null>(null);
  /** Free plan limits apply (false while loading, and on servers without the plans update). */
  readonly limited = computed(() => { const p = this.plan(); return !!p && p.ready && p.plan === 'free'; });
  readonly isPro = computed(() => this.plan()?.plan === 'pro');

  readonly onlineCount = computed(() => this.devices().filter((d) => d.status === 'online').length);
  readonly unackedAlerts = computed(() => this.events().filter((e) => !e.acknowledged && e.level !== 'info').length);
  readonly templateMap = computed(() => new Map(this.templates().map((t) => [t.id, t])));
  readonly deviceMap = computed(() => new Map(this.devices().map((d) => [d.id, d])));

  async init() {
    if (this.loaded()) return;
    try {
      const [templates, devices, events, automations, state] = await Promise.all([
        this.api.listTemplates(), this.api.listDevices(), this.api.listEvents(),
        this.api.listAutomations(), this.api.loadState(),
      ]);
      this.templates.set(templates);
      this.devices.set(devices);
      this.events.set(events);
      this.automations.set(automations);
      this.state.set(state);
      this.unsub = this.api.subscribe((c) => this.onLive(c));
      setInterval(() => { this.msgRate.set(this.msgCount * 12); this.msgCount = 0; }, 5_000);
      setInterval(() => { if (this.devices().some((d) => d.sharedRole)) this.reloadData(); }, 30_000);
      this.loaded.set(true);
      this.refreshPlan();
    } catch (e) {
      this.toast.error('Could not load workspace', (e as Error).message);
    }
  }

  reset() {
    this.unsub?.();
    this.plan.set(null);
    this.loaded.set(false);
    this.templates.set([]); this.devices.set([]); this.events.set([]); this.automations.set([]); this.state.set({});
  }

  private onLive(c: LiveChange) {
    this.msgCount++;
    if (c.kind === 'state') {
      this.state.update((s) => ({ ...s, [c.deviceId]: { ...(s[c.deviceId] ?? {}), [c.pin]: c.value } }));
      const n = Number(c.value);
      if (!Number.isNaN(n) && c.value.trim() !== '') {
        const key = `${c.deviceId}:${c.pin}`;
        this.sparks.update((s) => ({ ...s, [key]: [...(s[key] ?? []), { t: c.at, v: n }].slice(-60) }));
      }
    } else if (c.kind === 'device') {
      this.devices.update((list) => {
        const i = list.findIndex((d) => d.id === c.device.id);
        if (i < 0) {
          if (this.loaded() && c.device.hardwareId) this.toast.success('New device connected', `${c.device.name} added itself to your account.`);
          return [...list, c.device];
        }
        const copy = [...list]; copy[i] = { ...copy[i], ...c.device }; return copy;
      });
    } else if (c.kind === 'event') {
      this.events.update((list) => [c.event, ...list.filter((e) => e.id !== c.event.id)].slice(0, 500));
      if (c.event.level !== 'info') this.toast.show(c.event.level === 'critical' ? 'error' : 'warning', c.event.code.replaceAll('_', ' '), c.event.message);
    }
  }

  private lastViewOnly = 0;
  private viewOnlyToast() {
    if (Date.now() - this.lastViewOnly < 4000) return;
    this.lastViewOnly = Date.now();
    this.toast.show('warning', 'View only', 'This device was shared with you as a viewer. Ask the owner for editor access to control it.');
  }

  /** Your own projects (shared projects are read-only and hidden from the Projects page). */
  readonly ownTemplates = computed(() => this.templates().filter((t) => !t.shared));
  /** Your own devices (not shared with you). */
  readonly ownDevices = computed(() => this.devices().filter((d) => !d.sharedRole));

  /* ---------- sharing ---------- */
  listShares(deviceId: string) { return this.api.listShares(deviceId); }

  simSync(token: string, values: Record<string, string>, since: string | null) { return this.api.simSync(token, values, since); }

  /* Internet modules and secrets */
  netTest(m: IoModule) { return this.api.netTest(m); }
  netRuns(templateId: string) { return this.api.netRuns(templateId); }
  hookList(templateId: string) { return this.api.hookList(templateId); }
  hookSetup(templateId: string, moduleId: string) { return this.api.hookSetup(templateId, moduleId); }
  hookLog(hookId: string) { return this.api.hookLog(hookId); }
  smsLog(limit?: number) { return this.api.smsLog(limit); }
  listSecrets() { return this.api.listSecrets(); }
  saveSecret(name: string, value: string) { return this.api.saveSecret(name, value); }
  deleteSecret(name: string) { return this.api.deleteSecret(name); }
  async shareDevice(deviceId: string, email: string, role: ShareRole) {
    const s = await this.api.shareDevice(deviceId, email, role);
    this.toast.success('Shared', `${s.email} can now ${role === 'editor' ? 'see and control' : 'see'} this device after signing in with that email.`);
    return s;
  }
  updateShare(id: string, role: ShareRole) { return this.api.updateShare(id, role); }
  removeShare(id: string) { return this.api.removeShare(id); }
  async leaveDevice(deviceId: string) {
    await this.api.leaveDevice(deviceId);
    this.devices.update((l) => l.filter((d) => d.id !== deviceId));
  }

  /* ---------- plan & AI agent ---------- */
  async refreshPlan() {
    try { this.plan.set(await this.api.getPlan()); } catch { /* keep the last known plan */ }
  }
  async setDemoPlan(plan: PlanName) {
    await this.api.setDemoPlan?.(plan);
    await this.refreshPlan();
  }
  /** One turn of the AI chat. Errors are thrown to the chat page, which shows them in the conversation. */
  async agentChat(req: AgentRequest, onMessage?: (m: AgentMessage) => void) {
    let changed = false;   // a tool ran: the AI may have changed projects, devices or automations
    try {
      const reply = await this.api.agentChat(req, (m) => { if (m.role === 'tool' && !m.isError) changed = true; onMessage?.(m); });
      if (reply.messages.some((m) => m.role === 'tool' && !m.isError)) changed = true;
      return reply;
    } finally {
      if (changed) await this.reloadData();
      this.refreshPlan();
    }
  }
  /** Re-reads projects, devices and automations (after changes made outside this page). */
  async reloadData() {
    try {
      const [templates, devices, automations] = await Promise.all([this.api.listTemplates(), this.api.listDevices(), this.api.listAutomations()]);
      this.templates.set(templates); this.devices.set(devices); this.automations.set(automations);
    } catch { /* the next realtime update or page load will catch up */ }
  }

  /* ---------- reads ---------- */
  value(deviceId: string, pin: number | undefined): string | undefined {
    return pin === undefined ? undefined : this.state()[deviceId]?.[pin];
  }
  history(deviceId: string, pin: number, fromMs: number) { return this.api.history(deviceId, pin, fromMs); }

  /* ---------- writes ---------- */
  async writePin(deviceId: string, pin: number, value: string) {
    if (this.deviceMap().get(deviceId)?.sharedRole === 'viewer') {
      this.viewOnlyToast();
      return;
    }
    // Optimistic update keeps controls snappy; realtime echo reconciles.
    this.state.update((s) => ({ ...s, [deviceId]: { ...(s[deviceId] ?? {}), [pin]: value } }));
    try { await this.api.writePin(deviceId, pin, value); }
    catch (e) { this.toast.error('Write failed', (e as Error).message); }
  }

  async saveTemplate(t: Template) {
    if (this.limited()) {
      const why = planProblem('free', t, this.templateMap().get(t.id));
      if (why) { this.toast.error('Needs Pro', why); return null; }
    }
    const saved = await this.guard(() => this.api.saveTemplate(t), 'Project saved');
    if (saved) this.templates.update((l) => upsert(l, saved));
    return saved;
  }
  async rotateAppKey(id: string) {
    const t = await this.guard(() => this.api.rotateAppKey(id), 'New App Key created');
    if (t) this.templates.update((l) => upsert(l, t));
    return t;
  }
  async deleteTemplate(id: string) {
    const ok = await this.guard(() => this.api.deleteTemplate(id).then(() => true), 'Project deleted');
    if (ok) this.templates.update((l) => l.filter((t) => t.id !== id));
    return !!ok;
  }
  newTemplate(): Template {
    return {
      id: crypto.randomUUID(), name: 'My new project', description: '', hardware: 'ESP32', connection: 'WiFi',
      icon: 'chip', color: '#ff5b1f', datastreams: [], widgets: [], appId: '', appKey: '', createdAt: new Date().toISOString(),
    };
  }

  async createDevice(templateId: string, name: string, tags: string[]) {
    const d = await this.guard(() => this.api.createDevice(templateId, name, tags), 'Device created');
    if (d) this.devices.update((l) => upsert(l, d));
    return d;
  }
  async updateDevice(d: Device) {
    const saved = await this.guard(() => this.api.updateDevice(d), 'Device updated');
    if (saved) this.devices.update((l) => upsert(l, saved));
  }
  async deleteDevice(id: string) {
    const ok = await this.guard(() => this.api.deleteDevice(id).then(() => true), 'Device deleted');
    if (ok) {
      this.devices.update((l) => l.filter((d) => d.id !== id));
      this.automations.update((l) => l.filter((a) => !('deviceId' in a.trigger) || a.trigger.deviceId !== id));
    }
    return !!ok;
  }
  async rotateToken(id: string) {
    const d = await this.guard(() => this.api.rotateToken(id), 'New auth token generated');
    if (d) this.devices.update((l) => upsert(l, d));
  }

  async acknowledge(ids: string[]) {
    await this.api.acknowledge(ids);
    this.events.update((l) => l.map((e) => (ids.includes(e.id) ? { ...e, acknowledged: true } : e)));
  }

  newAutomation(): Automation {
    const d = this.devices()[0];
    return {
      id: crypto.randomUUID(), name: 'New automation', enabled: true, cooldownSec: 0, createdAt: new Date().toISOString(),
      trigger: { type: 'datastream', deviceId: d?.id ?? '', pin: 0, op: '>', value: 0 },
      actions: [{ type: 'notify', level: 'info', message: '' }],
    };
  }
  async saveAutomation(a: Automation) {
    const saved = await this.guard(() => this.api.saveAutomation(a), 'Automation saved');
    if (saved) this.automations.update((l) => upsert(l, saved));
    return saved;
  }
  async toggleAutomation(a: Automation) {
    const saved = await this.guard(() => this.api.saveAutomation({ ...a, enabled: !a.enabled }));
    if (saved) this.automations.update((l) => upsert(l, saved));
  }
  async deleteAutomation(id: string) {
    const ok = await this.guard(() => this.api.deleteAutomation(id).then(() => true), 'Automation deleted');
    if (ok) this.automations.update((l) => l.filter((a) => a.id !== id));
  }

  private async guard<T>(fn: () => Promise<T>, success?: string): Promise<T | null> {
    try {
      const r = await fn();
      if (success) this.toast.success(success);
      return r;
    } catch (e) {
      this.toast.error('Something went wrong', (e as Error).message);
      return null;
    }
  }
}

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i < 0) return [...list, item];
  const copy = [...list]; copy[i] = item; return copy;
}

