// JBards IoT — in-app AI agent chat (Supabase Edge Function, Deno).
// The app sends the conversation; DeepSeek decides which JBards tools to use
// (the same tools as the MCP server); this function runs them for the signed-in user.
//
// Deploy:   supabase functions deploy agent-chat
// Secret:   supabase secrets set DEEPSEEK_API_KEY=sk-...
// Optional: DEEPSEEK_MODEL (default deepseek-chat), DEEPSEEK_BASE_URL (default https://api.deepseek.com),
//           DEEPSEEK_PRICE_IN / DEEPSEEK_PRICE_CACHED / DEEPSEEK_PRICE_OUT (US$ per million tokens, for the cost shown)
//
// Pro accounts only, up to 10M tokens a day (jb_plan_limits in migration 0009).
// Anything that deletes is never run straight away: the app asks the user first.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { chatTurn } from './agent.ts';

const env = (k: string, d = '') => Deno.env.get(k) ?? d;
const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  // Who is asking: the app's own login.
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: who } = await admin.auth.getUser(jwt);
  const uid = who?.user?.id;
  if (!uid) return json({ error: 'Please sign in again.' }, 401);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }

  const cfg = {
    key: env('DEEPSEEK_API_KEY'),
    model: env('DEEPSEEK_MODEL', 'deepseek-chat'),
    base: env('DEEPSEEK_BASE_URL', 'https://api.deepseek.com').replace(/\/$/, ''),
    price: { in: Number(env('DEEPSEEK_PRICE_IN', '0.30')), cached: Number(env('DEEPSEEK_PRICE_CACHED', '0.03')), out: Number(env('DEEPSEEK_PRICE_OUT', '1.20')) },
    fetch,
  };
  if (!body.stream) {
    const out = await chatTurn(admin, uid, body, cfg);
    return json(out.body, out.status);
  }

  // Live: one JSON line per event, so the app shows each step as it happens.
  // The last line is { type: 'done', status, body } with the same body as the non-live answer.
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(ctrl) {
      const send = (ev: unknown) => { try { ctrl.enqueue(enc.encode(JSON.stringify(ev) + '\n')); } catch { /* the app went away */ } };
      try {
        const out = await chatTurn(admin, uid, body, cfg, send);
        send({ type: 'done', status: out.status, body: out.body });
      } catch (e) {
        send({ type: 'done', status: 500, body: { error: (e as Error).message } });
      }
      ctrl.close();
    },
  });
  return new Response(stream, { headers: { ...cors, 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache' } });
});
