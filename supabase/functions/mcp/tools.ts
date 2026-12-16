// JBards IoT — MCP tools: what an AI agent can read and change.
// Every query is limited to the token owner's rows (owner_id = ctx.uid);
// the database client uses the service role, so this file is the access check.
import catalog from './catalog.json' with { type: 'json' };

// deno-lint-ignore no-explicit-any
type Db = any;
// deno-lint-ignore no-explicit-any
type Obj = Record<string, any>;

export interface Ctx { db: Db; uid: string; readOnly: boolean; }
export class ToolError extends Error {}
const fail = (msg: string): never => { throw new ToolError(msg); };

async function q<T = Obj>(p: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) fail(dbMessage(error.message));
  return data as T;
}
function dbMessage(m: string) {
  if (/column .*contacts/i.test(m)) return 'The server is missing the contacts update. Ask the owner to run migration 0006 (supabase db push).';
  if (/violates foreign key.*devices/i.test(m)) return 'This project still has devices. Delete or move them first.';
  if (/check constraint/i.test(m)) return 'The database refused a value: ' + m;
  return m;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROJECT_COLS = 'id,name,description,hardware,connection,icon,color,datastreams,widgets,app_id,io_config,created_at,updated_at';
const DEVICE_COLS = 'id,template_id,name,status,last_seen_at,firmware_version,chip,ip,lat,lng,tags,hardware_id,created_at';
const DATA_TYPES = ['int', 'double', 'bool', 'string', 'color', 'location'];
const CONNECTIONS = ['WiFi', 'Ethernet', 'Cellular', 'LoRaWAN'];
const OPS = ['>', '>=', '<', '<=', '==', '!='];
const LEVELS = ['info', 'warning', 'critical'];
const WIDGET_TYPES: string[] = catalog.widgets.map((w: Obj) => w.type);
const PIN_MODES: string[] = catalog.pinModes.map((m: Obj) => m.mode);
const MODULES = new Map<string, Obj>(catalog.modules.map((m: Obj) => [m.type, m]));

/** A module's pins and inputs for its chosen options (a motor driver's pins depend on the driver and wheel layout). */
function specFor(type: string, opt: Obj = {}): { pins: Obj[]; inputs: Obj[] } {
  const d = MODULES.get(type);
  if (!d) return { pins: [], inputs: [] };
  if (!d.variants) return { pins: d.pins ?? [], inputs: d.inputs ?? [] };
  const pick = (o: Obj) => (opt[o.key] ?? o.def);
  const want = Object.fromEntries((d.options ?? []).filter((o: Obj) => o.type === 'select').map((o: Obj) => [o.key, pick(o)]));
  const v = (d.variants as Obj[]).find((x) => Object.entries(x.when).every(([k, val]) => want[k] === val)) ?? d.variants[0];
  return { pins: v.pins, inputs: v.inputs };
}

/**
 * Gives every module pin the agent left out a free GPIO, the way the app does when a module is added:
 * a pin that isn't a boot / USB / input-only pin first. Returns what it picked, for the agent to tell the user.
 */
function autoPins(io: Obj, hardware: string, warn: string[]): string[] {
  const chip: Obj | undefined = (catalog.chips as Obj)[hardware];
  if (!chip || !Array.isArray(io.modules)) return [];
  const notes: Obj = chip.notes ?? {};
  const usb = (g: number) => /usb/i.test(String(notes[g] ?? ''));
  const taken = new Set<number>([...(io.pins ?? []).map((p: Obj) => p.gpio)]);
  if (isNum(io.led)) taken.add(io.led);
  taken.add(isNum(io.button) ? io.button : chip.boot);
  if (io.i2c) { taken.add(io.i2c.sda); taken.add(io.i2c.scl); }
  if (io.spi) { taken.add(io.spi.sck); taken.add(io.spi.miso); taken.add(io.spi.mosi); }
  for (const m of io.modules as Obj[]) for (const g of Object.values(m.pins ?? {})) if (isNum(g) && (g as number) >= 0) taken.add(g as number);
  const ok = (g: number, drives: boolean) => chip.gpios.includes(g) && !taken.has(g) && !usb(g) && (!drives || !(chip.inputOnly ?? []).includes(g));
  // A GPIO a module owns must not also be a plain pin row (the app would drive it twice).
  const owner = new Map<number, string>();
  for (const m of io.modules as Obj[]) for (const [k, g] of Object.entries(m.pins ?? {})) if (isNum(g) && (g as number) >= 0) owner.set(g as number, `${m.id} ${k}`);
  if (Array.isArray(io.pins)) {
    const dup = (io.pins as Obj[]).filter((p) => owner.has(p.gpio));
    if (dup.length) {
      io.pins = (io.pins as Obj[]).filter((p) => !owner.has(p.gpio));
      warn.push(`Removed pin row(s) for GPIO ${dup.map((p) => p.gpio).join(', ')}: a module already uses them (${dup.map((p) => owner.get(p.gpio)).join(', ')}). Module pins go only in the module's "pins"; the module drives them itself.`);
    }
  }
  const picked: string[] = [];
  for (const m of io.modules as Obj[]) {
    const spec = specFor(m.type, m.opt ?? {});
    const known = new Set(spec.pins.map((r) => r.key));
    const stray = Object.keys(m.pins ?? {}).filter((k) => !known.has(k));
    if (stray.length) {
      warn.push(`Module ${m.id}: pin name(s) ${stray.join(', ')} don't exist for these options and were dropped. Its pins are: ${spec.pins.map((r) => `${r.key} (${r.label})`).join(', ')}.`);
      for (const k of stray) delete m.pins[k];
    }
    for (const r of spec.pins) {
      if (r.optional || (isNum(m.pins?.[r.key]) && m.pins[r.key] >= 0)) continue;
      const prefer = r.key === 'rx' ? chip.uart?.rx : r.key === 'tx' ? chip.uart?.tx : r.key === 'cs' ? chip.spi?.cs : undefined;
      const g = isNum(prefer) && ok(prefer, !!r.drives) ? prefer
        : chip.gpios.find((x: number) => ok(x, !!r.drives) && !notes[x]) ?? chip.gpios.find((x: number) => ok(x, !!r.drives));
      if (g === undefined) { warn.push(`Module ${m.id}: no free GPIO left for ${r.label}.`); continue; }
      (m.pins ??= {})[r.key] = g;
      taken.add(g);
      picked.push(`${m.name ?? m.id} ${r.label} → GPIO ${g}`);
    }
    for (const r of spec.inputs) {
      if (r.auto && !isNum(m.in?.[r.key])) warn.push(`Module ${m.id}: input "${r.key}" (${r.label}) has no datastream. Add a writable one with set_datastream and set in.${r.key}.`);
    }
  }
  return picked;
}
const RULE_TRIGGERS = ['on', 'off', 'change', 'above', 'below', 'every', 'time', 'boot', 'msg'];
const RULE_ACTIONS = ['set', 'toggle', 'pulse', 'wait', 'cmd'];
const CONTACT_NAME = /^[A-Za-z][A-Za-z0-9 _-]{0,15}$/;

const isInt = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const short = () => crypto.randomUUID().replace(/-/g, '').slice(0, 8);
const vpin = (n: number) => `V${n}`;

/* ------------------------------------------------------------------ lookups */

async function findProject(ctx: Ctx, ref: unknown): Promise<Obj> {
  if (typeof ref !== 'string' || !ref.trim()) fail('Give the project id or exact name (see list_projects).');
  const r = (ref as string).trim();
  if (UUID.test(r)) {
    const p = await q(ctx.db.from('templates').select(PROJECT_COLS).eq('owner_id', ctx.uid).eq('id', r).maybeSingle());
    return p ?? fail(`No project with id ${r}. Use list_projects.`);
  }
  const all: Obj[] = await q(ctx.db.from('templates').select(PROJECT_COLS).eq('owner_id', ctx.uid));
  const hits = all.filter((p) => p.name.toLowerCase() === r.toLowerCase());
  if (hits.length === 1) return hits[0];
  return fail(hits.length ? `Several projects are called "${r}"; use the id: ${hits.map((p) => p.id).join(', ')}` : `No project called "${r}". Use list_projects.`);
}

async function findDevice(ctx: Ctx, ref: unknown, extraCols = ''): Promise<Obj> {
  if (typeof ref !== 'string' || !ref.trim()) fail('Give the device id or exact name (see list_devices).');
  const r = (ref as string).trim();
  const cols = DEVICE_COLS + extraCols;
  if (UUID.test(r)) {
    const d = await q(ctx.db.from('devices').select(cols).eq('owner_id', ctx.uid).eq('id', r).maybeSingle());
    return d ?? fail(`No device with id ${r}. Use list_devices.`);
  }
  const all: Obj[] = await q(ctx.db.from('devices').select(cols).eq('owner_id', ctx.uid));
  const hits = all.filter((d) => d.name.toLowerCase() === r.toLowerCase());
  if (hits.length === 1) return hits[0];
  return fail(hits.length ? `Several devices are called "${r}"; use the id: ${hits.map((d) => d.id).join(', ')}` : `No device called "${r}". Use list_devices.`);
}

async function saveProject(ctx: Ctx, id: string, patch: Obj): Promise<Obj> {
  return await q(ctx.db.from('templates').update({ ...patch, updated_at: new Date().toISOString() })
    .eq('owner_id', ctx.uid).eq('id', id).select(PROJECT_COLS).single());
}

/* ------------------------------------------------------------- validation */

function checkDatastream(d: Obj): Obj {
  if (!d || typeof d !== 'object') fail('A datastream must be an object.');
  if (!isInt(d.pin, 0, 255)) fail('Datastream "pin" must be a whole number 0–255 (V0–V255).');
  if (typeof d.name !== 'string' || !d.name.trim() || d.name.length > 60) fail(`${vpin(d.pin)}: "name" is required (max 60 characters).`);
  if (!DATA_TYPES.includes(d.dataType)) fail(`${vpin(d.pin)}: "dataType" must be one of ${DATA_TYPES.join(', ')}.`);
  for (const k of ['min', 'max', 'decimals'] as const) if (d[k] !== undefined && d[k] !== null && !isNum(d[k])) fail(`${vpin(d.pin)}: "${k}" must be a number.`);
  if (isNum(d.min) && isNum(d.max) && d.min > d.max) fail(`${vpin(d.pin)}: min is bigger than max.`);
  if (d.color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(d.color)) fail(`${vpin(d.pin)}: "color" must look like #22d3ee.`);
  const out: Obj = { pin: d.pin, name: d.name.trim(), dataType: d.dataType };
  for (const k of ['min', 'max', 'unit', 'decimals', 'defaultValue', 'color', 'writable']) if (d[k] !== undefined && d[k] !== null) out[k] = d[k];
  if (out.defaultValue !== undefined) out.defaultValue = String(out.defaultValue);
  return out;
}
function checkDatastreams(list: unknown): Obj[] {
  if (!Array.isArray(list)) fail('"datastreams" must be a list.');
  const out = (list as Obj[]).map(checkDatastream);
  const seen = new Set<number>();
  for (const d of out) { if (seen.has(d.pin)) fail(`${vpin(d.pin)} is listed twice.`); seen.add(d.pin); }
  return out.sort((a, b) => a.pin - b.pin);
}

function checkWidget(w: Obj, pins: Set<number>, warn: string[]): Obj {
  if (!w || typeof w !== 'object') fail('A widget must be an object.');
  if (!WIDGET_TYPES.includes(w.type)) fail(`Widget "type" must be one of ${WIDGET_TYPES.join(', ')}.`);
  for (const k of ['x', 'y', 'w', 'h']) if (!isInt(w[k], 0, 200)) fail(`Widget "${w.title ?? w.type}": "${k}" must be a whole number.`);
  if (w.w < 1 || w.h < 1 || w.x + w.w > 12) fail(`Widget "${w.title ?? w.type}": the grid is 12 columns wide (x + w ≤ 12, w and h ≥ 1).`);
  if (w.pin !== undefined && w.pin !== null && !isInt(w.pin, 0, 255)) fail('Widget "pin" must be 0–255.');
  if (w.pins !== undefined && (!Array.isArray(w.pins) || !w.pins.every((p: unknown) => isInt(p, 0, 255)))) fail('Widget "pins" must be a list of 0–255.');
  for (const p of [w.pin, ...(w.pins ?? [])]) if (isNum(p) && !pins.has(p)) warn.push(`Widget "${w.title}" shows ${vpin(p)}, which has no datastream yet.`);
  const out: Obj = { id: typeof w.id === 'string' && w.id ? w.id : crypto.randomUUID(), type: w.type, title: String(w.title ?? '').slice(0, 60), x: w.x, y: w.y, w: w.w, h: w.h };
  if (isNum(w.pin)) out.pin = w.pin;
  if (w.pins?.length) out.pins = w.pins;
  if (w.options && typeof w.options === 'object') out.options = w.options;
  return out;
}

/** Fills in size from the catalog and stacks widgets without x/y in rows under the ones that have it. */
function placeWidgets(list: Obj[], existing: Obj[] = []): Obj[] {
  const all = [...existing];
  let x = 0, y = all.reduce((m, w) => Math.max(m, (w.y ?? 0) + (w.h ?? 1)), 0), rowH = 0;
  return list.map((w0) => {
    if (!w0 || typeof w0 !== 'object') return w0;
    const w: Obj = { ...w0 };
    const def = catalog.widgets.find((d: Obj) => d.type === w.type);
    w.w ??= def?.w ?? 3;
    w.h ??= def?.h ?? 2;
    if (w.x === undefined || w.y === undefined) {
      if (x + w.w > 12) { x = 0; y += rowH; rowH = 0; }
      w.x ??= x; w.y ??= y;
      x += w.w; rowH = Math.max(rowH, w.h);
    }
    all.push(w);
    return w;
  });
}

function checkRule(r: Obj, io: Obj, warn: string[]): Obj {
  if (!r || typeof r !== 'object') fail('A rule must be an object.');
  const name = String(r.name ?? 'Rule').slice(0, 40);
  const t = r.when;
  if (t !== null && t !== undefined) {
    if (!RULE_TRIGGERS.includes(t.type)) fail(`Rule "${name}": "when.type" must be one of ${RULE_TRIGGERS.join(', ')}.`);
    if (['on', 'off', 'change', 'above', 'below'].includes(t.type) && !isInt(t.v, 0, 255)) fail(`Rule "${name}": "when.v" (the datastream) is required.`);
    if (['above', 'below'].includes(t.type) && !isNum(t.x)) fail(`Rule "${name}": "when.x" (the threshold) is required.`);
    if (t.type === 'every' && !isInt(t.secs, 1, 86400)) fail(`Rule "${name}": "when.secs" must be 1–86400.`);
    if (t.type === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t.at ?? '')) fail(`Rule "${name}": "when.at" must be "HH:MM".`);
    if (t.type === 'msg' && !(io.modules ?? []).some((m: Obj) => m.id === t.m)) fail(`Rule "${name}": "when.m" must be a module id from the hardware setup.`);
  }
  if (!Array.isArray(r.do) || !r.do.length) fail(`Rule "${name}": "do" needs at least one action.`);
  for (const a of r.do as Obj[]) {
    if (!RULE_ACTIONS.includes(a?.type)) fail(`Rule "${name}": action "type" must be one of ${RULE_ACTIONS.join(', ')}.`);
    if (['set', 'toggle', 'pulse'].includes(a.type) && !isInt(a.v, 0, 255)) fail(`Rule "${name}": a ${a.type} action needs "v".`);
    if (a.type === 'cmd') {
      const mod = (io.modules ?? []).find((m: Obj) => m.id === a.m);
      if (!mod) fail(`Rule "${name}": a cmd action needs "m", a module id from the hardware setup.`);
      const def = MODULES.get(mod.type);
      if (def && def.commands && !def.commands.some((c: Obj) => c.cmd === a.cmd)) {
        fail(`Rule "${name}": module ${mod.id} (${mod.type}) has no command "${a.cmd}". It has: ${def.commands.map((c: Obj) => c.cmd).join(', ')}.`);
      }
      for (const who of String(a.to ?? '').split(',').filter(Boolean)) {
        if (who.startsWith('@') && !(io.contacts ?? []).includes(who.slice(1))) warn.push(`Rule "${name}" sends to ${who}, which is not in the project contacts.`);
      }
    }
  }
  for (const c of (r.if ?? []) as Obj[]) if (!isInt(c?.v, 0, 255) || !OPS.includes(c.op) || !isNum(c.x)) fail(`Rule "${name}": each "if" needs v, op (${OPS.join(' ')}) and x.`);
  const out: Obj = { id: typeof r.id === 'string' && r.id ? r.id : short(), name, on: r.on !== false, when: t ?? null, do: r.do };
  if (r.if?.length) out.if = r.if;
  return out;
}

function checkIo(io: Obj, pins: Set<number>, warn: string[]): Obj {
  if (!io || typeof io !== 'object' || Array.isArray(io)) fail('The hardware setup must be an object.');
  if (io.pins !== undefined) {
    if (!Array.isArray(io.pins)) fail('"pins" must be a list.');
    const used = new Set<number>();
    for (const p of io.pins as Obj[]) {
      if (!isInt(p?.gpio, 0, 60)) fail('Each pin needs "gpio" (a GPIO number).');
      if (!PIN_MODES.includes(p.mode)) fail(`GPIO ${p.gpio}: "mode" must be one of ${PIN_MODES.join(', ')}.`);
      if (!isInt(p.v, 0, 255)) fail(`GPIO ${p.gpio}: "v" (its datastream) is required.`);
      if (used.has(p.gpio)) fail(`GPIO ${p.gpio} is used twice.`);
      used.add(p.gpio);
      for (const v of [p.v, p.v2]) if (isNum(v) && !pins.has(v)) warn.push(`GPIO ${p.gpio} uses ${vpin(v)}, which has no datastream. Add it with set_datastream.`);
    }
  }
  if (io.modules !== undefined) {
    if (!Array.isArray(io.modules)) fail('"modules" must be a list.');
    const ids = new Set<string>();
    for (const m of io.modules as Obj[]) {
      if (typeof m?.id !== 'string' || !m.id) fail('Each module needs a short "id", like "m1".');
      if (ids.has(m.id)) fail(`Module id "${m.id}" is used twice.`);
      ids.add(m.id);
      if (!MODULES.has(m.type)) fail(`Module ${m.id}: unknown type "${m.type}". See get_reference topic "modules".`);
      for (const v of [...Object.values(m.out ?? {}), ...Object.values(m.in ?? {})]) if (isNum(v) && !pins.has(v as number)) warn.push(`Module ${m.id} uses ${vpin(v as number)}, which has no datastream.`);
    }
  }
  if (io.i2c !== undefined && io.i2c !== null && !(isInt(io.i2c.sda, 0, 60) && isInt(io.i2c.scl, 0, 60))) fail('"i2c" needs sda and scl GPIOs.');
  if (io.spi !== undefined && io.spi !== null && !(isInt(io.spi.sck, 0, 60) && isInt(io.spi.miso, 0, 60) && isInt(io.spi.mosi, 0, 60))) fail('"spi" needs sck, miso and mosi GPIOs.');
  if (io.contacts !== undefined) {
    if (!Array.isArray(io.contacts) || io.contacts.length > 8 || !io.contacts.every((c: unknown) => typeof c === 'string' && CONTACT_NAME.test(c))) {
      fail('"contacts" is a list of up to 8 names (letter first, max 16 characters), like ["Owner"].');
    }
  }
  if (io.tz !== undefined && !isInt(io.tz, -720, 840)) fail('"tz" is minutes east of UTC, e.g. 480 for UTC+8.');
  if (io.rules !== undefined) {
    if (!Array.isArray(io.rules)) fail('"rules" must be a list.');
    io.rules = (io.rules as Obj[]).map((r) => checkRule(r, io, warn));
  }
  if (JSON.stringify(io).length > 32000) fail('The hardware setup is too big.');
  return io;
}

async function checkTrigger(ctx: Ctx, t: Obj): Promise<Obj> {
  if (!t || typeof t !== 'object') fail('"trigger" is required.');
  if (t.type === 'datastream') {
    const d = await findDevice(ctx, t.deviceId);
    if (!isInt(t.pin, 0, 255) || !OPS.includes(t.op) || !isNum(t.value)) fail(`A datastream trigger needs pin, op (${OPS.join(' ')}) and a number value.`);
    return { type: 'datastream', deviceId: d.id, pin: t.pin, op: t.op, value: t.value };
  }
  if (t.type === 'schedule') {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t.time ?? '')) fail('A schedule trigger needs "time" as "HH:MM".');
    if (!Array.isArray(t.days) || !t.days.length || !t.days.every((d: unknown) => isInt(d, 0, 6))) fail('A schedule trigger needs "days": 0 = Sunday … 6 = Saturday.');
    if (t.tz !== undefined) { try { new Intl.DateTimeFormat('en', { timeZone: t.tz }); } catch { fail(`Unknown time zone "${t.tz}". Use names like Asia/Manila.`); } }
    return { type: 'schedule', time: t.time, days: [...new Set<number>(t.days)].sort(), ...(t.tz ? { tz: t.tz } : {}) };
  }
  if (t.type === 'device_status') {
    const d = await findDevice(ctx, t.deviceId);
    if (!['online', 'offline'].includes(t.status)) fail('A device_status trigger needs status "online" or "offline".');
    return { type: 'device_status', deviceId: d.id, status: t.status };
  }
  return fail('trigger.type must be datastream, schedule or device_status.');
}
async function checkActions(ctx: Ctx, list: unknown): Promise<Obj[]> {
  if (!Array.isArray(list) || !list.length || list.length > 10) fail('"actions" must be a list of 1–10 actions.');
  const out: Obj[] = [];
  for (const a of list as Obj[]) {
    if (a?.type === 'set_pin') {
      const d = await findDevice(ctx, a.deviceId);
      if (!isInt(a.pin, 0, 255) || a.value === undefined || a.value === null) fail('A set_pin action needs deviceId, pin and value.');
      out.push({ type: 'set_pin', deviceId: d.id, pin: a.pin, value: String(a.value) });
    } else if (a?.type === 'notify') {
      if (!LEVELS.includes(a.level ?? 'info') || typeof a.message !== 'string' || !a.message.trim() || a.message.length > 500) fail('A notify action needs level (info, warning, critical) and a message (max 500 characters).');
      out.push({ type: 'notify', level: a.level ?? 'info', message: a.message.trim() });
    } else if (a?.type === 'webhook') {
      if (typeof a.url !== 'string' || !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i.test(a.url)) fail('A webhook action needs an https:// URL with a public domain name.');
      out.push({ type: 'webhook', url: a.url });
    } else if (a?.type === 'sms') {
      const d = await findDevice(ctx, a.deviceId);
      const to = String(a.to ?? '').replace(/[\s()-]/g, '');
      if (!/^\+?[0-9]{7,15}$/.test(to) || typeof a.message !== 'string' || !a.message.trim() || a.message.length > 160) fail('An sms action needs deviceId (a board with a GSM module), to (a phone number) and a message (max 160 characters).');
      out.push({ type: 'sms', deviceId: d.id, to, message: a.message.trim() });
    } else fail('Action "type" must be set_pin, notify, webhook or sms.');
  }
  return out;
}

/* ---------------------------------------------------------------- shaping */

const projectSummary = (p: Obj, devices: Obj[]) => ({
  id: p.id, name: p.name, hardware: p.hardware, description: p.description ?? '',
  datastreams: (p.datastreams ?? []).length, widgets: (p.widgets ?? []).length,
  board_rules: (p.io_config?.rules ?? []).length, modules: (p.io_config?.modules ?? []).length,
  devices: devices.filter((d) => d.template_id === p.id).length,
  online: devices.filter((d) => d.template_id === p.id && d.status === 'online').length,
  updated_at: p.updated_at,
});
const projectFull = (p: Obj, devices: Obj[]) => ({
  id: p.id, name: p.name, description: p.description ?? '', hardware: p.hardware, connection: p.connection,
  icon: p.icon, color: p.color, app_id: p.app_id,
  datastreams: p.datastreams ?? [], widgets: p.widgets ?? [], hardware_setup: p.io_config ?? {},
  devices: devices.map((d) => ({ id: d.id, name: d.name, status: d.status })),
  created_at: p.created_at, updated_at: p.updated_at,
});
const automationOut = (a: Obj) => ({
  id: a.id, name: a.name, enabled: a.enabled, trigger: a.trigger, actions: a.actions,
  cooldown_sec: a.cooldown_sec, last_triggered_at: a.last_triggered_at,
});

/* ------------------------------------------------------------------ tools */

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Obj;
  write?: boolean;
  destructive?: boolean;
  run: (ctx: Ctx, a: Obj) => Promise<unknown>;
}

const S = {
  project: { type: 'string', description: 'Project id, or its exact name.' },
  device: { type: 'string', description: 'Device id, or its exact name.' },
  pin: { type: 'integer', minimum: 0, maximum: 255, description: 'Datastream number: 5 means V5.' },
};
const obj = (properties: Obj, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });

const REFERENCE: Record<string, () => unknown> = {
  overview: () => ({
    concepts: {
      project: 'A product design (called "template" in the database). Holds datastreams, the dashboard widgets and the hardware setup. Every device belongs to one project and shares its design.',
      datastream: 'A named value, V0–V255, like a variable. Boards write sensor values to it; the app, automations and board rules write control values. Defined per project, each device has its own current value.',
      widget: 'A dashboard tile on a 12-column grid that shows or controls datastreams.',
      hardware_setup: 'Pin setup for the JBards universal firmware: what each GPIO does, add-on modules (displays, sensors, GSM…), the I2C/SPI bus, and board rules (Logic tab). Boards pick up changes within seconds.',
      board_rules: 'Logic that runs on the board itself, offline too: when → only if → do.',
      automation: 'Logic that runs on the server: datastream threshold, schedule or online/offline triggers → set a value, notify, call a webhook, send an SMS through a GSM board.',
      contacts: 'Project contact names (hardware_setup.contacts) used by SMS / call commands as "@Name"; each device stores the real numbers (update_device contacts).',
    },
    tips: [
      'Read get_project before changing a project, and change one thing at a time.',
      'When adding a pin or module that writes a datastream, add the datastream too (set_datastream).',
      'Datastream changes and dashboard changes affect every device of the project.',
    ],
  }),
  datastreams: () => ({
    shape: { pin: '0–255 (V0–V255)', name: 'text', dataType: DATA_TYPES, min: 'number', max: 'number', unit: 'text like "°C"', decimals: 'number', defaultValue: 'text', color: '#rrggbb', writable: 'true = the app/automations may set it (controls); false = sensor' },
    example: { pin: 0, name: 'Temperature', dataType: 'double', min: -10, max: 60, unit: '°C', decimals: 1, writable: false },
  }),
  widgets: () => ({
    grid: '12 columns; x, y, w, h are grid units. set_widget places new widgets at the bottom if x/y are left out.',
    types: catalog.widgets,
    shape: { id: 'text', type: WIDGET_TYPES, title: 'text', pin: 'datastream', pins: 'chart: several datastreams; joystick: [X, Y]; camera: [take photo, live view] (the camera module inputs shot and live)', x: 0, y: 0, w: 3, h: 2, options: 'object, type specific (e.g. segmented: {"labels":["Off","Auto","On"]}, gauge: {"warn":30,"crit":40}, camera: {"cameraDevice":"<device id>"} shows another board\'s photos, e.g. an ESP32-CAM\'s on a sensor ESP32\'s dashboard; leave it out for the board\'s own camera)' },
  }),
  hardware: () => ({
    shape: {
      pins: '[{ gpio, mode, v, v2?, inv?, pull?: "up"|"down"|"", unit?: "raw"|"pct"|"mv", every?: seconds, label? }]',
      led: 'status LED GPIO', button: 'setup button GPIO', tz: 'minutes east of UTC',
      i2c: '{ sda, scl, khz? }', spi: '{ sck, miso, mosi }', contacts: '["Owner", …] (max 8)',
      modules: 'see topic "modules"', rules: 'see topic "logic"',
    },
    pin_modes: catalog.pinModes,
    chips: catalog.chips,
  }),
  modules: () => ({
    shape: '{ id: "m1", type, name?, pins?: { role: gpio }, addr?: I2C address, baud?, opt?: { option: value }, out?: { reading: datastream }, in?: { input: datastream }, every?: seconds, con?: console datastream, group?/share?/recv?: radio links, proto?/init?/polls?/listens?: custom modules }',
    note: 'Use get_reference with topic "module" and module_type for the pins, readings, options and commands of one module.',
    internet: 'Modules with bus "cloud" run on the server, not the board (no pins). webapi: opt { preset: "weather"|"forecast"|"sun"|"rate"|"quake"|"prayer"|"custom", every: minutes (Free 15+, Pro 1+), lat, lon, base (rate), url/method/body (custom, Pro) }, headers?: [{ name, value }], map: [{ path: "current.temperature_2m", v: datastream, scale? }], out.status, in.fetch. webhook (Pro): opt { mode: "values"|"sms", check: "signed"|"token"|"none", to, text, kind, reply }, map for "values"; the user makes its URL and secret in the app. Secrets: {{secret:NAME}} in url/headers/body, saved by the user in Settings → Secrets.',
    types: catalog.modules.map((m: Obj) => ({ type: m.type, label: m.label, group: m.group, bus: m.bus })),
  }),
  logic: () => ({
    rule: '{ id, name, on: true, when: trigger, if?: [{ v, op, x }], do: [action, …] }',
    triggers: {
      on: '{type:"on", v}', off: '{type:"off", v}', change: '{type:"change", v}', above: '{type:"above", v, x}', below: '{type:"below", v, x}',
      every: '{type:"every", secs}', time: '{type:"time", at:"HH:MM", days:[0-6]}', boot: '{type:"boot"}',
      msg: '{type:"msg", m: module id, text: "contains this" or "" for any}',
    },
    actions: {
      set: '{type:"set", v, x}', toggle: '{type:"toggle", v}', pulse: '{type:"pulse", v, x, secs}', wait: '{type:"wait", secs}',
      cmd: '{type:"cmd", m: module id, cmd: a command of that module, x?, text? ({V2} = live value), line?, to?: "@Owner,<sender>,+639…" for sms/call}',
    },
    ops: OPS,
  }),
  automations: () => ({
    trigger: {
      datastream: '{type:"datastream", deviceId, pin, op, value: number}',
      schedule: '{type:"schedule", time:"HH:MM", days:[0-6] (0 = Sunday), tz?: "Asia/Manila"}',
      device_status: '{type:"device_status", deviceId, status:"online"|"offline"}',
    },
    actions: {
      set_pin: '{type:"set_pin", deviceId, pin, value: "text"}',
      notify: '{type:"notify", level:"info"|"warning"|"critical", message}',
      webhook: '{type:"webhook", url:"https://…"}',
      sms: '{type:"sms", deviceId, to:"+639171234567", message} (Pro; the device needs a GSM module and firmware 1.7+)',
    },
    cooldown_sec: 'Minimum seconds between two runs (default 60).',
  }),
};

export const TOOLS: Tool[] = [
  {
    name: 'get_overview', title: 'Account overview',
    description: 'Start here. Counts and a short list of projects, devices online, open alerts and automations.',
    inputSchema: obj({}),
    run: async (ctx) => {
      const [projects, devices, autos, events] = await Promise.all([
        q<Obj[]>(ctx.db.from('templates').select(PROJECT_COLS).eq('owner_id', ctx.uid).order('created_at')),
        q<Obj[]>(ctx.db.from('devices').select('id,template_id,status').eq('owner_id', ctx.uid)),
        q<Obj[]>(ctx.db.from('automations').select('id,enabled').eq('owner_id', ctx.uid)),
        q<Obj[]>(ctx.db.from('events').select('id').eq('owner_id', ctx.uid).eq('acknowledged', false).limit(500)),
      ]);
      return {
        projects: projects.map((p) => projectSummary(p, devices)),
        devices: { total: devices.length, online: devices.filter((d) => d.status === 'online').length },
        automations: { total: autos.length, enabled: autos.filter((a) => a.enabled).length },
        open_alerts: events.length,
        access: ctx.readOnly ? 'read-only token: changes are refused' : 'read and write',
      };
    },
  },
  {
    name: 'get_reference', title: 'How things are shaped',
    description: 'Field shapes and allowed values before you edit: topic overview, datastreams, widgets, hardware (pins, chips), modules (list), module (one module, give module_type), logic (board rules) or automations.',
    inputSchema: obj({
      topic: { type: 'string', enum: [...Object.keys(REFERENCE), 'module'] },
      module_type: { type: 'string', description: 'For topic "module": a module type such as "oled" or "gsm".' },
      options: { type: 'object', description: 'For topic "module": the module options you plan to use (e.g. {"layout":"mecanum"}); some modules have different pins per option.' },
    }, ['topic']),
    run: async (_ctx, a) => {
      if (a.topic === 'module') {
        const d = MODULES.get(a.module_type) ?? fail(`Unknown module type "${a.module_type}". See topic "modules".`);
        if (!d.variants) return d;
        // Only the pins / inputs for the options asked about (default choices otherwise).
        const { variants: _v, ...rest } = d;
        return { ...rest, ...specFor(d.type, a.options ?? {}), note: 'Pins and inputs depend on the select options: pass options (e.g. {"driver":"l298n","layout":"mecanum"}) to see them. Pins you leave out are picked for you.' };
      }
      return (REFERENCE[a.topic] ?? (() => fail('Unknown topic.')))();
    },
  },

  /* ---------- projects ---------- */
  {
    name: 'list_projects', title: 'List projects',
    description: 'All projects with counts of datastreams, widgets, modules, board rules and devices.',
    inputSchema: obj({}),
    run: async (ctx) => {
      const [projects, devices] = await Promise.all([
        q<Obj[]>(ctx.db.from('templates').select(PROJECT_COLS).eq('owner_id', ctx.uid).order('created_at')),
        q<Obj[]>(ctx.db.from('devices').select('id,template_id,status').eq('owner_id', ctx.uid)),
      ]);
      return projects.map((p) => projectSummary(p, devices));
    },
  },
  {
    name: 'get_project', title: 'Read a project',
    description: 'Everything about one project: datastreams, dashboard widgets, hardware setup (pins, modules, board rules, contacts) and its devices.',
    inputSchema: obj({ project: S.project }, ['project']),
    run: async (ctx, a) => {
      const p = await findProject(ctx, a.project);
      const devices: Obj[] = await q(ctx.db.from('devices').select('id,name,status,template_id').eq('owner_id', ctx.uid).eq('template_id', p.id).order('created_at'));
      return projectFull(p, devices);
    },
  },
  {
    name: 'create_project', title: 'Create a project', write: true,
    description: 'Create a project. Give its datastreams, widgets and hardware_setup in this same call (one step for the user), instead of adding them one by one afterwards.',
    inputSchema: obj({
      name: { type: 'string' }, description: { type: 'string' },
      hardware: { type: 'string', enum: catalog.hardware, default: 'ESP32' },
      connection: { type: 'string', enum: CONNECTIONS, default: 'WiFi' },
      color: { type: 'string', description: '#rrggbb' },
      datastreams: { type: 'array', items: { type: 'object' }, description: 'All datastreams (shape: get_reference "datastreams").' },
      widgets: { type: 'array', items: { type: 'object' }, description: 'The dashboard (shape: get_reference "widgets"). Leave x/y out to lay them out automatically.' },
      hardware_setup: { type: 'object', description: 'Pins, modules, rules (shape: get_reference "hardware").' },
    }, ['name']),
    run: async (ctx, a) => {
      const name = String(a.name ?? '').trim();
      if (!name || name.length > 80) fail('"name" is required (max 80 characters).');
      if (a.hardware && !catalog.hardware.includes(a.hardware)) fail(`"hardware" must be one of ${catalog.hardware.join(', ')}.`);
      if (a.color && !/^#[0-9a-fA-F]{6}$/.test(a.color)) fail('"color" must look like #22d3ee.');
      if (a.connection && !CONNECTIONS.includes(a.connection)) fail('Unknown connection.');
      // Everything is checked before anything is saved: a mistake leaves no half-made project.
      const warn: string[] = [];
      const extra: Obj = {};
      if (Array.isArray(a.datastreams) && a.datastreams.length > 50) fail('At most 50 datastreams when creating a project.');
      if (Array.isArray(a.widgets) && a.widgets.length > 30) fail('At most 30 widgets when creating a project.');
      const ds = a.datastreams !== undefined ? checkDatastreams(a.datastreams) : [];
      if (a.datastreams !== undefined) extra.datastreams = ds;
      const pins = new Set<number>(ds.map((d: Obj) => d.pin));
      if (a.widgets !== undefined) {
        if (!Array.isArray(a.widgets)) fail('"widgets" must be a list.');
        extra.widgets = placeWidgets(a.widgets).map((w) => checkWidget(w, pins, warn));
      }
      let picked: string[] = [];
      if (a.hardware_setup !== undefined) {
        extra.io_config = checkIo(structuredClone(a.hardware_setup), pins, warn);
        picked = autoPins(extra.io_config, a.hardware ?? 'ESP32', warn);
      }
      const p = await q(ctx.db.from('templates').insert({
        owner_id: ctx.uid, name, description: a.description ?? '', hardware: a.hardware ?? 'ESP32',
        connection: a.connection ?? 'WiFi', ...(a.color ? { color: a.color } : {}), ...extra,
      }).select(PROJECT_COLS).single());
      return { ...projectFull(p, []), ...(picked.length ? { pins_picked: picked } : {}), ...(warn.length ? { warnings: warn } : {}) };
    },
  },
  {
    name: 'update_project', title: 'Change a project', write: true,
    description: 'Change project details, or replace whole lists: datastreams, widgets or hardware_setup. For single items prefer set_datastream, set_widget, update_hardware and set_board_rule. Affects every device of the project.',
    inputSchema: obj({
      project: S.project,
      name: { type: 'string' }, description: { type: 'string' },
      hardware: { type: 'string', enum: catalog.hardware }, connection: { type: 'string', enum: CONNECTIONS },
      color: { type: 'string' },
      datastreams: { type: 'array', items: { type: 'object' }, description: 'Replaces all datastreams.' },
      widgets: { type: 'array', items: { type: 'object' }, description: 'Replaces the whole dashboard.' },
      hardware_setup: { type: 'object', description: 'Replaces the whole hardware setup.' },
    }, ['project']),
    run: async (ctx, a) => {
      const p = await findProject(ctx, a.project);
      const patch: Obj = {};
      const warn: string[] = [];
      if (a.name !== undefined) { const n = String(a.name).trim(); if (!n || n.length > 80) fail('"name" must be 1–80 characters.'); patch.name = n; }
      if (a.description !== undefined) patch.description = String(a.description);
      if (a.hardware !== undefined) { if (!catalog.hardware.includes(a.hardware)) fail('Unknown hardware.'); patch.hardware = a.hardware; }
      if (a.connection !== undefined) { if (!CONNECTIONS.includes(a.connection)) fail('Unknown connection.'); patch.connection = a.connection; }
      if (a.color !== undefined) { if (!/^#[0-9a-fA-F]{6}$/.test(a.color)) fail('"color" must look like #22d3ee.'); patch.color = a.color; }
      const ds = a.datastreams !== undefined ? checkDatastreams(a.datastreams) : (p.datastreams ?? []);
      if (a.datastreams !== undefined) patch.datastreams = ds;
      const pins = new Set<number>(ds.map((d: Obj) => d.pin));
      if (a.widgets !== undefined) {
        if (!Array.isArray(a.widgets)) fail('"widgets" must be a list.');
        patch.widgets = (a.widgets as Obj[]).map((w) => checkWidget(w, pins, warn));
      }
      let picked: string[] = [];
      if (a.hardware_setup !== undefined) {
        patch.io_config = checkIo(structuredClone(a.hardware_setup), pins, warn);
        picked = autoPins(patch.io_config, patch.hardware ?? p.hardware, warn);
      }
      if (!Object.keys(patch).length) fail('Nothing to change.');
      const saved = await saveProject(ctx, p.id, patch);
      return { saved: Object.keys(patch).map((k) => (k === 'io_config' ? 'hardware_setup' : k)), ...(picked.length ? { pins_picked: picked } : {}), warnings: warn, project: projectSummary(saved, []) };
    },
  },
  {
    name: 'delete_project', title: 'Delete a project', write: true, destructive: true,
    description: 'Delete a project for good. It must have no devices. Ask the user first.',
    inputSchema: obj({ project: S.project, confirm_name: { type: 'string', description: 'The project name, typed exactly, to confirm.' } }, ['project', 'confirm_name']),
    run: async (ctx, a) => {
      const p = await findProject(ctx, a.project);
      if (a.confirm_name !== p.name) fail(`confirm_name must be exactly "${p.name}".`);
      const devs: Obj[] = await q(ctx.db.from('devices').select('id,name').eq('owner_id', ctx.uid).eq('template_id', p.id));
      if (devs.length) fail(`The project still has ${devs.length} device(s): ${devs.map((d) => d.name).join(', ')}. Delete them first.`);
      await q(ctx.db.from('templates').delete().eq('owner_id', ctx.uid).eq('id', p.id));
      return { deleted: p.name };
    },
  },

  /* ---------- datastreams & dashboard ---------- */
  {
    name: 'set_datastream', title: 'Add or change a datastream', write: true,
    description: 'Add or change datastreams of a project (matched by pin; fields you leave out stay as they are). Several at once: give "datastreams" (a list) in one call. Shape: get_reference topic "datastreams".',
    inputSchema: obj({
      project: S.project,
      datastream: { type: 'object', description: '{ pin, name, dataType, min?, max?, unit?, decimals?, defaultValue?, color?, writable? }', properties: { pin: S.pin }, required: ['pin'] },
      datastreams: { type: 'array', items: { type: 'object' }, description: 'Several datastreams in one call.' },
    }, ['project']),
    run: async (ctx, a) => {
      const p = await findProject(ctx, a.project);
      const items: Obj[] = Array.isArray(a.datastreams) ? a.datastreams : a.datastream ? [a.datastream] : [];
      if (!items.length) fail('Give "datastream" or "datastreams".');
      if (items.length > 50) fail('At most 50 datastreams in one call.');
      let list: Obj[] = p.datastreams ?? [];
      const added: Obj[] = [], changed: Obj[] = [];
      for (const it of items) {
        const old = list.find((d) => d.pin === it?.pin);
        const ds = checkDatastream({ ...(old ?? {}), ...it });
        list = [...list.filter((d) => d.pin !== ds.pin), ds];
        (old ? changed : added).push(ds);
      }
      await saveProject(ctx, p.id, { datastreams: list.sort((x, y) => x.pin - y.pin) });
      if (items.length === 1) return { [changed.length ? 'changed' : 'added']: added[0] ?? changed[0] };
      return { added, changed };
    },
  },
  {
    name: 'delete_datastream', title: 'Remove a datastream', write: true, destructive: true,
    description: 'Remove a datastream from a project. Widgets, pins and rules that use it are listed so you can fix them.',
    inputSchema: obj({ project: S.project, pin: S.pin }, ['project', 'pin']),
    run: async (ctx, a) => {
      const p = await findProject(ctx, a.project);
      const list: Obj[] = p.datastreams ?? [];
      if (!list.some((d) => d.pin === a.pin)) fail(`${vpin(a.pin)} is not a datastream of ${p.name}.`);
      await saveProject(ctx, p.id, { datastreams: list.filter((d) => d.pin !== a.pin) });
      const io = p.io_config ?? {};
      const usedBy = [
        ...(p.widgets ?? []).filter((w: Obj) => w.pin === a.pin || w.pins?.includes(a.pin)).map((w: Obj) => `widget "${w.title}" (${w.id})`),
        ...(io.pins ?? []).filter((x: Obj) => x.v === a.pin || x.v2 === a.pin).map((x: Obj) => `GPIO ${x.gpio}`),
        ...(io.modules ?? []).filter((m: Obj) => [...Object.values(m.out ?? {}), ...Object.values(m.in ?? {})].includes(a.pin)).map((m: Obj) => `module ${m.id}`),
        ...(io.rules ?? []).filter((r: Obj) => JSON.stringify(r).match(new RegExp(`"v":${a.pin}[,}]`))).map((r: Obj) => `rule "${r.name}"`),
      ];
      return { removed: vpin(a.pin), still_used_by: usedBy };
    },
  },
  {
    name: 'set_widget', title: 'Add or change a dashboard widget', write: true,
    description: 'Add widgets to the project dashboard, or change one (give its id). Several at once: give "widgets" (a list) in one call. Leave x/y out to place them at the bottom. Shape: get_reference topic "widgets".',
    inputSchema: obj({
      project: S.project,
      widget: { type: 'object', description: '{ id?, type, title, pin?, pins?, x?, y?, w?, h?, options? }' },
      widgets: { type: 'array', items: { type: 'object' }, description: 'Several widgets in one call.' },
    }, ['project']),
    run: async (ctx, a) => {
      const p = await findProject(ctx, a.project);
      const list: Obj[] = p.widgets ?? [];
      if (Array.isArray(a.widgets)) {
        if (!a.widgets.length || a.widgets.length > 30) fail('"widgets" must have 1–30 items.');
        const pins = new Set<number>((p.datastreams ?? []).map((d: Obj) => d.pin));
        const warn: string[] = [];
        let next = [...list];
        const fresh = placeWidgets(a.widgets.filter((w: Obj) => !w?.id || !list.some((x) => x.id === w.id)), list);
        for (const w0 of a.widgets as Obj[]) {
          const old = w0?.id ? list.find((x) => x.id === w0.id) : undefined;
          const w = checkWidget(old ? { ...old, ...w0 } : fresh.shift()!, pins, warn);
          next = old ? next.map((x) => (x.id === w.id ? w : x)) : [...next, w];
        }
        await saveProject(ctx, p.id, { widgets: next });
        return { saved: a.widgets.length, widgets: next.length, warnings: warn };
      }
      if (!a.widget) fail('Give "widget" or "widgets".');
      const old = a.widget?.id ? list.find((w) => w.id === a.widget.id) : undefined;
      if (a.widget?.id && !old) fail(`No widget with id ${a.widget.id}. Leave id out to add a new one.`);
      const merged: Obj = { ...(old ?? {}), ...a.widget };
      const def = catalog.widgets.find((w: Obj) => w.type === merged.type);
      merged.w ??= def?.w ?? 3;
      merged.h ??= def?.h ?? 2;
      merged.x ??= 0;
      merged.y ??= list.reduce((m, w) => Math.max(m, w.y + w.h), 0);
      const warn: string[] = [];
      const w = checkWidget(merged, new Set((p.datastreams ?? []).map((d: Obj) => d.pin)), warn);
      await saveProject(ctx, p.id, { widgets: old ? list.map((x) => (x.id === w.id ? w : x)) : [...list, w] });
      return { [old ? 'changed' : 'added']: w, warnings: warn };
    },
  },
  {
    name: 'delete_widget', title: 'Remove a dashboard widget', write: true, destructive: true,
    description: 'Remove one widget from the project dashboard.',
    inputSchema: obj({ project: S.project, widget_id: { type: 'string' } }, ['project', 'widget_id']),
    run: async (ctx, a) => {
      const p = await findProject(ctx, a.project);
      const list: Obj[] = p.widgets ?? [];
      const w = list.find((x) => x.id === a.widget_id) ?? fail(`No widget with id ${a.widget_id}.`);
      await saveProject(ctx, p.id, { widgets: list.filter((x) => x.id !== a.widget_id) });
      return { removed: { id: w.id, title: w.title } };
    },
  },

  /* ---------- hardware & board logic ---------- */
  {
    name: 'update_hardware', title: 'Change the hardware setup', write: true,
    description: 'Change parts of the hardware setup (JBards universal firmware): pins, modules, i2c, spi, led, button, tz, contacts, rules. Each key you give replaces that part; null removes it; keys you leave out stay. Module pins you leave out get free GPIOs (listed in pins_picked: tell the user). Boards pick it up within seconds. Shapes: get_reference topics "hardware", "modules", "logic".',
    inputSchema: obj({ project: S.project, changes: { type: 'object' } }, ['project', 'changes']),
    run: async (ctx, a) => {
      const p = await findProject(ctx, a.project);
      if (!a.changes || typeof a.changes !== 'object' || Array.isArray(a.changes)) fail('"changes" must be an object.');
      const allowed = ['pins', 'modules', 'i2c', 'spi', 'led', 'button', 'tz', 'contacts', 'rules'];
      const bad = Object.keys(a.changes).filter((k) => !allowed.includes(k));
      if (bad.length) fail(`Unknown part(s): ${bad.join(', ')}. Allowed: ${allowed.join(', ')}.`);
      const io: Obj = structuredClone(p.io_config ?? {});
      for (const [k, v] of Object.entries(a.changes)) { if (v === null) delete io[k]; else io[k] = v; }
      const warn: string[] = [];
      const checked = checkIo(io, new Set((p.datastreams ?? []).map((d: Obj) => d.pin)), warn);
      const picked = autoPins(checked, p.hardware, warn);
      await saveProject(ctx, p.id, { io_config: checked });
      return { changed: Object.keys(a.changes), ...(picked.length ? { pins_picked: picked } : {}), warnings: warn };
    },
  },
  {
    name: 'set_board_rule', title: 'Add or change a board rule', write: true,
    description: 'Add a Logic rule that runs on the board (works offline), or change one (give its id). Shape: get_reference topic "logic".',
    inputSchema: obj({ project: S.project, rule: { type: 'object', description: '{ id?, name, on?, when, if?, do }' } }, ['project', 'rule']),
    run: async (ctx, a) => {
      const p = await findProject(ctx, a.project);
      const io: Obj = structuredClone(p.io_config ?? {});
      const rules: Obj[] = io.rules ?? [];
      const old = a.rule?.id ? rules.find((r) => r.id === a.rule.id) : undefined;
      if (a.rule?.id && !old) fail(`No board rule with id ${a.rule.id}. Leave id out to add a new one.`);
      const warn: string[] = [];
      const r = checkRule({ ...(old ?? {}), ...a.rule }, io, warn);
      io.rules = old ? rules.map((x) => (x.id === r.id ? r : x)) : [...rules, r];
      await saveProject(ctx, p.id, { io_config: io });
      return { [old ? 'changed' : 'added']: r, warnings: warn };
    },
  },
  {
    name: 'delete_board_rule', title: 'Remove a board rule', write: true, destructive: true,
    description: 'Remove one Logic rule from the project.',
    inputSchema: obj({ project: S.project, rule_id: { type: 'string' } }, ['project', 'rule_id']),
    run: async (ctx, a) => {
      const p = await findProject(ctx, a.project);
      const io: Obj = structuredClone(p.io_config ?? {});
      const r = (io.rules ?? []).find((x: Obj) => x.id === a.rule_id) ?? fail(`No board rule with id ${a.rule_id}.`);
      io.rules = io.rules.filter((x: Obj) => x.id !== a.rule_id);
      await saveProject(ctx, p.id, { io_config: io });
      return { removed: { id: r.id, name: r.name } };
    },
  },

  /* ---------- devices ---------- */
  {
    name: 'list_devices', title: 'List devices',
    description: 'Devices with status, last seen, firmware and project. Filter by project or status.',
    inputSchema: obj({ project: S.project, status: { type: 'string', enum: ['online', 'offline'] } }),
    run: async (ctx, a) => {
      let qy = ctx.db.from('devices').select(DEVICE_COLS).eq('owner_id', ctx.uid);
      if (a.project) qy = qy.eq('template_id', (await findProject(ctx, a.project)).id);
      if (a.status) qy = qy.eq('status', a.status);
      const [devs, projects] = await Promise.all([q<Obj[]>(qy.order('created_at')), q<Obj[]>(ctx.db.from('templates').select('id,name').eq('owner_id', ctx.uid))]);
      const pn = new Map(projects.map((p) => [p.id, p.name]));
      return devs.map((d) => ({ id: d.id, name: d.name, project: pn.get(d.template_id), status: d.status, last_seen_at: d.last_seen_at, firmware: d.firmware_version, chip: d.chip, tags: d.tags }));
    },
  },
  {
    name: 'get_device', title: 'Read a device',
    description: 'One device: details, contact numbers, and the current value of every datastream (with names and units).',
    inputSchema: obj({ device: S.device, include_token: { type: 'boolean', description: 'Also return the board token (a password for the board). Only if the user needs it.' } }, ['device']),
    run: async (ctx, a) => {
      const d = await findDevice(ctx, a.device, a.include_token ? ',auth_token' : '');
      let contacts: Obj | undefined;
      try { contacts = (await q<Obj>(ctx.db.from('devices').select('contacts').eq('owner_id', ctx.uid).eq('id', d.id).single())).contacts; } catch { contacts = undefined; }
      const [p, state] = await Promise.all([
        q<Obj>(ctx.db.from('templates').select('id,name,datastreams').eq('owner_id', ctx.uid).eq('id', d.template_id).single()),
        q<Obj[]>(ctx.db.from('device_state').select('pin,value,updated_at,source').eq('device_id', d.id)),
      ]);
      const sv = new Map(state.map((s) => [s.pin, s]));
      const values = (p.datastreams ?? []).map((ds: Obj) => {
        const s = sv.get(ds.pin);
        return { pin: vpin(ds.pin), name: ds.name, value: s?.value ?? null, unit: ds.unit, writable: !!ds.writable, updated_at: s?.updated_at ?? null, set_by: s?.source ?? null };
      });
      for (const s of state) if (!(p.datastreams ?? []).some((ds: Obj) => ds.pin === s.pin)) values.push({ pin: vpin(s.pin), name: '(no datastream)', value: s.value, unit: undefined, writable: false, updated_at: s.updated_at, set_by: s.source });
      const { template_id: _t, owner_id: _o, ...rest } = d;
      if (!a.include_token) delete rest.auth_token;
      return { ...rest, project: { id: p.id, name: p.name }, ...(contacts !== undefined ? { contacts } : {}), values };
    },
  },
  {
    name: 'write_value', title: 'Set a datastream value on a device', write: true,
    description: 'Set a datastream on one device, like pressing a switch in the app (e.g. turn a relay on: value "1"). The board gets it within seconds; automations and history see it.',
    inputSchema: obj({ device: S.device, pin: S.pin, value: { type: ['string', 'number', 'boolean'] } }, ['device', 'pin', 'value']),
    run: async (ctx, a) => {
      const d = await findDevice(ctx, a.device);
      const p: Obj = await q(ctx.db.from('templates').select('datastreams').eq('owner_id', ctx.uid).eq('id', d.template_id).single());
      const ds = (p.datastreams ?? []).find((x: Obj) => x.pin === a.pin) ?? fail(`${vpin(a.pin)} is not a datastream of this device's project.`);
      const value = typeof a.value === 'boolean' ? (a.value ? '1' : '0') : String(a.value);
      if (value.length > 1024) fail('The value is too long (max 1024 characters).');
      if (['int', 'double', 'bool'].includes(ds.dataType) && !Number.isFinite(Number(value))) fail(`${vpin(a.pin)} (${ds.name}) takes a number.`);
      await q(ctx.db.from('device_state').upsert({ device_id: d.id, pin: a.pin, value, source: 'app', updated_at: new Date().toISOString() }));
      return { device: d.name, pin: vpin(a.pin), name: ds.name, value, note: ds.writable ? undefined : 'This datastream is marked as a sensor; the board may overwrite it.' };
    },
  },
  {
    name: 'get_history', title: 'Read datastream history',
    description: 'Past values of one datastream on one device, averaged into about 100 points, with min, max, average and latest.',
    inputSchema: obj({ device: S.device, pin: S.pin, hours: { type: 'number', minimum: 0.1, maximum: 720, default: 24 } }, ['device', 'pin']),
    run: async (ctx, a) => {
      const d = await findDevice(ctx, a.device);
      const hours = Math.min(720, Math.max(0.1, Number(a.hours ?? 24)));
      const from = new Date(Date.now() - hours * 3600e3);
      const bucket = Math.max(5, Math.round((hours * 3600) / 100));
      const rows: Obj[] = await q(ctx.db.rpc('telemetry_series', { p_device: d.id, p_pin: a.pin, p_from: from.toISOString(), p_bucket_seconds: bucket }));
      const vs = rows.map((r) => Number(r.v));
      const round = (n: number) => Math.round(n * 1000) / 1000;
      return {
        device: d.name, pin: vpin(a.pin), hours, bucket_seconds: bucket, count: rows.length,
        ...(vs.length ? { min: round(Math.min(...vs)), max: round(Math.max(...vs)), avg: round(vs.reduce((s, v) => s + v, 0) / vs.length), latest: round(vs[vs.length - 1]) } : { note: 'No number values in this time range.' }),
        points: rows.map((r) => [r.t, round(Number(r.v))]),
      };
    },
  },
  {
    name: 'create_device', title: 'Add a device', write: true,
    description: 'Add a device to a project by hand. Boards with the universal firmware usually add themselves with the project App ID + App Key instead. Returns the board token.',
    inputSchema: obj({ project: S.project, name: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } }, ['project', 'name']),
    run: async (ctx, a) => {
      const p = await findProject(ctx, a.project);
      const name = String(a.name ?? '').trim();
      if (!name || name.length > 80) fail('"name" is required (max 80 characters).');
      const d = await q(ctx.db.from('devices').insert({ owner_id: ctx.uid, template_id: p.id, name, tags: (a.tags ?? []).map(String).slice(0, 20) }).select(DEVICE_COLS + ',auth_token').single());
      return { ...d, project: p.name };
    },
  },
  {
    name: 'update_device', title: 'Change a device', write: true,
    description: 'Rename a device, change tags or location, or set its contact numbers ({"Owner": "+639171234567"}; names come from the project contacts). Given contacts replace all numbers of the device.',
    inputSchema: obj({
      device: S.device, name: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } },
      lat: { type: ['number', 'null'] }, lng: { type: ['number', 'null'] },
      contacts: { type: 'object', additionalProperties: { type: 'string' } },
    }, ['device']),
    run: async (ctx, a) => {
      const d = await findDevice(ctx, a.device);
      const patch: Obj = {};
      const warn: string[] = [];
      if (a.name !== undefined) { const n = String(a.name).trim(); if (!n || n.length > 80) fail('"name" must be 1–80 characters.'); patch.name = n; }
      if (a.tags !== undefined) patch.tags = (a.tags as unknown[]).map(String).slice(0, 20);
      if (a.lat !== undefined) { if (a.lat !== null && !(isNum(a.lat) && Math.abs(a.lat) <= 90)) fail('"lat" must be -90…90.'); patch.lat = a.lat; }
      if (a.lng !== undefined) { if (a.lng !== null && !(isNum(a.lng) && Math.abs(a.lng) <= 180)) fail('"lng" must be -180…180.'); patch.lng = a.lng; }
      if (a.contacts !== undefined) {
        const p: Obj = await q(ctx.db.from('templates').select('io_config').eq('owner_id', ctx.uid).eq('id', d.template_id).single());
        const names: string[] = p.io_config?.contacts ?? [];
        const out: Obj = {};
        for (const [k, v] of Object.entries(a.contacts as Obj)) {
          const num = String(v).replace(/[\s()-]/g, '');
          if (!num) continue;
          if (!/^\+?[0-9]{6,15}$/.test(num)) fail(`"${k}": "${v}" is not a phone number, like +639171234567.`);
          if (!names.includes(k)) warn.push(`"${k}" is not a contact name of the project (${names.join(', ') || 'none yet'}); add it with update_hardware contacts.`);
          out[k] = num;
        }
        patch.contacts = out;
      }
      if (!Object.keys(patch).length) fail('Nothing to change.');
      await q(ctx.db.from('devices').update(patch).eq('owner_id', ctx.uid).eq('id', d.id));
      return { changed: Object.keys(patch), warnings: warn };
    },
  },
  {
    name: 'delete_device', title: 'Delete a device', write: true, destructive: true,
    description: 'Delete a device with its values and history. Cannot be undone; ask the user first. Automations that point at it stop working.',
    inputSchema: obj({ device: S.device, confirm_name: { type: 'string', description: 'The device name, typed exactly, to confirm.' } }, ['device', 'confirm_name']),
    run: async (ctx, a) => {
      const d = await findDevice(ctx, a.device);
      if (a.confirm_name !== d.name) fail(`confirm_name must be exactly "${d.name}".`);
      await q(ctx.db.from('devices').delete().eq('owner_id', ctx.uid).eq('id', d.id));
      return { deleted: d.name };
    },
  },

  /* ---------- events ---------- */
  {
    name: 'list_events', title: 'List events and alerts',
    description: 'Recent events and alerts, newest first.',
    inputSchema: obj({ device: S.device, open_only: { type: 'boolean', description: 'Only alerts not yet acknowledged.' }, limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 } }),
    run: async (ctx, a) => {
      let qy = ctx.db.from('events').select('id,device_id,level,code,message,acknowledged,created_at').eq('owner_id', ctx.uid);
      if (a.device) qy = qy.eq('device_id', (await findDevice(ctx, a.device)).id);
      if (a.open_only) qy = qy.eq('acknowledged', false);
      return await q(qy.order('created_at', { ascending: false }).limit(Math.min(200, Math.max(1, a.limit ?? 50))));
    },
  },
  {
    name: 'acknowledge_events', title: 'Acknowledge alerts', write: true,
    description: 'Mark alerts as seen: give event_ids, or all: true for every open alert.',
    inputSchema: obj({ event_ids: { type: 'array', items: { type: 'string' } }, all: { type: 'boolean' } }),
    run: async (ctx, a) => {
      let qy = ctx.db.from('events').update({ acknowledged: true }).eq('owner_id', ctx.uid).eq('acknowledged', false);
      if (a.all !== true) {
        const ids = (a.event_ids ?? []).filter((x: unknown) => typeof x === 'string' && UUID.test(x));
        if (!ids.length) fail('Give event_ids, or all: true.');
        qy = qy.in('id', ids);
      }
      const rows: Obj[] = await q(qy.select('id'));
      return { acknowledged: rows.length };
    },
  },

  /* ---------- automations ---------- */
  {
    name: 'list_automations', title: 'List automations',
    description: 'Server automations with their trigger and actions.',
    inputSchema: obj({}),
    run: async (ctx) => (await q<Obj[]>(ctx.db.from('automations').select('*').eq('owner_id', ctx.uid).order('created_at'))).map(automationOut),
  },
  {
    name: 'save_automation', title: 'Create or change an automation', write: true,
    description: 'Create an automation (leave automation_id out; name, trigger and actions are required) or change one (give automation_id and only what changes, e.g. enabled: false). Shapes: get_reference topic "automations".',
    inputSchema: obj({
      automation_id: { type: 'string' }, name: { type: 'string' }, enabled: { type: 'boolean' },
      trigger: { type: 'object' }, actions: { type: 'array', items: { type: 'object' } },
      cooldown_sec: { type: 'integer', minimum: 0, maximum: 604800 },
    }),
    run: async (ctx, a) => {
      let old: Obj | null = null;
      if (a.automation_id) {
        old = await q(ctx.db.from('automations').select('*').eq('owner_id', ctx.uid).eq('id', a.automation_id).maybeSingle());
        if (!old) fail(`No automation with id ${a.automation_id}. Use list_automations.`);
      } else if (!a.name || !a.trigger || !a.actions) fail('A new automation needs name, trigger and actions.');
      const row: Obj = { owner_id: ctx.uid };
      if (old) row.id = old.id;
      const name = String(a.name ?? old?.name ?? '').trim();
      if (!name || name.length > 80) fail('"name" must be 1–80 characters.');
      row.name = name;
      row.enabled = a.enabled ?? old?.enabled ?? true;
      row.trigger = a.trigger !== undefined ? await checkTrigger(ctx, a.trigger) : old!.trigger;
      row.actions = a.actions !== undefined ? await checkActions(ctx, a.actions) : old!.actions;
      row.cooldown_sec = a.cooldown_sec ?? old?.cooldown_sec ?? 60;
      if (!isInt(row.cooldown_sec, 0, 604800)) fail('"cooldown_sec" must be 0–604800.');
      const saved = await q(old
        ? ctx.db.from('automations').update(row).eq('owner_id', ctx.uid).eq('id', old.id).select('*').single()
        : ctx.db.from('automations').insert(row).select('*').single());
      return { [old ? 'changed' : 'created']: automationOut(saved) };
    },
  },
  {
    name: 'delete_automation', title: 'Delete an automation', write: true, destructive: true,
    description: 'Delete an automation. To pause it instead, use save_automation with enabled: false.',
    inputSchema: obj({ automation_id: { type: 'string' } }, ['automation_id']),
    run: async (ctx, a) => {
      const rows: Obj[] = await q(ctx.db.from('automations').delete().eq('owner_id', ctx.uid).eq('id', String(a.automation_id ?? '')).select('id,name'));
      if (!rows.length) fail(`No automation with id ${a.automation_id}.`);
      return { deleted: rows[0].name };
    },
  },
];

export const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]));

export function toolList(readOnly: boolean) {
  return TOOLS.filter((t) => !readOnly || !t.write).map((t) => ({
    name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema,
    annotations: { title: t.title, readOnlyHint: !t.write, destructiveHint: !!t.destructive, idempotentHint: !t.write || !!t.destructive, openWorldHint: false },
  }));
}
