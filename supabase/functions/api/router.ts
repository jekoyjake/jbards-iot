// JBards IoT — Developer REST API routes.
// Each route runs one of the checked MCP tools (supabase/functions/mcp/tools.ts), so the REST API,
// the AI agent and the MCP server share the same rules: owner-only rows, read-only keys, value checks.
import { type Ctx, TOOL_MAP, ToolError } from '../mcp/tools.ts';

// deno-lint-ignore no-explicit-any
type Obj = Record<string, any>;
export interface ApiResult { status: number; body: unknown }

const err = (status: number, message: string): ApiResult => ({ status, body: { error: { status, message } } });
const PIN = /^[Vv]?(\d{1,3})$/;
const pinOf = (s: string) => { const m = String(s).match(PIN); const n = m ? Number(m[1]) : NaN; return n >= 0 && n <= 255 ? n : null; };
const bool = (v: string | null) => v === '1' || v === 'true';

async function tool(ctx: Ctx, name: string, args: Obj) {
  const t = TOOL_MAP.get(name);
  if (!t) throw new Error('missing tool ' + name);
  if (t.write && ctx.readOnly) throw Object.assign(new ToolError('This key is read-only. Make a full-access key in Settings → Developer API.'), { status: 403 });
  return await t.run(ctx, args);
}

type Handler = (ctx: Ctx, p: string[], q: URLSearchParams, body: Obj) => Promise<unknown>;
interface Route { method: string; path: RegExp; run: Handler; status?: number }

const ROUTES: Route[] = [
  { method: 'GET', path: /^\/v1\/me$/, run: (c) => tool(c, 'get_overview', {}) },

  /* projects */
  { method: 'GET', path: /^\/v1\/projects$/, run: (c) => tool(c, 'list_projects', {}) },
  { method: 'GET', path: /^\/v1\/projects\/([^/]+)$/, run: (c, p) => tool(c, 'get_project', { project: p[0] }) },

  /* devices */
  {
    method: 'GET', path: /^\/v1\/devices$/,
    run: (c, _p, q) => tool(c, 'list_devices', { ...(q.get('project') ? { project: q.get('project') } : {}), ...(q.get('status') ? { status: q.get('status') } : {}) }),
  },
  { method: 'GET', path: /^\/v1\/devices\/([^/]+)$/, run: (c, p) => tool(c, 'get_device', { device: p[0] }) },
  {
    method: 'GET', path: /^\/v1\/devices\/([^/]+)\/values$/,
    run: async (c, p) => {
      const d = await tool(c, 'get_device', { device: p[0] }) as Obj;
      return Object.fromEntries((d.values as Obj[]).map((v) => [v.pin, { value: v.value, name: v.name, unit: v.unit ?? null, updated_at: v.updated_at }]));
    },
  },
  {
    method: 'GET', path: /^\/v1\/devices\/([^/]+)\/values\/([^/]+)$/,
    run: async (c, p) => {
      const pin = pinOf(p[1]);
      if (pin === null) throw Object.assign(new ToolError('Use a pin like V3.'), { status: 400 });
      const d = await tool(c, 'get_device', { device: p[0] }) as Obj;
      const v = (d.values as Obj[]).find((x) => x.pin === 'V' + pin);
      if (!v) throw Object.assign(new ToolError(`V${pin} has no value on this device.`), { status: 404 });
      return { pin: v.pin, value: v.value, name: v.name, unit: v.unit ?? null, updated_at: v.updated_at };
    },
  },
  {
    // { "V1": 1, "V5": "hello" }  or  { "pin": 1, "value": 1 }
    method: 'PUT', path: /^\/v1\/devices\/([^/]+)\/values$/,
    run: async (c, p, _q, body) => {
      const pairs: [number, unknown][] = [];
      if (body && 'pin' in body && 'value' in body) {
        const pin = pinOf(String(body.pin));
        if (pin === null) throw Object.assign(new ToolError('"pin" must be 0–255 (or "V3").'), { status: 400 });
        pairs.push([pin, body.value]);
      } else {
        for (const [k, v] of Object.entries(body ?? {})) {
          const pin = pinOf(k);
          if (pin === null) throw Object.assign(new ToolError(`"${k}" is not a pin: use keys like "V1".`), { status: 400 });
          pairs.push([pin, v]);
        }
      }
      if (!pairs.length || pairs.length > 20) throw Object.assign(new ToolError('Send 1–20 values, like {"V1": 1}.'), { status: 400 });
      const out: Obj[] = [];
      for (const [pin, value] of pairs) out.push(await tool(c, 'write_value', { device: p[0], pin, value }) as Obj);
      return { written: out };
    },
  },
  {
    method: 'GET', path: /^\/v1\/devices\/([^/]+)\/history$/,
    run: (c, p, q) => {
      const pin = pinOf(q.get('pin') ?? '');
      if (pin === null) throw Object.assign(new ToolError('Add ?pin=V3 (and optionally &hours=24).'), { status: 400 });
      return tool(c, 'get_history', { device: p[0], pin, ...(q.get('hours') ? { hours: Number(q.get('hours')) } : {}) });
    },
  },

  /* events */
  {
    method: 'GET', path: /^\/v1\/events$/,
    run: (c, _p, q) => tool(c, 'list_events', {
      ...(q.get('device') ? { device: q.get('device') } : {}), ...(bool(q.get('open')) ? { open_only: true } : {}),
      ...(q.get('limit') ? { limit: Number(q.get('limit')) } : {}),
    }),
  },
  { method: 'POST', path: /^\/v1\/events\/ack$/, run: (c, _p, _q, b) => tool(c, 'acknowledge_events', b.all === true ? { all: true } : { event_ids: b.ids ?? b.event_ids ?? [] }) },

  /* SMS through a board with a GSM module (Pro) */
  {
    method: 'POST', path: /^\/v1\/sms$/, status: 202,
    run: async (c, _p, _q, b) => {
      if (c.readOnly) throw Object.assign(new ToolError('This key is read-only. Make a full-access key in Settings → Developer API.'), { status: 403 });
      if (!b.device) throw Object.assign(new ToolError('Send "device" (id or name of a board with a GSM module), "to" and "text".'), { status: 400 });
      const d = await tool(c, 'get_device', { device: String(b.device) }) as Obj;
      const { data, error } = await c.db.rpc('jb_sms_enqueue', {
        p_owner: c.uid, p_template: null, p_device: d.id, p_phone: String(b.to ?? ''), p_text: String(b.text ?? '').slice(0, 480),
        p_kind: 'api', p_minutes: Math.max(1, Math.min(60, Number(b.minutes ?? 10))),
      });
      if (error) {
        const status = /RATE_LIMIT/.test(error.message) ? 429 : /PLAN_LIMIT/.test(error.message) ? 402 : 400;
        throw Object.assign(new ToolError(error.message.replace(/^[A-Z_]+: /, '')), { status });
      }
      return { id: data, status: 'queued', device: d.name };
    },
  },

  /* automations */
  { method: 'GET', path: /^\/v1\/automations$/, run: (c) => tool(c, 'list_automations', {}) },
  { method: 'POST', path: /^\/v1\/automations$/, status: 201, run: async (c, _p, _q, b) => ((await tool(c, 'save_automation', strip(b))) as Obj).created },
  { method: 'PATCH', path: /^\/v1\/automations\/([^/]+)$/, run: async (c, p, _q, b) => ((await tool(c, 'save_automation', { ...strip(b), automation_id: p[0] })) as Obj).changed },
  { method: 'DELETE', path: /^\/v1\/automations\/([^/]+)$/, run: (c, p) => tool(c, 'delete_automation', { automation_id: p[0] }) },
];

const strip = (b: Obj) => {
  const { automation_id: _a, ...rest } = b ?? {};
  return Object.fromEntries(Object.entries(rest).filter(([k]) => ['name', 'enabled', 'trigger', 'actions', 'cooldown_sec'].includes(k)));
};

/** Every route, for 405 answers and the index page. */
export const ROUTE_LIST = ROUTES.map((r) => `${r.method} ${r.path.source.replace(/^\^|\$$/g, '').replace(/\\\//g, '/').replace(/\(\[\^\/\]\+\)/g, ':id')}`);

export async function route(ctx: Ctx, method: string, path: string, query: URLSearchParams, body: Obj): Promise<ApiResult> {
  const clean = path.replace(/\/+$/, '') || '/';
  if (clean === '/' || clean === '/v1') return { status: 200, body: { name: 'JBards IoT API', version: 1, routes: ROUTE_LIST, docs: 'Settings → Developer API in the app' } };
  let pathMatched = false;
  for (const r of ROUTES) {
    const m = clean.match(r.path);
    if (!m) continue;
    pathMatched = true;
    if (r.method !== method) continue;
    try {
      const data = await r.run(ctx, m.slice(1).map(decodeURIComponent), query, body ?? {});
      return { status: r.status ?? 200, body: { data } };
    } catch (e) {
      if (e instanceof ToolError) {
        const msg = e.message;
        const status = (e as { status?: number }).status ?? (/^No (project|device|automation)|not found|Unknown (device|project)/i.test(msg) ? 404 : 400);
        return err(status, msg);
      }
      console.error(e);
      return err(500, 'Server error');
    }
  }
  return pathMatched ? err(405, `Method ${method} is not allowed here.`) : err(404, `No route ${method} ${clean}. GET /v1 lists them.`);
}
