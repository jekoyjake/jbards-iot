// JBards IoT — Developer REST API (Supabase Edge Function, Deno).
//
// Deploy:  supabase functions deploy api --no-verify-jwt
// Base:    https://<project>.supabase.co/functions/v1/api/v1
// Auth:    Authorization: Bearer jbt_…   (Settings → Developer API in the app; same keys as AI agents)
//
//   GET    /v1/me                         account overview
//   GET    /v1/projects                   GET /v1/projects/:id
//   GET    /v1/devices[?project=&status=] GET /v1/devices/:id
//   GET    /v1/devices/:id/values         GET /v1/devices/:id/values/V3
//   PUT    /v1/devices/:id/values         {"V1": 1, "V2": "on"}
//   GET    /v1/devices/:id/history?pin=V0&hours=24
//   GET    /v1/events[?device=&open=1&limit=]   POST /v1/events/ack {"all": true} | {"ids": [...]}
//   GET    /v1/automations   POST /v1/automations   PATCH|DELETE /v1/automations/:id
//   POST   /v1/sms                        {"device", "to", "text"} (Pro, board with a GSM module)
//
// :id can be the id or the exact name. Answers are {"data": …} or {"error": {"status", "message"}}.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { route } from './router.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type, accept, apikey, x-client-info',
};
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', ...extra } });
const fail = (status: number, message: string, extra: Record<string, string> = {}) => json({ error: { status, message } }, status, extra);

async function sha256(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 120 requests a minute per key (per server instance). */
const hits = new Map<string, number[]>();
function limited(key: string) {
  const now = Date.now(), list = (hits.get(key) ?? []).filter((t) => t > now - 60_000);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 120;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const url = new URL(req.url);
  const path = url.pathname.replace(/^.*?\/api(?=\/|$)/, '') || '/';

  const token = (req.headers.get('authorization') ?? '').match(/^Bearer\s+(\S+)$/i)?.[1] ?? '';
  if (!token) return fail(401, 'Send "Authorization: Bearer jbt_…". Make a key in the app: Settings → Developer API.', { 'WWW-Authenticate': 'Bearer' });
  if (!/^jbt_[0-9a-f]{64}$/.test(token)) return fail(401, 'That is not a JBards API key (jbt_ and 64 letters/numbers).');
  const hash = await sha256(token);
  if (limited(hash)) return fail(429, 'Too many requests: 120 a minute per key.', { 'Retry-After': '30' });
  const { data: key, error } = await admin.from('api_tokens').select('id,owner_id,read_only,last_used_at').eq('token_hash', hash).maybeSingle();
  if (error) return fail(500, 'Could not check the key.');
  if (!key) return fail(401, 'Unknown key: it was deleted, or made in Demo mode.');
  if (!key.last_used_at || Date.now() - Date.parse(key.last_used_at) > 600_000) {
    admin.from('api_tokens').update({ last_used_at: new Date().toISOString() }).eq('id', key.id).then(() => {});
  }

  let body: Record<string, unknown> = {};
  if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
    const text = await req.text();
    if (text.length > 100_000) return fail(413, 'Body bigger than 100 KB.');
    if (text.trim()) {
      try { body = JSON.parse(text); } catch { return fail(400, 'The body is not JSON.'); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'Send a JSON object.');
    }
  }
  const r = await route({ db: admin, uid: key.owner_id as string, readOnly: !!key.read_only }, req.method, path, url.searchParams, body);
  return json(r.body, r.status);
});
