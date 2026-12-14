// JBards IoT — Internet modules (Supabase Edge Function, Deno)
//
// Deploy:  supabase functions deploy net --no-verify-jwt
// Base:    https://<project>.supabase.co/functions/v1/net
//
//   POST /test                 (signed-in user)  run a Web API module once, return the reply
//   POST /tick                 (x-jb-cron)       run the Web API modules that are due (pg_cron, every minute)
//   POST /hook/<id>            (anyone, checked) incoming webhook: set datastreams or send an SMS
//
// Needs the secret JB_CRON_SECRET (same value as the Vault secret jb_cron_secret).
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  buildRequest, fill, mapValues, maskPhone, NetModule, phoneOf, preview, safeFetch, sameText, secretNames, verifyStandard, withSecrets,
} from '../_shared/net.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-jb-token, webhook-id, webhook-timestamp, webhook-signature',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

async function secretsFor(owner: string, names: string[]) {
  const out: Record<string, string> = {};
  for (const n of names) {
    const { data } = await db.rpc('jb_secret_value', { p_owner: owner, p_name: n });
    if (typeof data === 'string') out[n] = data;
  }
  return out;
}

/** One Web API run: fetch, map, write. */
async function runModule(owner: string, plan: string, m: NetModule) {
  const req = buildRequest(m);
  if (req.custom && plan !== 'pro') return { ok: false, status: 'error: Custom URLs are part of Pro', ms: 0, values: {} as Record<string, string> };
  const names = secretNames(req);
  const res = await safeFetch(withSecrets(req, await secretsFor(owner, names)));
  if (!res.ok) return { ok: false, status: 'error: ' + (res.error ?? res.status), ms: res.ms, values: {}, res };
  const { values, missing } = mapValues(res.json, m.map ?? []);
  return { ok: true, status: missing.length ? `ok, missing: ${missing.slice(0, 3).join(', ')}` : 'ok', ms: res.ms, values, res };
}

/* ---------------- /test ---------------- */
const testHits = new Map<string, number[]>();
async function test(req: Request) {
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: { user } } = await db.auth.getUser(jwt);
  if (!user) return json({ error: 'Sign in first' }, 401);
  const hits = (testHits.get(user.id) ?? []).filter((t) => t > Date.now() - 60_000);
  if (hits.length >= 20) return json({ error: 'Too many tests: wait a minute' }, 429);
  testHits.set(user.id, [...hits, Date.now()]);
  const body = await req.json().catch(() => ({}));
  const m = body?.module as NetModule | undefined;
  if (!m || m.type !== 'webapi') return json({ error: 'module required' }, 400);
  const { data: plan } = await db.rpc('jb_plan_of', { p_owner: user.id });
  const r = await runModule(user.id, String(plan ?? 'free'), m);
  return json({
    ok: r.ok, status: r.status, ms: r.ms, values: r.values, http: r.res?.status ?? null,
    json: r.res?.json !== undefined ? preview(r.res.json) : null, text: r.res && r.res.json === undefined ? r.res.text.slice(0, 2000) : null,
  });
}

/* ---------------- /tick ---------------- */
async function tick(req: Request) {
  const want = Deno.env.get('JB_CRON_SECRET') ?? '';
  if (!want || !sameText(req.headers.get('x-jb-cron') ?? '', want)) return json({ error: 'forbidden' }, 403);
  const started = Date.now();
  const { data: due, error } = await db.rpc('jb_net_due', { p_limit: 40 });
  if (error) return json({ error: error.message }, 500);
  let ran = 0;
  const list = (due ?? []) as { template_id: string; owner_id: string; plan: string; module: NetModule }[];
  // 5 at a time, stop before the 60 s limit.
  for (let i = 0; i < list.length && Date.now() - started < 40_000; i += 5) {
    await Promise.all(list.slice(i, i + 5).map(async (row) => {
      const m = row.module;
      const r = await runModule(row.owner_id, row.plan, m).catch((e) => ({ ok: false, status: 'error: ' + (e as Error).message, ms: 0, values: {} as Record<string, string> }));
      const values = { ...r.values };
      if (m.out?.['status'] !== undefined) values['V' + m.out['status']] = r.status.slice(0, 120);
      if (Object.keys(values).length) await db.rpc('jb_net_write', { p_template: row.template_id, p_values: values, p_source: 'web' });
      await db.rpc('jb_net_done', {
        p_template: row.template_id, p_module: m.id, p_ok: r.ok, p_status: r.status, p_ms: r.ms, p_every_min: Number(m.opt?.['every'] ?? 15),
      });
      ran++;
    }));
  }
  return json({ ran, due: list.length, ms: Date.now() - started });
}

/* ---------------- /hook/<id> ---------------- */
async function hook(req: Request, id: string) {
  const fail = (status: number, message: string) => json({ error: { http_code: status, message } }, status);
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > 64 * 1024) return fail(413, 'Body bigger than 64 KB');
  const body = await req.text();
  if (body.length > 64 * 1024) return fail(413, 'Body bigger than 64 KB');
  if (!/^[A-Za-z0-9]{20,40}$/.test(id)) return fail(404, 'Unknown webhook');
  const { data: h } = await db.rpc('jb_hook_get', { p_id: id });
  if (!h || !h.module) return fail(404, 'Unknown webhook');
  const log = (status: number, note: string) => db.rpc('jb_hook_logged', { p_id: id, p_status: status, p_note: note });
  if (h.plan !== 'pro') { await log(402, 'Pro needed'); return fail(402, 'Incoming webhooks are part of Pro'); }
  if (Number(h.recent) >= 10) { await log(429, 'over 10 a minute'); return fail(429, 'Too many requests: 10 a minute'); }

  const opt = (h.module.opt ?? {}) as Record<string, unknown>;
  const check = String(opt['check'] ?? 'signed');
  if (check === 'signed') {
    const why = await verifyStandard(h.secret, req.headers, body);
    if (why) { await log(401, why); return fail(401, why); }
  } else if (check === 'token') {
    const got = req.headers.get('x-jb-token') ?? (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!sameText(got, h.secret)) { await log(401, 'wrong token'); return fail(401, 'Wrong token'); }
  } else if (opt['mode'] === 'sms') {
    await log(401, 'SMS needs a check'); return fail(401, 'SMS webhooks must be checked (token or signature)');
  }

  let data: unknown;
  try { data = body ? JSON.parse(body) : {}; } catch { data = { body }; }
  const reply = () => {
    const r = String(opt['reply'] ?? '{}');
    try { JSON.parse(r); return new Response(r, { status: 200, headers: { ...cors, 'content-type': 'application/json' } }); }
    catch { return new Response(r, { status: 200, headers: { ...cors, 'content-type': 'text/plain' } }); }
  };

  if (opt['mode'] === 'sms') {
    const phone = phoneOf(fill(String(opt['to'] ?? '{{phone}}'), data));
    const text = fill(String(opt['text'] ?? '{{text}}'), data).trim();
    const { error } = await db.rpc('jb_sms_enqueue', {
      p_owner: h.owner_id, p_template: h.template_id, p_device: null, p_phone: phone, p_text: text,
      p_kind: opt['kind'] === 'otp' ? 'otp' : 'hook', p_minutes: 2,
    });
    if (error) {
      const msg = error.message.replace(/^[A-Z_]+: /, '');
      const status = /RATE_LIMIT/.test(error.message) ? 429 : /PLAN_LIMIT/.test(error.message) ? 402 : 400;
      await log(status, msg);
      return fail(status, msg);
    }
    await log(200, 'SMS queued → ' + maskPhone(phone));
    return reply();
  }

  const { values, missing } = mapValues(data, (h.module.map ?? []) as { path: string; v: number }[]);
  if (!Object.keys(values).length) { await log(400, 'no mapped values: ' + missing.join(', ')); return fail(400, 'None of the mapped fields were in the request'); }
  const { error } = await db.rpc('jb_net_write', { p_template: h.template_id, p_values: values, p_source: 'hook' });
  if (error) { await log(500, error.message); return fail(500, 'Could not save'); }
  await log(200, 'set ' + Object.keys(values).join(', ') + (missing.length ? ' (missing ' + missing.join(', ') + ')' : ''));
  return reply();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const path = new URL(req.url).pathname.replace(/^.*\/net/, '');
  try {
    if (path === '/test') return await test(req);
    if (path === '/tick') return await tick(req);
    const m = path.match(/^\/hook\/([^/]+)$/);
    if (m) return await hook(req, m[1]);
    return json({ error: 'unknown route' }, 404);
  } catch (e) {
    console.error(e);
    return json({ error: 'Server error' }, 500);
  }
});
