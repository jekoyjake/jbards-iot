# JBards IoT

A realtime IoT platform in the spirit of Blynk, built with **Angular 22** and **Supabase**, with a futuristic "Quantum HUD" UI.

| Folder | What it is |
|---|---|
| `jbards-iot/` | Angular 22 web console (zoneless, signals, strict TypeScript) |
| `supabase/migrations/0001_init.sql` | Database schema, Row Level Security, rule engine, device API |
| `supabase/functions/device-api/` | Edge Function with a simple GET API for devices |
| `firmware/JBardsIoT/` | Arduino library for ESP32 / ESP8266 + example sketch |
| `docs/JBards-IoT-Design.pdf` | 20-page design and system specification |
| `docs/design.html` | Source of the PDF (re-render it if you change the design) |

## 1. Run it (demo mode, no backend needed)

```powershell
cd jbards-iot
npm install
npm start
```

Open http://localhost:4200 and click **Enter the demo now**. Five simulated devices (greenhouse, energy meter, air-quality nodes) stream live data. Automations run in the browser using the same rules as the database engine.

## 2. Connect Supabase

1. Create a project at supabase.com.
2. In **SQL Editor**, run `supabase/migrations/0001_init.sql`.
3. Optional: in **Database → Extensions**, enable `pg_cron` (offline detection, schedules, retention) and `pg_net` (webhooks). Then uncomment the three `cron.schedule` lines at the bottom of the migration and run them.
4. In the app, open **Settings → Backend**, paste the Project URL and anon key, then click **Connect & reload**.
   You can also set them at build time in `jbards-iot/src/app/core/config.ts`.
5. Create an account on the sign-in page. If email confirmation is on, confirm it first.

### Optional: HTTP GET API for devices

```powershell
supabase functions deploy device-api --no-verify-jwt
```

```
GET /functions/v1/device-api/update?token=TOKEN&V0=24.6
GET /functions/v1/device-api/get?token=TOKEN&V3
GET /functions/v1/device-api/isHardwareConnected?token=TOKEN
```

## 3. Flash a device

1. Copy `firmware/JBardsIoT` into your Arduino `libraries` folder, and install **ArduinoJson** (v7) from the Library Manager.
2. In the web console, create a device and open **Connect hardware**. It generates a sketch with your URL, key and device token already filled in.
3. Or start from `examples/ESP32_Basic`.

## Core concepts

- **Template**: a product blueprint. It holds datastreams (virtual pins V0–V255) and a drag-and-drop web dashboard.
- **Device**: one physical board created from a template. It has its own auth token and live state.
- **Automation**: WHEN (sensor threshold, schedule or online/offline) → THEN (set a pin, notify, call a webhook). Runs inside Postgres.

## Build

```powershell
cd jbards-iot
npm run build
```

Output goes to `jbards-iot/dist/jbards-iot/browser`. It is a static site you can host on any CDN.
