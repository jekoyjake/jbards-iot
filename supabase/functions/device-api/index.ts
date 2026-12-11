// JBards IoT — HTTP device API (Supabase Edge Function, Deno)
// Simple GET-style endpoints for microcontrollers that cannot easily send JSON.
//
// Deploy:  supabase functions deploy device-api --no-verify-jwt
// Base:    https://<project>.supabase.co/functions/v1/device-api
//
//   GET  /connect?app_id=JB-…&app_key=jbk_…&hw=MAC[&name=Kitchen]
//                                                register / look up a board → {"token",…}
//   GET  /update?token=TOKEN&V0=23.5&V1=1        write one or more pins
//   GET  /get?token=TOKEN&V3                      read pin(s) → {"V3":"1"}
//   GET  /isHardwareConnected?token=TOKEN         → true | false
//   POST /sync   {"token","values","since","meta"} full duplex sync
//   POST /photo?token=TOKEN&kind=photo|live[&why=logic]   body: a JPEG (camera boards)
//
// All writes go through the `device_sync` SQL function, so rules,
// history and realtime updates behave exactly like the RPC path.
import { createClient } from 'npm:@supabase/supabase-js@2';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } },
);

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

const PIN = /^[Vv]\d{1,3}$/;

async function sync(token: string, values: Record<string, unknown> = {}, since: string | null = null, meta = {}) {
  const { data, error } = await supabase.rpc('device_sync', {
    p_token: token,
    p_values: values,
    p_since: since,
    p_meta: meta,
  });
  if (error) throw error;
  return data as { server_time: string; pins: Record<string, string> };
}

/** Removes expired photos (files, then rows). Runs after uploads, a few at a time. */
async function cleanup() {
  const { data } = await supabase.rpc('jb_camera_expired', { p_limit: 100 });
  const paths = (data ?? []) as string[];
  if (!paths.length) return;
  const { error } = await supabase.storage.from('camera').remove(paths);
  if (!error) await supabase.rpc('jb_camera_drop', { p_paths: paths });
}

/** A picture from a camera board. */
async function photo(req: Request, url: URL) {
  const token = url.searchParams.get('token') ?? req.headers.get('x-device-token') ?? '';
  const kind = url.searchParams.get('kind') === 'live' ? 'live' : 'photo';
  if (!token) return json({ error: 'token required' }, 400);
  const size = Number(req.headers.get('content-length') ?? 0);
  if (!size || size > 600 * 1024) return json({ error: 'picture too big (600 KB at most)' }, 413);
  const body = new Uint8Array(await req.arrayBuffer());
  if (body.length > 600 * 1024) return json({ error: 'picture too big (600 KB at most)' }, 413);
  // A JPEG starts with FF D8.
  if (body.length < 100 || body[0] !== 0xff || body[1] !== 0xd8) return json({ error: 'send a JPEG picture' }, 400);
  const { data, error } = await supabase.rpc('jb_camera_accept', {
    p_token: token, p_kind: kind, p_bytes: body.length, p_reason: url.searchParams.get('why'),
  });
  if (error) {
    const status = error.code === '28000' ? 401 : error.code === '54000' ? 429 : 400;
    return json({ error: error.message }, status);
  }
  const { path, device_id } = data as { path: string; device_id: string };
  const up = await supabase.storage.from('camera').upload(path, body, {
    contentType: 'image/jpeg', upsert: kind === 'live', cacheControl: kind === 'live' ? '0' : '3600',
  });
  if (up.error) {
    if (kind === 'photo') await supabase.rpc('jb_camera_forget', { p_path: path });
    return json({ error: 'could not save the picture: ' + up.error.message }, 500);
  }
  if (kind === 'live') await supabase.rpc('jb_camera_live_ready', { p_device: device_id });   // the app fetches it now
  else {
    try { await cleanup(); } catch { /* next time */ }
  }
  return json({ ok: true, path });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });

  const url = new URL(req.url);
  const route = url.pathname.split('/').filter(Boolean).pop() ?? '';

  try {
    if (req.method === 'POST' && route === 'sync') {
      const body = await req.json();
      if (typeof body?.token !== 'string') return json({ error: 'token required' }, 400);
      return json(await sync(body.token, body.values ?? {}, body.since ?? null, body.meta ?? {}));
    }

    if (req.method === 'POST' && route === 'photo') return await photo(req, url);

    if (route === 'connect') {
      const q = url.searchParams;
      if (!q.get('app_id') || !q.get('app_key') || !q.get('hw')) return json({ error: 'app_id, app_key and hw required' }, 400);
      const { data, error } = await supabase.rpc('device_connect', {
        p_app_id: q.get('app_id'), p_app_key: q.get('app_key'), p_hardware_id: q.get('hw'), p_name: q.get('name'),
      });
      if (error) return json({ error: error.message }, error.code === '28000' ? 401 : 400);
      return json(data);
    }

    const token = url.searchParams.get('token');
    if (!token) return json({ error: 'token required' }, 400);

    switch (route) {
      case 'update': {
        const values: Record<string, string> = {};
        for (const [k, v] of url.searchParams) if (PIN.test(k)) values[k.toUpperCase()] = v;
        if (!Object.keys(values).length) return json({ error: 'no pins given, e.g. &V0=1' }, 400);
        await sync(token, values, new Date().toISOString());
        return new Response(null, { status: 200, headers: cors });
      }
      case 'get': {
        const wanted = [...url.searchParams.keys()].filter((k) => PIN.test(k)).map((k) => k.toUpperCase());
        const { pins } = await sync(token);
        const out = wanted.length ? Object.fromEntries(wanted.map((k) => [k, pins[k] ?? null])) : pins;
        return json(out);
      }
      case 'isHardwareConnected': {
        const { data, error } = await supabase
          .from('devices').select('status').eq('auth_token', token).maybeSingle();
        if (error) throw error;
        if (!data) return json({ error: 'Invalid token' }, 401);
        return json(data.status === 'online');
      }
      default:
        return json({ error: `unknown route "${route}"` }, 404);
    }
  } catch (e) {
    const msg = (e as { message?: string }).message ?? String(e);
    return json({ error: msg }, msg.includes('Invalid device token') ? 401 : 500);
  }
});
