import { Callout, Card, Cards, Checklist, Faq, Kbd, Steps, Tabs, Tag } from '../components/ui';
import { FlowDiagram, ModuleExplorer, PinPlayground, PlanCompare, RuleBuilder, WidgetGallery } from '../components/interactive';
import type { Section } from './types';

const APP = 'https://jbards-iot.web.app';

export const guide: Section[] = [
  /* ------------------------------------------------------------------ */
  {
    id: 'welcome', group: 'Start here', title: 'Welcome to JBards IoT', icon: '👋',
    lead: 'Build smart devices by clicking, not coding. Wire a sensor, click its pin, and watch it live on your phone.',
    body: (
      <>
        <p>
          JBards IoT is a complete platform for ESP32 and Arduino projects: a <b>no-code firmware</b> for your board,
          a <b>cloud</b> that keeps everything in sync, and <b>dashboards</b> on the web and Android. Think of it as the
          remote control for everything you build.
        </p>
        <FlowDiagram />
        <Cards>
          <Card icon="🔌" title="No-code hardware" href="#hardware">Click a pin, pick what's wired to it. 40+ modules ready to go.</Card>
          <Card icon="🧠" title="On-board Logic" href="#logic">"When / if / do" rules that run on the board, even offline.</Card>
          <Card icon="📊" title="Live dashboards" href="#dashboards">14 widgets: switches, gauges, charts, joystick, camera…</Card>
          <Card icon="🤖" title="AI agent" href="#ai-agent">Describe your project in plain words. It builds it.</Card>
          <Card icon="⚡" title="Automations" href="#automations">Cloud rules across devices: alerts, webhooks, chains.</Card>
          <Card icon="📱" title="Android app" href="#mobile">Your dashboards in your pocket, fully native.</Card>
        </Cards>
        <Callout tone="tip" title="In a hurry?">Jump to <a href="#quick-start">Quick start</a>: you'll have a blinking, app-controlled LED in about 10 minutes.</Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'quick-start', group: 'Start here', title: 'Quick start: your first device in 10 minutes', icon: '⚡',
    keywords: 'install flash setup wifi qr begin first',
    lead: "Tick each step as you go. We'll remember your progress.",
    body: (
      <>
        <p><b>You need:</b> an ESP32 board, a USB cable, Chrome or Edge on a computer, and a phone on WiFi.</p>
        <Checklist id="quick-start" items={[
          <>Create a free account at <a href={APP} target="_blank" rel="noreferrer">jbards-iot.web.app</a>.</>,
          <>Go to <b>Devices → New project</b>. Name it, pick your board (e.g. <i>ESP32</i>).</>,
          <>Open the project's <b>Connect hardware</b> tab and click <b>Install JBards firmware</b>. Pick your board's USB port. Done in about a minute.</>,
          <>On your phone, join the board's WiFi <code>JBards-XXXX</code> and <b>scan the setup QR code</b> shown in the app. Enter your home WiFi.</>,
          <>The board restarts and shows up <b>online</b> under <b>Devices</b>. 🎉</>,
          <>In <b>Hardware</b>, click <b>GPIO 2</b> → <b>Output</b> (the built-in LED on most boards). Save.</>,
          <>In <b>Web dashboard</b>, add a <b>Switch</b> widget for that datastream. Flip it. The LED obeys!</>,
        ]} />
        <Callout tone="info">Using an <b>Arduino UNO R4 WiFi</b>? It uses a downloadable sketch instead of the web installer. See <a href="#firmware">Firmware</a>.</Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'concepts', group: 'Start here', title: 'The 4 big ideas', icon: '🧩',
    keywords: 'project datastream device widget virtual pin V0 template',
    lead: 'Everything in JBards IoT is built from four simple pieces. Learn these and the rest clicks into place.',
    body: (
      <>
        <div className="concepts">
          <div><span>📁</span><b>Project</b><p>The blueprint: what the board is, what's wired, its dashboard and rules. One project, many identical devices.</p></div>
          <div><span>🔢</span><b>Datastream</b><p>A named value with a number, like <code>V0 · Temperature</code>. Sensors write to it; switches and sliders write it from the app.</p></div>
          <div><span>🔌</span><b>Device</b><p>One real board. It belongs to a project and has its own live values, status and token.</p></div>
          <div><span>🎛️</span><b>Widget</b><p>A tile on the dashboard (gauge, switch, chart…) that shows or sets a datastream.</p></div>
        </div>
        <Callout tone="tip" title="Example">
          A <i>Greenhouse</i> project has <code>V0 Temperature</code>, <code>V1 Humidity</code> and <code>V2 Pump</code>.
          You build 3 greenhouse boards: that's 3 devices sharing one project. Change the dashboard once, and all 3 update.
        </Callout>
        <Callout tone="warn">Because devices share their project's setup, <b>every device in a project has the same pins and rules</b>. Boards doing different jobs belong in different projects.</Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'hardware', group: 'Build', title: 'Hardware: click a pin, pick a part', icon: '🔌',
    keywords: 'gpio pin output input analog pwm servo dht ds18b20 relay board chip',
    lead: "No code, no re-flashing. Tell the app what's wired where, and the board configures itself within seconds.",
    body: (
      <>
        <p>Open a project → <b>Hardware</b>. You'll see a drawing of your board. Try it right here 👇 (click a pin, then a part):</p>
        <PinPlayground />
        <h3>Pin types</h3>
        <table>
          <thead><tr><th>Type</th><th>Use it for</th><th>Value</th></tr></thead>
          <tbody>
            <tr><td>Output</td><td>Relay, LED, pump, lock</td><td>0 / 1</td></tr>
            <tr><td>Input</td><td>Button, reed switch, PIR (pull-up/down, invert)</td><td>0 / 1</td></tr>
            <tr><td>Analog</td><td>Soil moisture, LDR, potentiometer</td><td>raw, % or mV</td></tr>
            <tr><td>Dimmer (PWM)</td><td>LED brightness, fan speed</td><td>0–255</td></tr>
            <tr><td>Servo</td><td>SG90, MG996R</td><td>0–180°</td></tr>
            <tr><td>DHT11 / DHT22, DS18B20</td><td>Temperature (and humidity)</td><td>°C, %</td></tr>
          </tbody>
        </table>
        <h3>Supported boards</h3>
        <Tabs tabs={[
          { label: 'ESP32 family', body: <p>ESP32, ESP32-S2, S3, C3, C5, C6: full firmware with every module, installed from the browser. The board drawing shows each pin's powers (ADC, touch, boot pins ⚠️).</p> },
          { label: 'ESP32-CAM', body: <p>Pick <b>ESP32-CAM</b> as the board and the camera comes built in: photos, live view and a "Take photo" Logic block. See <a href="#camera">Camera</a>.</p> },
          { label: 'Arduino UNO R4 WiFi', body: <p>A light firmware: pins D2–D13 / A0–A5, up to 16 Logic rules, LCD, OLED, HC-SR04 and buzzer. Download the sketch from <b>Connect hardware</b>.</p> },
        ]} />
        <Callout tone="tip">The app warns you about risky pins: boot pins, input-only pins, USB serial pins and pins used twice. Look for the yellow <b>!</b></Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'modules', group: 'Build', title: 'Modules: 40+ parts, ready to use', icon: '🧱',
    keywords: 'lcd oled sensor bme280 gps rfid relay motor gsm sms lora espnow camera custom uart i2c spi',
    lead: 'Displays, sensors, motors, radios… Add a module, the app picks free pins and creates its datastreams.',
    body: (
      <>
        <ModuleExplorer />
        <h3>Adding one</h3>
        <Steps>
          <li>In <b>Hardware → Modules</b>, click <b>Add module</b> (or click a pin first to put it there).</li>
          <li>The app picks free, safe pins, sets up I2C/SPI buses and creates datastreams for its readings.</li>
          <li>Check the <b>How to wire it</b> card: it lists every wire, from your actual pin choices.</li>
          <li>Save. The board downloads the new setup and restarts once to apply it.</li>
        </Steps>
        <Callout tone="pro">Motors, GSM, ESP-NOW, LoRa, nRF24 and Custom modules are Pro. Anything not in the list? Use <b>Custom UART / I2C / SPI</b> to talk to it byte by byte.</Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'logic', group: 'Build', title: 'Logic: rules that live on the board', icon: '🧠',
    keywords: 'rule when if do offline automation board timer schedule',
    lead: 'Logic rules run on the board itself, about 20 times a second, and keep working when the internet is down.',
    body: (
      <>
        <p>Build a rule here to see how it reads. In the app it's the same idea, in the <b>Logic</b> tab:</p>
        <RuleBuilder />
        <h3>Blocks</h3>
        <div className="two">
          <div><b>When…</b><p>Turns ON · Turns OFF · Changes · Goes above · Drops below · Every… · At a time · Board starts · A module says…</p></div>
          <div><b>Do…</b><p>Turn ON / OFF · Toggle · ON for a while · Set a value · Wait · Take photo · Send (ESP-NOW / LoRa / SMS) · Show on a display</p></div>
        </div>
        <Callout tone="info" title="Logic or Automations?">
          <b>Logic</b> = on one board, instant, works offline. <b>Automations</b> = in the cloud, can connect different devices, send alerts and webhooks.
        </Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'dashboards', group: 'Use', title: 'Dashboards & widgets', icon: '📊',
    keywords: 'widget switch gauge slider chart terminal map color segmented label led joystick camera button',
    lead: 'Play with these. They work just like the real ones (minus the hardware).',
    body: (
      <>
        <WidgetGallery />
        <h3>All 14 widgets</h3>
        <table>
          <tbody>
            <tr><td>🔘 Switch</td><td>On/off for a 0/1 datastream</td><td>👆 Push button</td><td>1 while pressed, 0 on release</td></tr>
            <tr><td>🎚️ Slider</td><td>Any number between min and max</td><td>⏱️ Gauge</td><td>Radial, with warning colours</td></tr>
            <tr><td>#️⃣ Value</td><td>Big live number + unit</td><td>💡 LED</td><td>Glows when the value is above 0</td></tr>
            <tr><td>📈 Chart</td><td>History, many series, 1h → 1w</td><td>⌨️ Terminal</td><td>Send and receive text</td></tr>
            <tr><td>🗺️ Map</td><td>Where the device is</td><td>🎨 Color</td><td>RGB for LED strips</td></tr>
            <tr><td>🔀 Segmented</td><td>Pick a mode: Off / Auto / On</td><td>🔤 Label</td><td>Show text from the device</td></tr>
            <tr><td>🕹️ Joystick</td><td>Drive robots: X and Y, −100…100</td><td>📷 Camera</td><td>Photos and live view</td></tr>
          </tbody>
        </table>
        <Callout tone="tip" title="Wall tablet mode">
          Open <code>/device/dashboard</code> (or press <b>Widgets only</b> on a device) for a full-screen dashboard with no menus. Perfect for a tablet on the wall.
        </Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'automations', group: 'Use', title: 'Automations: the cloud brain', icon: '⚙️',
    keywords: 'trigger action webhook notify alert schedule cooldown cross device sms text',
    lead: 'If something happens on one device, do something anywhere: another device, an alert, a webhook.',
    body: (
      <>
        <div className="recipe">
          <div><span className="pill when">Trigger</span>Garden board: soil moisture drops below 30%</div>
          <div><span className="pill do">Action</span>Pump board: set V2 = 1</div>
          <div><span className="pill do">Action</span>Notify me: "Watering the garden 🌱"</div>
        </div>
        <p><b>Triggers:</b> a datastream crosses a value, a schedule, a device goes online/offline.<br />
          <b>Actions:</b> set a pin on any of your devices, send an alert (with a warning level), call a webhook,
          or <b>send an SMS</b> through one of your boards with a GSM module (Pro).</p>
        <Callout tone="tip">Use a <b>cooldown</b> so a noisy sensor doesn't fire the same automation 50 times a minute.</Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'internet', group: 'Use', title: 'Internet modules: weather, APIs, webhooks, SMS', icon: '🌐',
    keywords: 'web api fetch url json weather rain forecast exchange rate earthquake prayer webhook sms otp secret key',
    lead: 'Modules that live on the internet instead of a pin: bring outside data in, let other apps talk to your devices.',
    body: (
      <>
        <Cards>
          <Card icon="🌦️" title="Web API">Fetch weather, rain forecast, sunrise, exchange rates, earthquakes, prayer times, or any JSON API.</Card>
          <Card icon="🪝" title="Incoming webhook">A private link other apps call to set datastreams, or to send a text through your board.</Card>
          <Card icon="✉️" title="SMS through your board">Texts from webhooks and Automations go out through your own SIM (GSM module).</Card>
        </Cards>
        <h3>Web API: outside data on your dashboard</h3>
        <Steps>
          <li>Devices → your project's <b>Project setup</b> → <b>Hardware</b> → <b>Add module</b> → <b>Internet</b> → <b>Web API</b>.</li>
          <li>Pick a source (for example <i>Weather now</i>), then <b>Use my location</b>.</li>
          <li>Press <b>Test</b>. The reply opens as a tree: <b>click any value</b> to send it to a datastream.</li>
          <li>Choose how often to fetch and <b>Save</b>. Every device of the project gets the values.</li>
        </Steps>
        <div className="recipe">
          <div><span className="pill when">Web API</span>Rain chance tomorrow → V8</div>
          <div><span className="pill if">Logic</span>If V8 is above 70</div>
          <div><span className="pill do">Do</span>Skip tonight's watering</div>
        </div>
        <Callout tone="tip" title="API keys">Some APIs need a key. Save it in <b>Settings → Secrets</b>, then write <code>{'{{secret:MY_KEY}}'}</code> in the URL or a header. Nobody, you included, can read a secret back.</Callout>
        <h3>Incoming webhook</h3>
        <p>Add an <b>Incoming webhook</b> module, press <b>Make URL and secret</b>, and give both to the other service.
          Choose what a call does: <b>set datastreams</b> from the JSON it sends, or <b>send an SMS</b> through a board of the project.
          Every call is checked with the secret, so strangers can't use your link.</p>
        <h3>Phone login codes through your own SIM</h3>
        <p>Running your own app on Supabase? Its phone sign-in can send login codes through your board:</p>
        <Steps>
          <li>Add a <b>GSM module</b> to the project and keep a device online (firmware 1.7 or newer).</li>
          <li>Add an <b>Incoming webhook</b> → <i>Send an SMS through a board</i> → <b>Fill for: Supabase Auth</b>.</li>
          <li>Make the URL and secret, then paste both in Supabase → Authentication → Hooks → <b>Send SMS</b>.</li>
        </Steps>
        <Callout tone="info">Texts wait in a short queue and your board sends them on its next sync, usually within seconds. Limits keep your load safe: 5 texts an hour to the same number, and 10 an hour per board.</Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'sharing', group: 'Use', title: 'Sharing a device', icon: '🤝',
    keywords: 'share viewer editor family invite email access',
    lead: 'Let family, a client or a co-worker see your device, or control it too.',
    body: (
      <>
        <Steps>
          <li>Open the device → <b>Share</b>.</li>
          <li>Type their email and pick a role.</li>
          <li>They sign in (or sign up) with that email and the device shows up in their list.</li>
        </Steps>
        <Tabs tabs={[
          { label: 'Viewer', body: <p>Sees the dashboard, values, history and events. Can't change anything.</p> },
          { label: 'Editor', body: <p>Everything a viewer can, plus switches, sliders and other controls.</p> },
        ]} />
        <Callout tone="tip">They never see your board token, App Key or project setup, and they can't edit your dashboard. Remove someone any time from the same Share window; they can also leave on their own.</Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'camera', group: 'Use', title: 'Camera (ESP32-CAM)', icon: '📷',
    keywords: 'photo live view esp32-cam picture snapshot',
    body: (
      <>
        <Steps>
          <li>Make a project with the board set to <b>ESP32-CAM</b>: the camera, its widget and datastreams appear by themselves.</li>
          <li>Install the firmware (use a USB-serial adapter or an ESP32-CAM-MB board).</li>
          <li>Press <b>Take photo</b> or <b>Live view</b> on the camera widget.</li>
        </Steps>
        <p><b>Photo from another board?</b> Make an Automation: <i>when motion on board A → set "Take photo" on the ESP32-CAM to 1</i>.</p>
        <Callout tone="info">Free keeps photos for 1 day (100 a day), Pro for 30 days (2,000 a day). Live view sends about 1–2 pictures a second while the widget is open.</Callout>
        <Callout tone="tip" title="Camera on another board's dashboard">Have a sensor ESP32 and an ESP32-CAM? Open the project setup, click the <b>Camera</b> widget and set <b>Camera board</b> to your ESP32-CAM. The sensor board's dashboard then shows the camera's photos and live view.</Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'board-to-board', group: 'Use', title: 'Board to board (ESP-NOW, LoRa)', icon: '📡',
    keywords: 'espnow lora nrf24 radio mesh group send receive offline',
    lead: 'Boards talk directly by radio: no router, no internet.',
    body: (
      <>
        <Steps>
          <li>Add <b>ESP-NOW</b> (≈100 m) or <b>LoRa</b> (1–10 km) to each board, with the <b>same group name</b>.</li>
          <li>On the sender: tick the datastreams to <b>send</b> when they change.</li>
          <li>On the receiver: add a row <code>their V0 → my V3</code>. Their value lands in your V3.</li>
        </Steps>
        <Callout tone="warn" title="Common mistake">Don't receive into the same datastream you send (V0 → V0). Keep "mine" and "theirs" separate: send V0, receive into V1.</Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'ai-agent', group: 'Use', title: 'AI agent', icon: '🤖',
    keywords: 'ai chat gpt build automatically mcp claude',
    lead: 'Say what you want. The agent creates projects, wiring, Logic, dashboards and automations, step by step, in front of you.',
    body: (
      <>
        <div className="chat-demo">
          <div className="me">Make an ESP32 project with a DHT22 on GPIO 4 and a 16×2 LCD showing the temperature, plus gauges.</div>
          <div className="steps-row"><span>✓ Created the project</span><span>✓ Set a datastream</span><span>✓ Changed the hardware setup</span><span>✓ Set a board rule</span><span>✓ Set a dashboard widget</span></div>
          <div className="bot">Done! <b>DHT22</b> on GPIO 4, the LCD on I2C (SDA 21, SCL 22), a rule that shows the temperature every 2 s, and two gauges. Flash your board and you're live. 🌡️</div>
        </div>
        <ul>
          <li>It <b>asks before deleting</b> anything or switching outputs that move real things.</li>
          <li>Tick <b>Read only</b> to let it look but not touch.</li>
          <li>It picks safe free pins and tells you exactly what to wire.</li>
        </ul>
        <Callout tone="pro">The AI agent is part of Pro: 10 million tokens a day, shown live in the chat.</Callout>
        <Callout tone="tip" title="Use your own AI">Create an <b>agent key</b> in Settings to connect Claude, ChatGPT or any MCP client to your account.</Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'mobile', group: 'Use', title: 'Android app', icon: '📱',
    keywords: 'android apk flutter phone mobile app install',
    body: (
      <>
        <p>A fully native Flutter app: sign in with the same account and you get your <b>devices</b>, <b>live dashboards</b> with all 14 widgets, a <b>dashboard editor</b> and the <b>AI agent</b>.</p>
        <Steps>
          <li>Get <code>JBards-IoT.apk</code> and copy it to your phone.</li>
          <li>Tap it, allow <i>Install unknown apps</i> once, then <b>Install</b>.</li>
          <li>Sign in. Pull down on any list to refresh.</li>
        </Steps>
        <Callout tone="info">Edits you make in the app (✏️ on a dashboard) show up on the website instantly, and the other way round.</Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'firmware', group: 'Devices', title: 'Firmware & connecting boards', icon: '💾',
    keywords: 'install flash web serial hotspot wifi reset setup button uno sketch arduino ide',
    body: (
      <>
        <Tabs tabs={[
          {
            label: 'ESP32 (web installer)', body: (
              <Steps>
                <li>Devices → your project's <b>Project setup</b> → <b>Connect hardware</b> → <b>Install JBards firmware</b> (Chrome / Edge + USB).</li>
                <li>Join the <code>JBards-XXXX</code> WiFi on your phone, scan the setup QR, enter your WiFi.</li>
                <li>New WiFi later? Hold the <b>setup button</b> (BOOT) for 5 s to open the hotspot again.</li>
              </Steps>
            ),
          },
          {
            label: 'Arduino UNO R4 WiFi', body: (
              <Steps>
                <li>Connect hardware → <b>UNO R4 WiFi</b>. Type your WiFi name and password.</li>
                <li><b>Download sketch</b>: your keys and WiFi are already filled in.</li>
                <li>Open it in the Arduino IDE and upload once. Pins and rules update over the air after that.</li>
                <li>Serial monitor commands: <Kbd>wifi NAME PASS</Kbd> <Kbd>info</Kbd> <Kbd>reset</Kbd></li>
              </Steps>
            ),
          },
        ]} />
        <Callout tone="tip">The status LED blinks while connecting. Setup changes from the app arrive within seconds; the board restarts once to apply them.</Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'simulator', group: 'Devices', title: 'Virtual device: try it without hardware', icon: '🧪',
    keywords: 'simulator virtual fake test without board demo',
    lead: 'Your browser plays the board, so you can build dashboards, rules and automations before the parts arrive.',
    body: (
      <>
        <Steps>
          <li>Add a device to your project (Devices → <b>New device</b>).</li>
          <li>Open it → <b>Simulator</b> → <b>Start</b>.</li>
          <li>Move the sliders, or let a value drift, wave or ramp by itself.</li>
          <li>Flip a switch on the dashboard and watch the simulator's outputs follow.</li>
        </Steps>
        <Callout tone="info">The virtual device counts as the real one: history, automations and messages work the same. Keep the tab open; when you stop it, the device goes offline after a minute.</Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'connect-apps', group: 'Devices', title: 'Connect your own apps and boards', icon: '🔗',
    keywords: 'api rest mqtt developer integration node-red home assistant tasmota http',
    body: (
      <>
        <p>Besides the JBards firmware, you can connect other boards and your own software:</p>
        <Cards>
          <Card icon="🧰" title="Developer API">Read values, switch outputs and manage automations from your own app or script.</Card>
          <Card icon="📨" title="MQTT">For Tasmota, Node-RED, Home Assistant and any MQTT board.</Card>
          <Card icon="🌍" title="Simple HTTP">For Arduino with a WiFi or GSM shield, Raspberry Pi and PLCs.</Card>
        </Cards>
        <Callout tone="tip">Sign in and open <b>Developer</b> in the app's menu for the details and your keys.</Callout>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'plans', group: 'Account', title: 'Plans & paying for Pro', icon: '👑',
    keywords: 'free pro price gcash gotyme payment upgrade limit billing',
    body: (
      <>
        <PlanCompare />
        <h3>Upgrading</h3>
        <Steps>
          <li>Go to <b>Plan & billing</b> → pick a period.</li>
          <li>Pay with <b>GCash</b> or <b>GoTyme</b> using the QR / account shown.</li>
          <li>Upload a screenshot of your receipt. Status: <Tag>Payment pending</Tag></li>
          <li>An admin checks it and turns on Pro, usually the same day. You'll see it live.</li>
        </Steps>
      </>
    ),
  },

  /* ------------------------------------------------------------------ */
  {
    id: 'faq', group: 'Help', title: 'Troubleshooting & FAQ', icon: '🛟',
    keywords: 'offline not working help problem error wifi',
    body: (
      <Faq items={[
        { q: 'My device shows offline', a: <>Check its power and WiFi. If you changed routers, hold the setup button 5 s and join <code>JBards-XXXX</code> again. Devices go offline after about a minute without contact.</> },
        { q: 'I flipped a switch but nothing happened', a: <>Is the pin set to <b>Output</b> in Hardware, and is the widget on the same datastream (same V number)? Offline devices get the change when they reconnect.</> },
        { q: 'The installer can\'t find my board', a: <>Use Chrome or Edge, a <b>data</b> USB cable (not charge-only), and install the CP210x / CH340 driver if Windows shows no COM port. Some boards need BOOT held while connecting.</> },
        { q: 'A pin shows a yellow "!"', a: <>That's a boot pin (GPIO 0, 2, 5, 12, 15). It works, but avoid pull-ups/downs or loads that could stop the board from starting.</> },
        { q: '"Limit reached"', a: <>Free has 10 datastreams per project and 30,000 messages a month. Send values less often, or upgrade to Pro.</> },
        { q: 'Can I use it without internet?', a: <>Yes for <b>Logic</b> rules and <b>ESP-NOW / LoRa</b> between boards. Dashboards and Automations need the cloud.</> },
      ]} />
    ),
  },
];
