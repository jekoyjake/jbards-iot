/**
 * JBards IoT — API proxy (Cloudflare Worker)
 *
 * Serves your Supabase project from your own domain, e.g.
 *   https://iot.example.com/api/rest/v1/...      → https://<ref>.supabase.co/rest/v1/...
 *   wss://iot.example.com/api/realtime/v1/...    → wss://<ref>.supabase.co/realtime/v1/...
 *
 * The Supabase URL and key live only here, as Worker secrets.
 * The web app and the boards use the placeholder key "proxy" (or none at all);
 * this Worker swaps in the real key on every request.
 *
 * Everything outside /api is the web app, fetched from APP_ORIGIN (Firebase Hosting):
 *   https://iot.example.com/devices              → https://<site>.web.app/devices
 *
 * Secrets:  SUPABASE_URL  https://<ref>.supabase.co
 *           SUPABASE_KEY  sb_publishable_…  (never the secret / service-role key)
 * Vars:     PATH_PREFIX   /api
 *           APP_ORIGIN    https://<site>.web.app  (optional: without it, non-API paths return 404)
 */

const PLACEHOLDER_KEY = 'proxy';

// Only these Supabase services are reachable through the proxy.
const ALLOWED = ['/rest/v1/', '/auth/v1/', '/realtime/v1/', '/functions/v1/', '/storage/v1/'];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const prefix = (env.PATH_PREFIX ?? '/api').replace(/\/$/, '');

    if (!url.pathname.startsWith(prefix + '/')) {
      return env.APP_ORIGIN ? serveApp(request, url, env.APP_ORIGIN) : text('Not found', 404);
    }
    const path = url.pathname.slice(prefix.length);
    if (!ALLOWED.some((p) => path.startsWith(p))) return text('Not found', 404);
    if (!env.SUPABASE_URL || !env.SUPABASE_KEY) return text('Proxy not configured', 500);

    const upstream = new URL(env.SUPABASE_URL);
    const target = new URL(path + url.search, upstream);
    // Realtime sends the key as a query parameter.
    if (target.searchParams.has('apikey')) target.searchParams.set('apikey', env.SUPABASE_KEY);

    const headers = new Headers(request.headers);
    headers.set('apikey', env.SUPABASE_KEY);
    const bearer = (headers.get('authorization') ?? '').replace(/^Bearer\s*/i, '');
    if (!bearer || bearer === PLACEHOLDER_KEY || bearer === env.SUPABASE_KEY) {
      // No signed-in user: new-style keys go in `apikey` only, legacy JWT anon keys also as Bearer.
      if (env.SUPABASE_KEY.startsWith('sb_')) headers.delete('authorization');
      else headers.set('authorization', `Bearer ${env.SUPABASE_KEY}`);
    }
    headers.delete('host');
    headers.delete('cf-connecting-ip');

    const hasBody = !['GET', 'HEAD'].includes(request.method);
    const res = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      duplex: 'half',   // streamed request bodies (required by the Fetch spec outside Workers)
      redirect: 'manual',
    });

    if (res.status === 101) return res;   // WebSocket upgrade (Realtime) passes straight through

    // Database answers are small JSON: send them whole, with a Content-Length, instead of
    // streamed in chunks. Boards' HTTP clients (ESP32/ESP8266 HTTPClient) read the raw stream
    // and can't parse chunked bodies.
    const body = path.startsWith('/rest/v1/') ? await res.arrayBuffer() : res.body;
    const out = new Response(body, res);   // mutable copy of the response
    hideUpstream(out.headers);

    // Keep redirects (auth email links, OAuth) on your domain.
    const location = out.headers.get('location');
    if (location && location.startsWith(upstream.origin)) {
      out.headers.set('location', url.origin + prefix + location.slice(upstream.origin.length));
    }
    return out;
  },
};

// Response headers that name the backend (project ref, gateway, PostgREST). None are used by
// supabase-js or the boards; Content-Range, CORS and caching headers are kept.
const HIDDEN_PREFIXES = ['sb-', 'x-envoy-'];
const HIDDEN_HEADERS = ['proxy-status', 'report-to', 'nel', 'x-supabase-api-version'];

function hideUpstream(headers) {
  for (const name of [...headers.keys()]) {
    if (HIDDEN_PREFIXES.some((p) => name.startsWith(p)) || HIDDEN_HEADERS.includes(name)) headers.delete(name);
  }
  // Cookies scoped to the backend's domain are useless on yours (browsers reject them) and reveal it.
  const cookies = headers.getSetCookie ? headers.getSetCookie() : [];
  if (cookies.some((c) => /domain=\.?supabase\.co/i.test(c))) {
    headers.delete('set-cookie');
    for (const c of cookies) if (!/domain=\.?supabase\.co/i.test(c)) headers.append('set-cookie', c);
  }
}

/** The web app: pass the request to Firebase Hosting and keep redirects on this domain. */
async function serveApp(request, url, appOrigin) {
  const origin = new URL(appOrigin);
  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('cf-connecting-ip');
  const res = await fetch(new URL(url.pathname + url.search, origin), {
    method: request.method,
    headers,
    body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
    duplex: 'half',
    redirect: 'manual',
  });
  const location = res.headers.get('location');
  if (!location || !location.startsWith(origin.origin)) return res;
  const out = new Response(res.body, res);
  out.headers.set('location', url.origin + location.slice(origin.origin.length));
  return out;
}

function text(body, status) {
  return new Response(body, { status, headers: { 'content-type': 'text/plain' } });
}
