import { createClient, SupabaseClient, User } from '@supabase/supabase-js';
import {
  AgentMessage, AgentReply, AgentRequest, ApiToken, Automation, Device, DeviceEvent, Template, TelemetryPoint, UserProfile, newApiToken, newAppKey,
} from '../models';
import { IotBackend, LiveChange, SupabaseSettings } from './backend';
import { PLAN_LIMITS, PlanInfo, planInfo } from '../plans';

/* ---------- row <-> model mappers (DB is snake_case) ---------- */
type Row = Record<string, any>;

const toTemplate = (r: Row): Template => ({
  id: r['id'], name: r['name'], description: r['description'] ?? '', hardware: r['hardware'],
  connection: r['connection'], icon: r['icon'], color: r['color'],
  datastreams: r['datastreams'] ?? [], widgets: r['widgets'] ?? [],
  appId: r['app_id'] ?? '', appKey: r['app_key'] ?? '', createdAt: r['created_at'],
  ...(r['io_config'] !== undefined ? { io: r['io_config'] ?? {} } : {}),
});
const fromTemplate = (t: Template): Row => ({
  id: t.id, name: t.name, description: t.description, hardware: t.hardware, connection: t.connection,
  icon: t.icon, color: t.color, datastreams: t.datastreams, widgets: t.widgets, updated_at: new Date().toISOString(),
  ...(t.io !== undefined ? { io_config: t.io } : {}),   // only once the database has the column
});
const toDevice = (r: Row): Device => ({
  id: r['id'], templateId: r['template_id'], name: r['name'], authToken: r['auth_token'], hardwareId: r['hardware_id'] ?? null, status: r['status'],
  lastSeenAt: r['last_seen_at'], firmwareVersion: r['firmware_version'], chip: r['chip'] ?? null, ip: r['ip'],
  lat: r['lat'], lng: r['lng'], tags: r['tags'] ?? [], createdAt: r['created_at'],
  ...(r['contacts'] !== undefined ? { contacts: r['contacts'] ?? {} } : {}),   // once the database has the column
});
const toEvent = (r: Row): DeviceEvent => ({
  id: r['id'], deviceId: r['device_id'], level: r['level'], code: r['code'], message: r['message'],
  createdAt: r['created_at'], acknowledged: r['acknowledged'],
});
const toAutomation = (r: Row): Automation => ({
  id: r['id'], name: r['name'], enabled: r['enabled'], trigger: r['trigger'], actions: r['actions'] ?? [],
  cooldownSec: r['cooldown_sec'], lastTriggeredAt: r['last_triggered_at'], createdAt: r['created_at'],
});
const toApiToken = (r: Row): ApiToken => ({
  id: r['id'], name: r['name'], prefix: r['prefix'], readOnly: !!r['read_only'], createdAt: r['created_at'], lastUsedAt: r['last_used_at'],
});
const toProfile = (u: User): UserProfile => ({
  id: u.id, email: u.email ?? '', displayName: (u.user_metadata?.['display_name'] as string) || (u.email ?? '').split('@')[0],
});

/** Plain-language messages for people who have never seen an auth error. */
function friendlyAuthError(msg: string): string {
  const m = msg.toLowerCase();
  if (m.includes('invalid login credentials')) return 'That email and password don’t match. Try again or reset your password.';
  if (m.includes('email not confirmed')) return 'Please confirm your email first — we sent you a link when you signed up.';
  if (m.includes('already registered')) return 'An account with this email already exists. Sign in instead.';
  if (m.includes('rate limit')) return 'Too many attempts. Please wait a minute and try again.';
  if (m.includes('password should be')) return 'Choose a longer password (at least 6 characters).';
  return msg;
}

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export class SupabaseBackend implements IotBackend {
  readonly mode = 'supabase' as const;
  private readonly sb: SupabaseClient;

  constructor(private readonly settings: SupabaseSettings) {
    this.sb = createClient(settings.url, settings.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true },
      realtime: { params: { eventsPerSecond: 20 } },
    });
  }

  /* ---------- auth ---------- */
  async currentUser() {
    const { data } = await this.sb.auth.getSession();
    return data.session?.user ? toProfile(data.session.user) : null;
  }
  async signIn(email: string, password: string) {
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw new Error(friendlyAuthError(error.message));
    return toProfile(data.user);
  }
  async signUp(email: string, password: string, displayName: string) {
    const { data, error } = await this.sb.auth.signUp({
      email, password, options: { data: { display_name: displayName }, emailRedirectTo: location.origin + '/login' },
    });
    if (error) throw new Error(friendlyAuthError(error.message));
    // Email confirmation is on: no session until the user clicks the link.
    if (!data.session) return null;
    return toProfile(data.user!);
  }
  async sendPasswordReset(email: string) {
    const { error } = await this.sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/reset-password' });
    if (error) throw new Error(friendlyAuthError(error.message));
  }
  async updatePassword(password: string) {
    const { error } = await this.sb.auth.updateUser({ password });
    if (error) throw new Error(friendlyAuthError(error.message));
  }
  async signOut() { await this.sb.auth.signOut(); }
  onAuthChange(cb: (u: UserProfile | null) => void) {
    this.sb.auth.onAuthStateChange((_e, s) => cb(s?.user ? toProfile(s.user) : null));
  }

  /* ---------- templates ---------- */
  async listTemplates() {
    return check(await this.sb.from('templates').select('*').order('created_at')).map(toTemplate);
  }
  async saveTemplate(t: Template) {
    return toTemplate(check(await this.sb.from('templates').upsert(fromTemplate(t)).select().single()));
  }
  async rotateAppKey(id: string) {
    return toTemplate(check(await this.sb.from('templates').update({ app_key: newAppKey() }).eq('id', id).select().single()));
  }
  async deleteTemplate(id: string) {
    const { error } = await this.sb.from('templates').delete().eq('id', id);
    if (error) throw new Error(error.code === '23503' ? 'Delete the devices in this project first.' : error.message);
  }

  /* ---------- devices ---------- */
  async listDevices() {
    return check(await this.sb.from('devices').select('*').order('created_at')).map(toDevice);
  }
  async createDevice(templateId: string, name: string, tags: string[]) {
    return toDevice(check(await this.sb.from('devices').insert({ template_id: templateId, name, tags }).select().single()));
  }
  async updateDevice(d: Device) {
    return toDevice(check(await this.sb.from('devices')
      .update({ name: d.name, tags: d.tags, lat: d.lat, lng: d.lng, template_id: d.templateId, ...(d.contacts !== undefined ? { contacts: d.contacts } : {}) })
      .eq('id', d.id).select().single()));
  }
  async deleteDevice(id: string) {
    check(await this.sb.from('devices').delete().eq('id', id));
  }
  async rotateToken(id: string) {
    const token = crypto.randomUUID().replaceAll('-', '');
    return toDevice(check(await this.sb.from('devices').update({ auth_token: token }).eq('id', id).select().single()));
  }

  /* ---------- state & telemetry ---------- */
  async loadState() {
    const rows = check(await this.sb.from('device_state').select('device_id,pin,value'));
    const out: Record<string, Record<number, string>> = {};
    for (const r of rows as Row[]) (out[r['device_id']] ??= {})[r['pin']] = r['value'];
    return out;
  }
  async writePin(deviceId: string, pin: number, value: string) {
    check(await this.sb.from('device_state').upsert({ device_id: deviceId, pin, value, source: 'app', updated_at: new Date().toISOString() }));
  }
  async history(deviceId: string, pin: number, fromMs: number): Promise<TelemetryPoint[]> {
    const rangeSec = (Date.now() - fromMs) / 1000;
    const bucket = Math.max(5, Math.round(rangeSec / 240));      // ≈240 points per series
    const { data, error } = await this.sb.rpc('telemetry_series', {
      p_device: deviceId, p_pin: pin, p_from: new Date(fromMs).toISOString(), p_bucket_seconds: bucket,
    });
    if (error) throw new Error(error.message);
    return (data as Row[]).map((r) => ({ t: Date.parse(r['t']), v: Number(r['v']) }));
  }

  subscribe(cb: (c: LiveChange) => void) {
    const ch = this.sb.channel('jb-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'device_state' }, (p) => {
        const r = p.new as Row;
        if (r?.['device_id']) cb({ kind: 'state', deviceId: r['device_id'], pin: r['pin'], value: r['value'], at: Date.parse(r['updated_at']) });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'devices' }, (p) => {
        const r = p.new as Row;
        if (r?.['id']) cb({ kind: 'device', device: toDevice(r) });
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'events' }, (p) => {
        cb({ kind: 'event', event: toEvent(p.new as Row) });
      })
      .subscribe();
    return () => { this.sb.removeChannel(ch); };
  }

  /* ---------- events ---------- */
  async listEvents(limit = 200) {
    return check(await this.sb.from('events').select('*').order('created_at', { ascending: false }).limit(limit)).map(toEvent);
  }
  async acknowledge(ids: string[]) {
    if (ids.length) check(await this.sb.from('events').update({ acknowledged: true }).in('id', ids));
  }

  /* ---------- automations ---------- */
  async listAutomations() {
    return check(await this.sb.from('automations').select('*').order('created_at')).map(toAutomation);
  }
  async saveAutomation(a: Automation) {
    const row = { id: a.id, name: a.name, enabled: a.enabled, trigger: a.trigger, actions: a.actions, cooldown_sec: a.cooldownSec };
    return toAutomation(check(await this.sb.from('automations').upsert(row).select().single()));
  }
  async deleteAutomation(id: string) {
    check(await this.sb.from('automations').delete().eq('id', id));
  }

  /* ---------- API tokens ---------- */
  async listApiTokens() {
    return check(await this.sb.from('api_tokens').select('id,name,prefix,read_only,created_at,last_used_at').order('created_at')).map(toApiToken);
  }
  async createApiToken(name: string, readOnly: boolean) {
    const t = await newApiToken();
    const row = check(await this.sb.from('api_tokens').insert({ name, token_hash: t.hash, prefix: t.prefix, read_only: readOnly })
      .select('id,name,prefix,read_only,created_at,last_used_at').single());
    return { token: t.token, info: toApiToken(row as unknown as Row) };
  }
  async deleteApiToken(id: string) {
    check(await this.sb.from('api_tokens').delete().eq('id', id));
  }

  /* ---------- plans & AI agent ---------- */
  async getPlan(): Promise<PlanInfo> {
    const { data, error } = await this.sb.rpc('jb_my_plan');
    if (error || !data) return planInfo('free', 0, 0, 0, false);   // database without migration 0009: nothing limited
    const r = data as Row;
    const plan = r['plan'] === 'pro' ? 'pro' : 'free';
    return { ...planInfo(plan, Number(r['messages'] ?? 0), Number(r['ai_tokens'] ?? 0), Number(r['ai_cost'] ?? 0)), limits: {
      datastreams: r['limits']?.['datastreams'] ?? null,
      messages: Number(r['limits']?.['messages'] ?? PLAN_LIMITS[plan].messages),
      aiTokens: Number(r['limits']?.['ai_tokens'] ?? PLAN_LIMITS[plan].aiTokens),
    } };
  }
  async agentChat(req: AgentRequest, onMessage?: (m: AgentMessage) => void): Promise<AgentReply> {
    const { data: s } = await this.sb.auth.getSession();
    if (!s.session) throw new Error('Please sign in again.');
    const res = await fetch(`${this.settings.url.replace(/\/$/, '')}/functions/v1/agent-chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.session.access_token}`, apikey: this.settings.anonKey },
      body: JSON.stringify({ ...req, stream: true }),
    }).catch(() => { throw new Error('Could not reach the server. Check your internet connection.'); });
    if (res.status === 404) throw new Error('The AI agent is not installed on the server yet. The owner must run: supabase functions deploy agent-chat');

    // An older server answers with one JSON object instead of a live stream.
    if (!(res.headers.get('content-type') ?? '').includes('ndjson') || !res.body) {
      const b = await res.json().catch(() => null);
      if (!res.ok || !b || b.error) throw new Error(b?.error ?? `Server error (HTTP ${res.status})`);
      return b as AgentReply;
    }

    // Live: one JSON line per event; the last one is { type: 'done', status, body }.
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let done: { status: number; body: AgentReply & { error?: string } } | null = null;
    const line = (l: string) => {
      if (!l.trim()) return;
      let ev: { type?: string; message?: AgentMessage; status?: number; body?: AgentReply & { error?: string } };
      try { ev = JSON.parse(l); } catch { return; }
      if (ev.type === 'message' && ev.message) onMessage?.(ev.message);
      if (ev.type === 'done') done = { status: ev.status ?? 500, body: ev.body as AgentReply & { error?: string } };
    };
    for (;;) {
      const { value, done: end } = await reader.read();
      if (value) {
        buf += dec.decode(value, { stream: true });
        const parts = buf.split('\n'); buf = parts.pop() ?? '';
        parts.forEach(line);
      }
      if (end) break;
    }
    line(buf);
    const fin = done as { status: number; body: AgentReply & { error?: string } } | null;
    if (!fin) throw new Error('The connection to the AI agent was cut. Check the chat, then try again.');
    if (fin.status !== 200 || fin.body?.error) throw new Error(fin.body?.error ?? `Server error (HTTP ${fin.status})`);
    return fin.body;
  }
}
