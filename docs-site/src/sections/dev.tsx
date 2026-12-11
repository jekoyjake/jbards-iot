import { Callout, Code, Steps, Tabs } from '../components/ui';
import type { Section } from './types';

const API = 'https://zugvkbauoxvyqzbecmlt.supabase.co/functions/v1/device-api';

export const dev: Section[] = [
  {
    id: 'architecture', group: 'Developers', title: 'How it\'s built', icon: '🏗️',
    keywords: 'architecture angular supabase postgres edge functions realtime flutter firebase',
    lead: 'Four parts, one database. Everything talks to Supabase.',
    body: (
      <>
        <div className="arch">
          <div><b>🌐 Web app</b><span>Angular 22 · signals · Firebase Hosting</span></div>
          <div><b>📱 Android</b><span>Flutter · supabase_flutter</span></div>
          <div className="core"><b>☁️ Supabase</b><span>Postgres + RLS · Realtime · Storage · Edge Functions</span></div>
          <div><b>🔌 Firmware</b><span>ESP32 universal (Arduino core 3) · UNO R4 light sketch</span></div>
          <div><b>🤖 AI</b><span>agent-chat (DeepSeek) · MCP server for any AI</span></div>
        </div>
        <table>
          <thead><tr><th>Folder</th><th>What's inside</th></tr></thead>
          <tbody>
            <tr><td><code>jbards-iot/</code></td><td>The web app (Angular). <code>core/backend</code> has a Supabase and a Demo backend behind one interface.</td></tr>
            <tr><td><code>jbards_mobile/</code></td><td>The Flutter Android app.</td></tr>
            <tr><td><code>supabase/migrations/</code></td><td>The database, step by step (0001 → 0012).</td></tr>
            <tr><td><code>supabase/functions/</code></td><td><code>device-api</code> (boards), <code>mcp</code> (AI tools), <code>agent-chat</code> (the in-app agent).</td></tr>
            <tr><td><code>firmware/</code></td><td>The JBardsIoT library, the universal ESP32 firmware and the UNO R4 sketch.</td></tr>
          </tbody>
        </table>
        <Callout tone="info" title="Security in one line">Every table has row-level security: you only ever see your own rows. Boards use a per-device token; projects use an App ID + App Key to register new boards.</Callout>
      </>
    ),
  },
  {
    id: 'device-api', group: 'Developers', title: 'Device HTTP API', icon: '🔗',
    keywords: 'http api rest token sync update get connect photo curl',
    lead: 'Not using our firmware? Any device that can make an HTTPS request can join.',
    body: (
      <>
        <Tabs tabs={[
          { label: 'Send a value', body: <Code lang="http">{`GET ${API}/update?token=DEVICE_TOKEN&V0=24.5&V1=61`}</Code> },
          { label: 'Read values', body: <Code lang="http">{`GET ${API}/get?token=DEVICE_TOKEN&V2\n→ { "V2": "1" }`}</Code> },
          { label: 'Sync (both ways)', body: <Code lang="json">{`POST ${API}/sync\n{ "token": "DEVICE_TOKEN", "values": { "V0": "24.5" }, "since": "2026-12-11T06:00:00Z" }\n→ { "pins": { "V2": "1" }, ... }   // changes from the app since "since"`}</Code> },
          { label: 'Register a board', body: <Code lang="http">{`GET ${API}/connect?app_id=JB-XXXX&app_key=jbk_...&hw=MAC_ADDRESS&name=Kitchen\n→ { "token": "...", "device_id": "...", "new": true }`}</Code> },
          { label: 'Upload a photo', body: <Code lang="http">{`POST ${API}/photo?kind=photo&why=app\nx-device-token: DEVICE_TOKEN\nContent-Type: image/jpeg\n\n<JPEG bytes, up to 600 KB>`}</Code> },
        ]} />
        <p>Also: <code>GET /isHardwareConnected?token=…</code> → <code>true</code> / <code>false</code>.</p>
        <Callout tone="warn">The device token is a password for that board. Keep it out of public code; rotate it from the device's Settings if it leaks.</Callout>
      </>
    ),
  },
  {
    id: 'mcp', group: 'Developers', title: 'MCP server: plug in any AI', icon: '🔌',
    keywords: 'mcp model context protocol claude chatgpt agent key tools',
    body: (
      <>
        <p>JBards IoT speaks the <b>Model Context Protocol</b>, so AI apps like Claude can manage your account with the same tools as the built-in agent.</p>
        <Steps>
          <li>Settings → <b>Agent keys</b> → create one (read-only if you prefer).</li>
          <li>Add the server to your AI app with the URL below and the key as a Bearer token.</li>
        </Steps>
        <Code lang="url">{'https://zugvkbauoxvyqzbecmlt.supabase.co/functions/v1/mcp'}</Code>
        <p><b>26 tools</b>, including <code>get_overview</code>, <code>create_project</code>, <code>set_datastream</code>, <code>set_widget</code>, <code>update_hardware</code> (picks free pins for you), <code>set_board_rule</code>, <code>write_value</code>, <code>get_history</code>, <code>save_automation</code>…</p>
      </>
    ),
  },
  {
    id: 'deploy', group: 'Developers', title: 'Run & deploy', icon: '🚀',
    keywords: 'deploy firebase supabase db push functions secrets build local dev',
    body: (
      <Tabs tabs={[
        {
          label: 'Web app', body: (
            <>
              <Code lang="powershell">{'cd jbards-iot\nnpm install\nnpx ng serve          # http://localhost:4200 (Demo mode works offline)\nnpx ng build\nfirebase deploy --only hosting --project jbards-iot'}</Code>
            </>
          ),
        },
        {
          label: 'Database & functions', body: (
            <>
              <Code lang="powershell">{'supabase db push\nsupabase functions deploy device-api --no-verify-jwt\nsupabase functions deploy mcp --no-verify-jwt\nsupabase functions deploy agent-chat\nsupabase secrets set DEEPSEEK_API_KEY=...   # type it yourself'}</Code>
              <Callout tone="warn">Never paste secret keys into chats, commits or screenshots.</Callout>
            </>
          ),
        },
        {
          label: 'Android', body: (
            <Code lang="powershell">{'cd jbards_mobile\n$env:JAVA_TOOL_OPTIONS = "-Djdk.net.unixdomain.tmpdir=C:\\flutter\\.jtmp"\nC:\\flutter\\bin\\flutter.bat build apk --release'}</Code>
          ),
        },
        {
          label: 'Firmware', body: (
            <>
              <p>Compile every ESP32 chip with arduino-cli, then package them for the web installer:</p>
              <Code lang="powershell">{'arduino-cli compile --fqbn esp32:esp32:esp32:PartitionScheme=min_spiffs,PSRAM=enabled \\\n  --output-dir firmware/universal/build/esp32 firmware/universal/JBardsUniversal\npython firmware/universal/package_firmware.py firmware/universal/build'}</Code>
            </>
          ),
        },
      ]} />
    ),
  },
  {
    id: 'database', group: 'Developers', title: 'Database at a glance', icon: '🗄️',
    keywords: 'tables migrations templates devices device_state telemetry events automations photos payments',
    body: (
      <>
        <table>
          <thead><tr><th>Table</th><th>Holds</th></tr></thead>
          <tbody>
            <tr><td><code>templates</code></td><td>Projects: datastreams, widgets, <code>io_config</code> (pins, modules, rules)</td></tr>
            <tr><td><code>devices</code></td><td>Boards: status, token, firmware, location, contacts</td></tr>
            <tr><td><code>device_state</code></td><td>The latest value of every pin (what dashboards show)</td></tr>
            <tr><td><code>telemetry</code></td><td>History for charts</td></tr>
            <tr><td><code>events</code> · <code>automations</code></td><td>Alerts and cloud rules</td></tr>
            <tr><td><code>jb_photos</code> · <code>jb_cam_live</code></td><td>Camera pictures and live frames</td></tr>
            <tr><td><code>jb_payments</code> · <code>jb_billing</code></td><td>Pro payments and prices</td></tr>
          </tbody>
        </table>
        <p>Migrations run in order: init → app keys → grants → hardware setup → server jobs → contacts → API tokens → MCP → plans → AI limits → billing → camera.</p>
      </>
    ),
  },
];
