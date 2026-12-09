# JBards IoT — run the API on your own domain

`cloudflare-worker/` serves your Supabase project at `https://iot.example.com/api/**`.
The Supabase address and key stay inside the Worker as secrets, so neither the web
app nor the boards contain them.

```
ESP32 / browser ──▶ https://iot.example.com/api/rest/v1/...  ──Worker adds key──▶ https://<ref>.supabase.co/rest/v1/...
```

## Setup (free Cloudflare plan)

1. Add your domain to Cloudflare and switch its nameservers to Cloudflare
   (at your registrar). Make sure there is a DNS record for `iot` with the
   orange cloud (proxied) turned on, pointing at wherever the web app is hosted.
2. In `cloudflare-worker/wrangler.toml`, replace `iot.example.com` and `example.com`
   with your domain.
3. Deploy:
   ```powershell
   cd proxy/cloudflare-worker
   npx wrangler login
   npx wrangler secret put SUPABASE_URL     # https://<ref>.supabase.co
   npx wrangler secret put SUPABASE_KEY     # sb_publishable_...   (never the secret key)
   npx wrangler deploy
   ```
4. Check it: `https://iot.example.com/api/auth/v1/settings` should return JSON.

## Switch the app and the boards over

| Where | Set |
|---|---|
| `jbards-iot/src/app/core/config.ts` | `url: 'https://iot.example.com/api'`, `anonKey: 'proxy'` |
| `firmware/JBardsIoT/src/JBardsConfig.h` | `JB_SERVER_URL "https://iot.example.com/api"`, `JB_PUBLIC_KEY ""` |
| Supabase → Authentication → URL Configuration | add `https://iot.example.com` to the redirect URLs |

Then rebuild the web app, rebuild `JBardsIoT.zip`, and reflash boards. Boards still
running old firmware keep working, because the Supabase address keeps answering.

## What it does and doesn't do

- Replaces the placeholder key `proxy` (or a missing key) with the real one; a signed-in
  user's login token is passed through untouched.
- Only forwards `/rest/v1`, `/auth/v1`, `/realtime/v1` (WebSocket), `/functions/v1`,
  `/storage/v1`. Everything else returns 404.
- Rewrites redirects that point at Supabase back to your domain.
- It hides the address, it is not extra security: anyone can call your proxy exactly
  like they could call Supabase. Row Level Security, device tokens and App Keys are
  what protect the data. You can add Cloudflare rate-limiting rules on `/api/*`.
- Auth emails (sign-up confirm, password reset) still contain the Supabase address
  unless you edit the email templates in Supabase.
