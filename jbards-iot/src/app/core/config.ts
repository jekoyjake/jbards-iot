/**
 * Build-time server connection.
 * url      the JBards IoT API (the Cloudflare Worker proxy in /proxy)
 * anonKey  placeholder only: the proxy adds the real key on the server side
 * Leave both empty to start in Demo mode.
 */
export const PROXY_KEY = 'proxy';

export const SUPABASE_DEFAULTS = {
  url: 'https://iot.jbards-it.xyz/api',
  anonKey: PROXY_KEY,
};
