// JBards IoT — shared helpers for the Internet modules (Web API, incoming webhooks).
// Pure TypeScript: runs in the Supabase Edge runtime (Deno) and in Node for tests.

/* ------------------------------------------------------------------ */
/* Presets: the server builds the URL, so a Free preset can't be      */
/* turned into an arbitrary request.                                  */
/* ------------------------------------------------------------------ */

export interface Preset {
  id: string;
  label: string;
  /** Builds the URL from the module's settings (lat / lon / base / to / ...). */
  url: (o: Record<string, unknown>) => string;
  /** Suggested fields to map, shown in the app. */
  fields: { path: string; label: string; unit?: string }[];
}

const num = (v: unknown, def: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
};
const lat = (o: Record<string, unknown>) => Math.max(-90, Math.min(90, num(o['lat'], 14.5995))).toFixed(4);
const lon = (o: Record<string, unknown>) => Math.max(-180, Math.min(180, num(o['lon'], 120.9842))).toFixed(4);
const code = (v: unknown, def: string) => (typeof v === 'string' && /^[A-Za-z]{3}$/.test(v) ? v.toUpperCase() : def);

export const PRESETS: Preset[] = [
  {
    id: 'weather', label: 'Weather now',
    url: (o) => `https://api.open-meteo.com/v1/forecast?latitude=${lat(o)}&longitude=${lon(o)}&current=temperature_2m,relative_humidity_2m,rain,wind_speed_10m,is_day,weather_code&timezone=auto`,
    fields: [
      { path: 'current.temperature_2m', label: 'Outside temperature', unit: '°C' },
      { path: 'current.relative_humidity_2m', label: 'Outside humidity', unit: '%' },
      { path: 'current.rain', label: 'Rain', unit: 'mm' },
      { path: 'current.wind_speed_10m', label: 'Wind', unit: 'km/h' },
      { path: 'current.is_day', label: 'Daytime (1/0)' },
    ],
  },
  {
    id: 'forecast', label: 'Rain forecast (today and tomorrow)',
    url: (o) => `https://api.open-meteo.com/v1/forecast?latitude=${lat(o)}&longitude=${lon(o)}&daily=precipitation_probability_max,precipitation_sum,temperature_2m_max,temperature_2m_min&forecast_days=2&timezone=auto`,
    fields: [
      { path: 'daily.precipitation_probability_max[0]', label: 'Rain chance today', unit: '%' },
      { path: 'daily.precipitation_probability_max[1]', label: 'Rain chance tomorrow', unit: '%' },
      { path: 'daily.temperature_2m_max[0]', label: 'High today', unit: '°C' },
      { path: 'daily.temperature_2m_min[0]', label: 'Low today', unit: '°C' },
    ],
  },
  {
    id: 'sun', label: 'Sunrise and sunset',
    url: (o) => `https://api.open-meteo.com/v1/forecast?latitude=${lat(o)}&longitude=${lon(o)}&daily=sunrise,sunset&forecast_days=1&timezone=auto`,
    fields: [
      { path: 'daily.sunrise[0]', label: 'Sunrise' },
      { path: 'daily.sunset[0]', label: 'Sunset' },
    ],
  },
  {
    id: 'rate', label: 'Exchange rate',
    url: (o) => `https://open.er-api.com/v6/latest/${code(o['base'], 'USD')}`,
    fields: [
      { path: 'rates.PHP', label: 'USD → PHP' },
      { path: 'rates.EUR', label: 'USD → EUR' },
    ],
  },
  {
    id: 'quake', label: 'Earthquakes near me (24 h)',
    url: (o) => `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&latitude=${lat(o)}&longitude=${lon(o)}&maxradiuskm=${Math.max(10, Math.min(1000, num(o['km'], 300)))}&minmagnitude=3&orderby=time&limit=20&starttime=${new Date(Date.now() - 86400e3).toISOString().slice(0, 19)}`,
    fields: [
      { path: 'features.length', label: 'Earthquakes (24 h)' },
      { path: 'features[0].properties.mag', label: 'Latest magnitude' },
      { path: 'features[0].properties.place', label: 'Latest place' },
    ],
  },
  {
    id: 'prayer', label: 'Prayer times',
    url: (o) => `https://api.aladhan.com/v1/timings?latitude=${lat(o)}&longitude=${lon(o)}&method=${Math.round(num(o['method'], 3))}`,
    fields: [
      { path: 'data.timings.Fajr', label: 'Fajr' },
      { path: 'data.timings.Dhuhr', label: 'Dhuhr' },
      { path: 'data.timings.Asr', label: 'Asr' },
      { path: 'data.timings.Maghrib', label: 'Maghrib' },
      { path: 'data.timings.Isha', label: 'Isha' },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Module settings                                                     */
/* ------------------------------------------------------------------ */

export interface MapRow { path: string; v: number; scale?: number }
export interface NetModule {
  id: string;
  type: 'webapi' | 'webhook';
  opt?: Record<string, unknown>;
  map?: MapRow[];
  out?: Record<string, number>;
  in?: Record<string, number>;
  headers?: { name: string; value: string }[];
}

/** The request a Web API module makes. Custom URLs may use {{secret:NAME}} in the URL, headers and body. */
export function buildRequest(m: NetModule): { url: string; method: 'GET' | 'POST'; headers: Record<string, string>; body?: string; custom: boolean } {
  const o = m.opt ?? {};
  const preset = String(o['preset'] ?? 'weather');
  if (preset !== 'custom') {
    const p = PRESETS.find((x) => x.id === preset) ?? PRESETS[0];
    return { url: p.url(o), method: 'GET', headers: { accept: 'application/json' }, custom: false };
  }
  const method = o['method'] === 'POST' ? 'POST' : 'GET';
  const headers: Record<string, string> = { accept: 'application/json' };
  for (const h of m.headers ?? []) {
    const name = String(h.name ?? '').trim();
    if (/^[A-Za-z0-9-]{1,60}$/.test(name) && !/^(host|content-length|connection|transfer-encoding|cookie)$/i.test(name)) headers[name.toLowerCase()] = String(h.value ?? '');
  }
  const body = method === 'POST' ? String(o['body'] ?? '') : undefined;
  if (body && !headers['content-type']) headers['content-type'] = 'application/json';
  return { url: String(o['url'] ?? '').trim(), method, headers, body, custom: true };
}

/** Names of the secrets a request uses ({{secret:NAME}}). */
export function secretNames(r: { url: string; headers: Record<string, string>; body?: string }) {
  const all = [r.url, r.body ?? '', ...Object.values(r.headers)].join('\n');
  return [...new Set([...all.matchAll(/\{\{\s*secret:([A-Z][A-Z0-9_]{0,39})\s*\}\}/g)].map((x) => x[1]))];
}
/** Puts secret values in; a missing secret becomes an empty string. */
export function withSecrets<T extends { url: string; headers: Record<string, string>; body?: string }>(r: T, secrets: Record<string, string>): T {
  const put = (s: string, enc = false) => s.replace(/\{\{\s*secret:([A-Z][A-Z0-9_]{0,39})\s*\}\}/g, (_, n) => (enc ? encodeURIComponent(secrets[n] ?? '') : secrets[n] ?? ''));
  return { ...r, url: put(r.url, true), headers: Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k, put(v)])), body: r.body === undefined ? undefined : put(r.body) };
}

/* ------------------------------------------------------------------ */
/* Safe fetch: https, public addresses only, 10 s, 64 KB              */
/* ------------------------------------------------------------------ */

export const MAX_BYTES = 64 * 1024;
export const TIMEOUT_MS = 10_000;

const BLOCKED_NAMES = /(^|\.)(localhost|local|internal|lan|home|corp|intranet|localdomain|home\.arpa|in-addr\.arpa|ip6\.arpa)$/i;

export function privateIp(ip: string): boolean {
  const v4 = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
  }
  const s = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (s.startsWith('::ffff:')) return privateIp(s.slice(7));
  return s === '::' || s === '::1' || /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || /^ff/.test(s);
}

/** Why a URL can't be fetched, or null when it's fine (DNS is checked too when available). */
export async function urlProblem(raw: string): Promise<string | null> {
  let u: URL;
  try { u = new URL(raw); } catch { return 'Not a valid URL'; }
  if (u.protocol !== 'https:') return 'Use an https:// address';
  if (u.username || u.password) return 'No user names or passwords in the URL (use a secret in a header)';
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (/^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')) return 'Use a domain name, not an IP address';
  if (!host.includes('.') || BLOCKED_NAMES.test(host)) return 'Local and private addresses are not allowed';
  if (u.port && u.port !== '443') return 'Only the normal https port (443) is allowed';
  const resolve = (globalThis as { Deno?: { resolveDns?: (h: string, t: string) => Promise<string[]> } }).Deno?.resolveDns;
  if (resolve) {
    for (const t of ['A', 'AAAA']) {
      try {
        const ips = await resolve(host, t);
        if (ips.some(privateIp)) return 'That name points to a private address';
      } catch { /* no records of this type */ }
    }
  }
  return null;
}

export interface FetchResult { ok: boolean; status: number; ms: number; text: string; json?: unknown; error?: string; truncated?: boolean }

/** Fetches with all the checks; follows up to 3 redirects, checking each address. */
export async function safeFetch(req: { url: string; method: 'GET' | 'POST'; headers: Record<string, string>; body?: string }, fetcher: typeof fetch = fetch): Promise<FetchResult> {
  const t0 = Date.now();
  let url = req.url;
  const fail = (error: string, status = 0): FetchResult => ({ ok: false, status, ms: Date.now() - t0, text: '', error });
  for (let hop = 0; hop <= 3; hop++) {
    const bad = await urlProblem(url);
    if (bad) return fail(bad);
    let res: Response;
    try {
      res = await fetcher(url, {
        method: hop === 0 ? req.method : 'GET', headers: { 'user-agent': 'JBards-IoT/1.0', ...req.headers },
        body: hop === 0 ? req.body : undefined, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      return fail((e as Error).name === 'TimeoutError' ? 'No answer within 10 s' : 'Could not connect: ' + (e as Error).message.slice(0, 80));
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      await res.body?.cancel();
      if (!loc) return fail('Redirect without a location', res.status);
      url = new URL(loc, url).toString();
      continue;
    }
    // Read at most 64 KB.
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0, truncated = false;
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_BYTES) { truncated = true; await reader.cancel(); break; }
        chunks.push(value);
      }
    }
    const buf = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let off = 0;
    for (const c of chunks) { buf.set(c, off); off += c.length; }
    const text = new TextDecoder().decode(buf);
    const out: FetchResult = { ok: res.ok && !truncated, status: res.status, ms: Date.now() - t0, text, truncated };
    if (truncated) out.error = 'The reply is bigger than 64 KB';
    else if (!res.ok) out.error = `${res.status} ${res.statusText || 'error'}`.trim();
    if (!truncated) { try { out.json = JSON.parse(text); } catch { /* not JSON */ } }
    if (out.ok && out.json === undefined) { out.ok = false; out.error = 'The reply is not JSON'; }
    return out;
  }
  return fail('Too many redirects');
}

/* ------------------------------------------------------------------ */
/* JSON paths and values                                               */
/* ------------------------------------------------------------------ */

/** "current.temp", "hourly.rain[0]", "items[-1].name", "features.length". */
export function getPath(obj: unknown, path: string): unknown {
  const parts = String(path ?? '').trim().replace(/\[(-?\d+)\]/g, '.$1').split('.').filter((p) => p !== '');
  let cur: unknown = obj;
  for (const p of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      if (p === 'length') { cur = cur.length; continue; }
      const i = Number(p);
      if (!Number.isInteger(i)) return undefined;
      cur = cur[i < 0 ? cur.length + i : i];
    } else if (typeof cur === 'object') {
      cur = (cur as Record<string, unknown>)[p];
    } else if (typeof cur === 'string' && p === 'length') {
      cur = cur.length;
    } else return undefined;
  }
  return cur;
}

/** A JSON value as datastream text; undefined = leave the datastream as it is. */
export function toValue(v: unknown, scale?: number): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'boolean') return v ? '1' : '0';
  const s = scale !== undefined && scale !== null && Number.isFinite(Number(scale)) && Number(scale) !== 0 && Number(scale) !== 1 ? Number(scale) : null;
  if (typeof v === 'number') return Number.isFinite(v) ? String(+((s ? v * s : v).toFixed(6))) : undefined;
  if (typeof v === 'string') {
    if (s && v.trim() !== '' && Number.isFinite(Number(v))) return String(+((Number(v) * s).toFixed(6)));
    return v.slice(0, 1024);
  }
  return JSON.stringify(v).slice(0, 1024);
}

/** Datastream values for a reply ({ V5: "31.2" }) and the paths that were missing. */
export function mapValues(json: unknown, rows: MapRow[] = []): { values: Record<string, string>; missing: string[] } {
  const values: Record<string, string> = {}, missing: string[] = [];
  for (const r of rows) {
    if (!Number.isInteger(r.v) || r.v < 0 || r.v > 255) continue;
    const val = toValue(getPath(json, r.path), r.scale);
    if (val === undefined) missing.push(r.path); else values['V' + r.v] = val;
  }
  return { values, missing };
}

/** "Your code is {{sms.otp}}" → "Your code is 482913". */
export function fill(template: string, data: unknown): string {
  return String(template ?? '').replace(/\{\{\s*([A-Za-z0-9_.[\]-]+)\s*\}\}/g, (_, p) => {
    const v = getPath(data, p);
    return v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  });
}

/** Phone numbers from other systems often come without "+": 639171234567 → +639171234567. Local 09… stays. */
export function phoneOf(raw: string): string {
  const s = String(raw ?? '').replace(/[\s()-]/g, '');
  if (/^\d{10,15}$/.test(s) && !s.startsWith('0')) return '+' + s;
  return s;
}
export const maskPhone = (p: string) => (p.length > 7 ? p.slice(0, 6) + '•••' + p.slice(-4) : '•••');

/** A short picture of a JSON reply for the app's tree view (keeps it small). */
export function preview(v: unknown, depth = 0): unknown {
  if (depth > 6) return '…';
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => preview(x, depth + 1)).concat(v.length > 20 ? [`… ${v.length - 20} more`] : []);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v).slice(0, 60)) out[k] = preview(x, depth + 1);
    return out;
  }
  return typeof v === 'string' && v.length > 200 ? v.slice(0, 200) + '…' : v;
}

/* ------------------------------------------------------------------ */
/* Standard Webhooks signatures (what Supabase Auth hooks send)       */
/* ------------------------------------------------------------------ */

const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));
function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
export function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function standardSignature(secret: string, id: string, ts: string, body: string) {
  const key = await crypto.subtle.importKey('raw', fromB64(secret.replace(/^v1,/, '').replace(/^whsec_/, '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${body}`)));
}

/** Checks webhook-id / webhook-timestamp / webhook-signature (5 minutes of clock difference allowed). */
export async function verifyStandard(secret: string, headers: Headers, body: string, now = Date.now()): Promise<string | null> {
  const id = headers.get('webhook-id'), ts = headers.get('webhook-timestamp'), sig = headers.get('webhook-signature');
  if (!id || !ts || !sig) return 'Missing webhook-id, webhook-timestamp or webhook-signature';
  if (!/^\d+$/.test(ts) || Math.abs(now / 1000 - Number(ts)) > 300) return 'Timestamp too old or in the future';
  let want: string;
  try { want = await standardSignature(secret, id, ts, body); } catch { return 'Bad secret'; }
  const ok = sig.split(' ').some((s) => { const [v, val] = s.split(','); return v === 'v1' && !!val && sameText(val, want); });
  return ok ? null : 'Bad signature';
}
