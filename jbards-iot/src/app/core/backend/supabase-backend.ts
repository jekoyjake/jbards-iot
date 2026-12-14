import { createClient, SupabaseClient, User } from '@supabase/supabase-js';
import {
  AdminLogEntry, AdminStats, AdminUser, AgentMessage, AgentReply, AgentRequest, ApiToken, Automation, BillingSettings, Payment, Photo, PaymentRequest, PaymentStatus, Device, DeviceEvent, DeviceShare, ShareRole, HookInfo, HookLogEntry, IoModule, NetRun, NetTestResult, SecretInfo, SmsLogEntry, Template, TelemetryPoint, UserProfile, newApiToken, newAppKey,
} from '../models';
import { IotBackend, LiveChange, SupabaseSettings } from './backend';
import { PLAN_LIMITS, PlanInfo, planInfo, PlanName } from '../plans';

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
const toShare = (r: Row): DeviceShare => ({
  id: r['id'], deviceId: r['device_id'], email: r['email'], role: r['role'], createdAt: r['created_at'],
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

const toPayment = (r: Row): Payment => ({
  id: r['id'], ownerId: r['owner_id'], method: r['method'], months: r['months'], amount: Number(r['amount']), currency: r['currency'] ?? 'PHP',
  reference: r['reference'], proofPath: r['proof_path'], status: r['status'], note: r['note'] ?? null, createdAt: r['created_at'],
  reviewedAt: r['reviewed_at'] ?? null, proUntil: r['pro_until'] ?? null,
  ...(r['email'] !== undefined ? { email: r['email'], displayName: r['display_name'] ?? null } : {}),
});
const toAdminUser = (r: Row): AdminUser => ({
  id: r['id'], email: r['email'], displayName: r['display_name'] ?? null, plan: r['plan'] === 'pro' ? 'pro' : 'free', proUntil: r['pro_until'] ?? null,
  isAdmin: !!r['is_admin'], suspended: !!r['suspended'], createdAt: r['created_at'], lastSignInAt: r['last_sign_in_at'] ?? null,
  projects: Number(r['projects'] ?? 0), devices: Number(r['devices'] ?? 0), messages: Number(r['messages'] ?? 0), paid: Number(r['paid'] ?? 0),
});
/** Clear words for "the server needs database update 0011". */
const needsBilling = (m: string) => /jb_billing|jb_payments|jb_submit_payment|jb_admin|jb_review|schema cache|does not exist|Bucket not found/i.test(m)
  ? 'Payments are not set up on the server yet (database update 0011: supabase db push).' : m;
async function rpc<T>(sb: SupabaseClient, fn: string, args?: Row): Promise<T> {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(needsBilling(error.message));
  return data as T;
}
const ext = (f: File) => (f.type === 'image/png' ? 'png' : f.type === 'image/webp' ? 'webp' : 'jpg');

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
    const own = check(await this.sb.from('templates').select('*').order('created_at')).map(toTemplate);
    const shared = await this.sb.rpc('jb_shared_templates');   // not there before migration 0013: ignore
    const extra = ((shared.data ?? []) as Row[]).map((r) => ({ ...toTemplate(r), shared: true }));
    return [...own, ...extra.filter((t) => !own.some((o) => o.id === t.id))];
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
    const own = check(await this.sb.from('devices').select('*').order('created_at')).map(toDevice);
    const shared = await this.sb.rpc('jb_shared_devices');
    const extra = ((shared.data ?? []) as Row[]).map((r): Device => ({
      ...toDevice({ ...r, auth_token: '' }), sharedRole: r['shared_role'], sharedBy: r['shared_by'] ?? '',
    }));
    return [...own, ...extra.filter((d) => !own.some((o) => o.id === d.id))];
  }

  /* ---------- virtual device ---------- */
  async simSync(token: string, values: Record<string, string>, since: string | null) {
    const { data, error } = await this.sb.rpc('device_sync', { p_token: token, p_values: values, p_since: since, p_meta: {} });
    if (error) throw new Error(error.code === '28000' ? 'The board token changed: open the simulator again.' : error.message);
    return { serverTime: data.server_time as string, pins: (data.pins ?? {}) as Record<string, string> };
  }

  /* ---------- Internet modules ---------- */
  private fnUrl(path: string) { return `${this.settings.url.replace(/\/$/, '')}/functions/v1/${path}`; }
  async netTest(module: IoModule): Promise<NetTestResult> {
    const { data: s } = await this.sb.auth.getSession();
    if (!s.session) throw new Error('Please sign in again.');
    const res = await fetch(this.fnUrl('net/test'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.session.access_token}`, apikey: this.settings.anonKey },
      body: JSON.stringify({ module }),
    }).catch(() => { throw new Error('Could not reach the server.'); });
    if (res.status === 404) throw new Error('The Internet modules are not installed on the server yet. The owner must run: supabase functions deploy net --no-verify-jwt');
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.error ?? `Server error ${res.status}`);
    return body as NetTestResult;
  }
  async netRuns(templateId: string): Promise<NetRun[]> {
    const { data } = await this.sb.from('jb_net_runs').select('module_id,last_run_at,next_run_at,status,ms,fails').eq('template_id', templateId);
    return ((data ?? []) as Row[]).map((r) => ({ moduleId: r['module_id'], lastRunAt: r['last_run_at'], nextRunAt: r['next_run_at'], status: r['status'], ms: r['ms'], fails: r['fails'] }));
  }
  private toHook = (r: Row): HookInfo => ({ id: r['id'], moduleId: r['module_id'], url: this.fnUrl('net/hook/' + r['id']), lastAt: r['last_at'] ?? null, lastStatus: r['last_status'] ?? null });
  async hookList(templateId: string): Promise<HookInfo[]> {
    const { data } = await this.sb.from('jb_hooks').select('id,module_id,last_at,last_status').eq('template_id', templateId);
    return ((data ?? []) as Row[]).map(this.toHook);
  }
  async hookSetup(templateId: string, moduleId: string) {
    const { data, error } = await this.sb.rpc('jb_hook_setup', { p_template: templateId, p_module: moduleId });
    if (error) throw new Error(error.message.replace(/^PLAN_LIMIT: /, ''));
    return { hook: this.toHook({ id: data.id, module_id: moduleId }), secret: data.secret as string };
  }
  async hookLog(hookId: string): Promise<HookLogEntry[]> {
    const { data } = await this.sb.from('jb_hook_log').select('at,status,note').eq('hook_id', hookId).order('at', { ascending: false }).limit(20);
    return (data ?? []) as HookLogEntry[];
  }
  async smsLog(limit = 50): Promise<SmsLogEntry[]> {
    const { data } = await this.sb.from('jb_sms_outbox').select('id,device_id,phone,kind,status,error,created_at,sent_at').order('created_at', { ascending: false }).limit(limit);
    return ((data ?? []) as Row[]).map((r) => ({ id: r['id'], deviceId: r['device_id'], phone: r['phone'], kind: r['kind'], status: r['status'], error: r['error'], createdAt: r['created_at'], sentAt: r['sent_at'] }));
  }
  async listSecrets(): Promise<SecretInfo[]> {
    const { data, error } = await this.sb.from('jb_secrets').select('name,updated_at').order('name');
    if (error) return [];
    return ((data ?? []) as Row[]).map((r) => ({ name: r['name'], updatedAt: r['updated_at'] }));
  }
  async saveSecret(name: string, value: string) {
    const existing = await this.sb.from('jb_secrets').select('id').eq('name', name).maybeSingle();
    if (existing.data) check(await this.sb.from('jb_secrets').update({ value, updated_at: new Date().toISOString() }).eq('name', name));
    else check(await this.sb.from('jb_secrets').insert({ name, value }));
  }
  async deleteSecret(name: string) {
    check(await this.sb.from('jb_secrets').delete().eq('name', name));
  }

  /* ---------- sharing ---------- */
  async listShares(deviceId: string) {
    return (check(await this.sb.rpc('jb_device_shares', { p_device: deviceId })) as Row[]).map(toShare);
  }
  async shareDevice(deviceId: string, email: string, role: ShareRole) {
    const { data, error } = await this.sb.from('device_shares').insert({ device_id: deviceId, email, role }).select().single();
    if (error) throw new Error(error.code === '23505' ? 'This device is already shared with that email.' : error.message.replace(/^PLAN_LIMIT: /, ''));
    return toShare(data as Row);
  }
  async updateShare(id: string, role: ShareRole) {
    check(await this.sb.from('device_shares').update({ role }).eq('id', id));
  }
  async removeShare(id: string) {
    check(await this.sb.from('device_shares').delete().eq('id', id));
  }
  async leaveDevice(deviceId: string) {
    check(await this.sb.from('device_shares').delete().eq('device_id', deviceId));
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
    return { ...planInfo(plan, Number(r['messages'] ?? 0), Number(r['ai_tokens'] ?? 0), Number(r['ai_cost'] ?? 0)),
      proUntil: plan === 'pro' && r['pro_until'] ? Date.parse(r['pro_until']) : null,
      isAdmin: !!r['is_admin'], suspended: !!r['suspended'],
      limits: {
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
    const type = res.headers.get('content-type') ?? '';
    if (!(type.includes('ndjson') || type.includes('event-stream')) || !res.body) {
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
      if (l.startsWith('data:')) l = l.slice(5);       // server-sent events; older servers send bare JSON lines
      if (!l.trim() || l.startsWith(':')) return;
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

  /* ---------- paying for Pro ---------- */
  async getBilling(): Promise<BillingSettings> {
    const { data, error } = await this.sb.from('jb_billing').select('*').eq('id', 1).maybeSingle();
    if (error || !data) throw new Error(needsBilling(error?.message ?? 'jb_billing'));
    return { currency: data.currency ?? 'PHP', prices: data.prices ?? [], methods: data.methods ?? [] };
  }
  async myPayments() {
    const { data: s } = await this.sb.auth.getSession();
    const { data, error } = await this.sb.from('jb_payments').select('*').eq('owner_id', s.session?.user.id ?? '').order('created_at', { ascending: false }).limit(50);
    if (error) throw new Error(needsBilling(error.message));
    return (data ?? []).map(toPayment);
  }
  async uploadProof(file: File) {
    const { data: s } = await this.sb.auth.getSession();
    const uid = s.session?.user.id;
    if (!uid) throw new Error('Please sign in again.');
    const path = `${uid}/${Date.now()}.${ext(file)}`;
    const { error } = await this.sb.storage.from('payment-proofs').upload(path, file, { contentType: file.type || 'image/jpeg', upsert: false });
    if (error) throw new Error(needsBilling(error.message));
    return path;
  }
  async submitPayment(req: PaymentRequest) {
    return toPayment(await rpc<Row>(this.sb, 'jb_submit_payment', { p_method: req.method, p_months: req.months, p_reference: req.reference, p_proof_path: req.proofPath }));
  }
  async cancelPayment(id: string) { await rpc(this.sb, 'jb_cancel_payment', { p_id: id }); }
  async proofUrl(path: string) {
    const { data, error } = await this.sb.storage.from('payment-proofs').createSignedUrl(path, 600);
    if (error || !data) throw new Error(error?.message ?? 'Could not open the picture.');
    return data.signedUrl;
  }
  watchPayments(cb: (p: Payment) => void) {
    const ch = this.sb.channel('jb-payments')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'jb_payments' }, (p) => { if (p.new && (p.new as Row)['id']) cb(toPayment(p.new as Row)); })
      .subscribe();
    return () => { this.sb.removeChannel(ch); };
  }

  /* ---------- admins ---------- */
  async adminStats(): Promise<AdminStats> {
    const r = await rpc<Row>(this.sb, 'jb_admin_stats');
    return { users: Number(r['users']), newUsers7d: Number(r['new_users_7d']), pro: Number(r['pro']), pending: Number(r['pending']),
      revenueMonth: Number(r['revenue_month']), revenueTotal: Number(r['revenue_total']), devices: Number(r['devices']), online: Number(r['online']) };
  }
  async adminPayments(status?: PaymentStatus) {
    return (await rpc<Row[]>(this.sb, 'jb_admin_payments', { p_status: status ?? null, p_limit: 200 })).map(toPayment);
  }
  async reviewPayment(id: string, approve: boolean, note?: string) {
    await rpc(this.sb, 'jb_review_payment', { p_id: id, p_approve: approve, p_note: note ?? null });
  }
  async adminUsers(search?: string) {
    return (await rpc<Row[]>(this.sb, 'jb_admin_users', { p_search: search ?? null, p_limit: 500 })).map(toAdminUser);
  }
  async adminSetPlan(userId: string, plan: PlanName, months: number | null) {
    await rpc(this.sb, 'jb_admin_set_plan', { p_user: userId, p_plan: plan, p_months: months });
  }
  async adminSuspend(userId: string, on: boolean) { await rpc(this.sb, 'jb_admin_suspend', { p_user: userId, p_on: on }); }
  async saveBilling(b: BillingSettings) { await rpc(this.sb, 'jb_admin_save_billing', { p_prices: b.prices, p_methods: b.methods }); }
  async uploadQr(file: File) {
    const path = `qr/${Date.now()}.${ext(file)}`;
    const { error } = await this.sb.storage.from('billing').upload(path, file, { contentType: file.type || 'image/png' });
    if (error) throw new Error(needsBilling(error.message));
    return this.sb.storage.from('billing').getPublicUrl(path).data.publicUrl;
  }
  /* ---------- camera ---------- */
  async listPhotos(deviceId: string, limit = 24) {
    const { data, error } = await this.sb.from('jb_photos').select('*').eq('device_id', deviceId).order('created_at', { ascending: false }).limit(limit);
    if (error) throw new Error(needsCamera(error.message));
    return (data ?? []).map(toPhoto);
  }
  async photoUrl(path: string) {
    const { data, error } = await this.sb.storage.from('camera').createSignedUrl(path, 3600);
    if (error || !data) throw new Error(error?.message ?? 'Could not open the photo.');
    return data.signedUrl;
  }
  async deletePhoto(id: string) {
    const path = await rpc<string>(this.sb, 'jb_delete_photo', { p_id: Number(id) });
    await this.sb.storage.from('camera').remove([path]);
  }
  async liveFrame(deviceId: string) {
    const { data: row } = await this.sb.from('jb_cam_live').select('path').eq('device_id', deviceId).maybeSingle();
    if (!row) return null;
    const { data, error } = await this.sb.storage.from('camera').download(String(row["path"]));
    if (error || !data) return null;
    return URL.createObjectURL(data);
  }
  watchCamera(deviceId: string, onPhoto: (p: Photo) => void, onLive: (seq: number) => void) {
    let lastSeq = -1;   // the row also changes while a picture uploads: only a new seq means a new picture
    const ch = this.sb.channel('jb-cam-' + deviceId)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'jb_photos', filter: `device_id=eq.${deviceId}` }, (p) => onPhoto(toPhoto(p.new as Row)))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'jb_cam_live', filter: `device_id=eq.${deviceId}` }, (p) => {
        const r = p.new as Row;
        if (!r || r['seq'] === undefined || Number(r['seq']) === lastSeq || Number(r['seq']) === 0) return;
        lastSeq = Number(r['seq']);
        onLive(lastSeq);
      })
      .subscribe();
    return () => { this.sb.removeChannel(ch); };
  }

  async adminLog(): Promise<AdminLogEntry[]> {
    const { data, error } = await this.sb.from('jb_admin_log').select('*').order('id', { ascending: false }).limit(200);
    if (error) throw new Error(needsBilling(error.message));
    return (data ?? []).map((r: Row) => ({ id: r['id'], action: r['action'], targetId: r['target_id'] ?? null, detail: r['detail'] ?? '', createdAt: r['created_at'] }));
  }
}

function toPhoto(r: Row): Photo {
  return { id: String(r['id']), deviceId: r['device_id'] ?? null, path: r['path'], bytes: Number(r['bytes'] ?? 0), reason: r['reason'] ?? null,
    createdAt: r['created_at'], expiresAt: r['expires_at'] };
}
/** A friendly message when the camera tables aren't on the server yet. */
function needsCamera(msg: string) {
  return /jb_photos|jb_cam_live|schema cache|does not exist/.test(msg) ? 'The server needs database update 0012 (camera): run "supabase db push".' : msg;
}
