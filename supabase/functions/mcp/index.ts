// JBards IoT — MCP server (Supabase Edge Function, Deno).
// Lets an AI agent (Claude, ChatGPT, Cursor…) read and change the user's
// projects, devices, dashboards, board logic and automations.
//
// Deploy:  supabase functions deploy mcp --no-verify-jwt
// URL:     https://<project>.supabase.co/functions/v1/mcp
// Auth:    Authorization: Bearer jbt_…   (Settings → AI agents in the app)
//          or …/functions/v1/mcp?token=jbt_…  for clients that cannot send headers.
//
// The app stores only the SHA-256 of each token (table api_tokens).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleBody } from './server.ts';

const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } },
);

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type, accept, mcp-protocol-version, mcp-session-id, x-client-info, apikey',
  'Access-Control-Expose-Headers': 'mcp-session-id, www-authenticate',
};
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', ...extra } });

async function sha256(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Token → owner, or the reason it was refused. Notes "last used" at most every 10 minutes. */
async function authenticate(req: Request, url: URL): Promise<{ uid: string; readOnly: boolean } | { why: string; status: number }> {
  const h = req.headers.get('authorization') ?? '';
  const token = (h.match(/^Bearer\s+(\S+)$/i)?.[1] ?? url.searchParams.get('token') ?? '').trim();
  if (!token) return { why: 'No key sent. Send the header "Authorization: Bearer jbt_…".', status: 401 };
  if (!/^jbt_[0-9a-f]{64}$/.test(token)) return { why: `That is not an agent key: it should be "jbt_" and 64 letters/numbers (got ${token.length} characters starting "${token.slice(0, 4)}").`, status: 401 };
  const { data, error } = await admin.from('api_tokens').select('id,owner_id,read_only,last_used_at').eq('token_hash', await sha256(token)).maybeSingle();
  if (error) {
    console.error('api_tokens lookup failed:', error.message);
    return { why: 'The server could not check keys: ' + error.message, status: 500 };
  }
  if (!data) return { why: `Unknown key (${token.slice(0, 12)}…). It was deleted, or made in Demo mode. Create one in JBards IoT → Settings → AI agents while signed in.`, status: 401 };
  if (!data.last_used_at || Date.now() - Date.parse(data.last_used_at) > 600_000) {
    admin.from('api_tokens').update({ last_used_at: new Date().toISOString() }).eq('id', data.id).then(() => {});
  }
  return { uid: data.owner_id as string, readOnly: !!data.read_only };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const url = new URL(req.url);
  if (req.method !== 'POST') {
    // Stateless server: no event stream to open (GET) and no session to end (DELETE).
    return new Response(null, { status: 405, headers: { ...cors, Allow: 'POST' } });
  }
  const who = await authenticate(req, url);
  if ('why' in who) {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: who.why } }, who.status,
      who.status === 401 ? { 'WWW-Authenticate': 'Bearer realm="jbards-iot"' } : {});
  }
  let body: unknown;
  try { body = await req.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
  const out = await handleBody({ db: admin, uid: who.uid, readOnly: who.readOnly }, body);
  return out === null ? new Response(null, { status: 202, headers: cors }) : json(out);
});
