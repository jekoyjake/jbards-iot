/* Domain model for JBards IoT.
 * Mirrors the Supabase schema in /supabase/migrations/0001_init.sql.
 * A Template defines datastreams (virtual pins) and a dashboard (widgets);
 * every Device is an instance of a Template with its own auth token and state. */

export type DataType = 'int' | 'double' | 'bool' | 'string' | 'color' | 'location';

export interface Datastream {
  pin: number;            // virtual pin, V0..V255
  name: string;
  dataType: DataType;
  min?: number;
  max?: number;
  unit?: string;
  decimals?: number;
  defaultValue?: string;
  color?: string;         // accent colour used by widgets bound to it
  writable?: boolean;     // can the app write to it (actuator) or device-only (sensor)
}

export type WidgetType =
  | 'switch' | 'button' | 'slider' | 'gauge' | 'value'
  | 'led' | 'chart' | 'terminal' | 'map' | 'color' | 'segmented' | 'label' | 'joystick' | 'camera';

export interface Widget {
  id: string;
  type: WidgetType;
  title: string;
  pin?: number;          // bound datastream
  pins?: number[];       // multi-series charts · joystick: [X, Y] · camera: [take photo, live view]
  x: number; y: number; w: number; h: number;   // 12-column grid units
  options?: Record<string, unknown>;
}

export interface Template {
  id: string;
  name: string;
  description?: string;
  hardware: string;      // ESP32, ESP8266, RPi Pico W, Arduino…
  connection: 'WiFi' | 'Ethernet' | 'Cellular' | 'LoRaWAN';
  icon: string;
  color: string;
  datastreams: Datastream[];
  widgets: Widget[];
  /** Public project id, flashed into every board of this project (e.g. JB-1A2B3C4D). */
  appId: string;
  /** Secret project key; with the App ID a board registers itself on first boot. */
  appKey: string;
  /** Pin setup for the JBards universal firmware (Hardware tab). Undefined until the server supports it. */
  io?: IoConfig;
  createdAt: string;
  /** Someone else's project, visible because one of its devices is shared with you (read-only, no keys). */
  shared?: boolean;
}

/** What a GPIO does on a board running the JBards universal firmware. */
export type IoMode = 'out' | 'in' | 'analog' | 'pwm' | 'servo' | 'dht11' | 'dht22' | 'ds18b20';

export interface IoPin {
  gpio: number;
  mode: IoMode;
  v: number;               // datastream (virtual pin)
  v2?: number;             // second datastream (DHT humidity)
  inv?: boolean;           // out: on = LOW · in: LOW reads as 1
  pull?: 'up' | 'down' | '';
  unit?: 'raw' | 'pct' | 'mv';
  every?: number;          // sensors: seconds between readings
  label?: string;
}

export interface IoConfig {
  pins?: IoPin[];
  led?: number;            // status LED GPIO
  button?: number;         // setup (BOOT) button GPIO
  /** Logic tab: rules the board runs itself (works offline). */
  rules?: BoardRule[];
  /** Project timezone, minutes east of UTC, for "at time" rules. */
  tz?: number;
  /** Contact names Logic sends SMS to ("Owner"); each device sets the real numbers. */
  contacts?: string[];
  /** Shared I2C bus: every I2C module uses these two pins, each at its own address. */
  i2c?: { sda: number; scl: number; khz?: number };
  /** Shared SPI bus: every SPI module uses these three pins, each with its own CS pin. */
  spi?: { sck: number; miso: number; mosi: number };
  /** Add-on modules (Hardware tab → Modules): displays, sensors, serial devices, radios, custom ones. */
  modules?: IoModule[];
}

/**
 * One add-on module. `type` is a catalog key (core/modules-catalog.ts) or custom_uart / custom_i2c / custom_spi.
 * I2C and SPI modules share the bus pins in IoConfig; `pins` holds the module's own pins (CS, RX/TX, TRIG…).
 */
export interface IoModule {
  id: string;                               // short, unique in the project: "m1"
  type: string;
  name?: string;
  pins?: Record<string, number>;            // role → GPIO
  addr?: number;                            // I2C address (0 = find it)
  baud?: number;                            // UART speed
  opt?: Record<string, string | number | boolean>;
  out?: Record<string, number>;             // reading → datastream it writes
  in?: Record<string, number>;              // input → datastream it follows
  every?: number;                           // seconds between readings
  con?: number;                             // console datastream (string): commands in, replies out
  /* custom modules */
  proto?: CustomProto;                      // UART: how the module talks
  frame?: string;                           // UART: data bits, parity, stop bits ("8N1")
  eol?: string;                             // UART text: line ending ("\r\n")
  de?: number;                              // UART: RS485 driver-enable GPIO
  mode?: number;                            // SPI mode 0–3
  khz?: number;                             // SPI clock
  init?: CustomStep[];                      // sent once at start
  polls?: CustomPoll[];                     // asked every N seconds, answer → datastream
  listens?: CustomListen[];                 // messages the module sends by itself
  /* radio links (ESP-NOW, LoRa, nRF24) */
  group?: string;                           // boards with the same group name talk to each other
  share?: number[];                         // datastreams sent to the group when they change
  recv?: { from: number; to: number }[];    // remote V`from` → local V`to`
  /* Internet modules (Web API, incoming webhook): JSON field → datastream */
  map?: { path: string; v: number; scale?: number }[];
  /** Web API "Custom URL": extra request headers ({{secret:NAME}} allowed). */
  headers?: { name: string; value: string }[];
  /* drive module: distance sensors for "Avoid obstacles" */
  sens?: { v: number; dir: 'f' | 'fl' | 'fr' | 'l' | 'r' | 'b' }[];
}
export type CustomProto = 'at' | 'line' | 'raw' | 'modbus';
/** A command: UART text ("AT+CSQ") or hex ("FF 01 86"), I2C register write, SPI bytes. `expect` = reply to wait for. */
export interface CustomStep { send: string; reg?: number; expect?: string; ms?: number; }
/** How to pull a number out of a reply. */
export interface CustomParse {
  find?: string;                            // text: "+CSQ: {n}," ({n} = the number); empty = first number
  at?: number;                              // binary: first byte
  type?: 'u8' | 's8' | 'u16' | 's16' | 'u32' | 's32' | 'f32';
  le?: boolean;                             // binary: little-endian (low byte first)
  shift?: number;                           // binary: shift right after reading
  mask?: number;                            // binary: keep these bits
  scale?: number;                           // value × scale + add
  add?: number;
  dec?: number;                             // decimals to report
}
export interface CustomPoll extends CustomStep, CustomParse {
  every: number;                            // seconds
  v: number;                                // datastream the number goes to
  len?: number;                             // I2C / SPI: bytes to read
  id?: number;                              // Modbus: device address
  fn?: 3 | 4;                               // Modbus: holding (3) or input (4) registers
}
/** "When the module says …": `match` may contain {n} to capture a number into `v`. */
export interface CustomListen { match: string; v?: number; }

/* ---------- On-board rules (Logic tab), run by the JBards firmware ---------- */
export type RuleTriggerType = 'on' | 'off' | 'change' | 'above' | 'below' | 'every' | 'time' | 'boot' | 'msg';
export interface RuleTrigger {
  type: RuleTriggerType;
  v?: number;              // datastream (on/off/change/above/below)
  x?: number;              // threshold (above/below)
  secs?: number;           // every
  at?: string;             // time, "HH:MM"
  days?: number[];         // time, 0 = Sunday
  m?: string;              // msg: module id
  text?: string;           // msg: the message contains this text ("" = any message)
}
export interface RuleCondition { v: number; op: CompareOp; x: number; }
export type RuleActionType = 'set' | 'toggle' | 'pulse' | 'wait' | 'cmd';
export interface RuleAction {
  type: RuleActionType;
  v?: number;              // target datastream (set, toggle, pulse)
  x?: number;              // value (set, pulse, cmd number)
  secs?: number;           // pulse length / wait time
  m?: string;              // cmd: module id
  cmd?: string;            // cmd: what to do ("show", "sms", "play"…), from the module's catalog entry
  to?: string;             // cmd sms / call: phone number, e.g. +639171234567
  text?: string;           // cmd text; {V2} is replaced by the current value of V2
  line?: number;           // cmd show: 1-based line
  reg?: number;            // cmd send (custom I2C / Modbus): register
}
export interface BoardRule {
  id: string;
  name: string;
  on: boolean;
  when: RuleTrigger | null;
  if?: RuleCondition[];
  do: RuleAction[];
}

export type DeviceStatus = 'online' | 'offline';

export interface Device {
  id: string;
  templateId: string;
  name: string;
  authToken: string;
  /** Board MAC / chip id when it registered itself with App ID + App Key. */
  hardwareId?: string | null;
  status: DeviceStatus;
  lastSeenAt?: string | null;
  firmwareVersion?: string | null;
  /** ESP32 chip the board reported, e.g. "ESP32-C3". */
  chip?: string | null;
  ip?: string | null;
  lat?: number | null;
  lng?: number | null;
  tags: string[];
  /** Phone numbers for the project's contact names: { Owner: "+639171234567" }. Sent to the board. */
  contacts?: Record<string, string>;
  createdAt: string;
  /** Set when someone else owns this device and shared it with you. */
  sharedRole?: ShareRole;
  /** Name of the person who shared it. */
  sharedBy?: string;
}

export type ShareRole = 'viewer' | 'editor';
/** A device shared with someone (by email). */
export interface DeviceShare {
  id: string;
  deviceId: string;
  email: string;
  role: ShareRole;
  createdAt: string;
}

/** Latest value per pin, keyed `${deviceId}` → `${pin}` */
export type PinValues = Record<string, string>;

export interface TelemetryPoint { t: number; v: number; }

export type EventLevel = 'info' | 'warning' | 'critical';
export interface DeviceEvent {
  id: string;
  deviceId?: string | null;
  level: EventLevel;
  code: string;
  message: string;
  createdAt: string;
  acknowledged: boolean;
}

export type CompareOp = '>' | '>=' | '<' | '<=' | '==' | '!=';

export type AutomationTrigger =
  | { type: 'datastream'; deviceId: string; pin: number; op: CompareOp; value: number }
  | { type: 'schedule'; time: string; days: number[]; tz?: string }   // "HH:MM", 0=Sun, IANA tz
  | { type: 'device_status'; deviceId: string; status: DeviceStatus };

export type AutomationAction =
  | { type: 'set_pin'; deviceId: string; pin: number; value: string }
  | { type: 'notify'; level: EventLevel; message: string }
  | { type: 'webhook'; url: string }
  /** Text through a board with a GSM module (Pro, firmware 1.7+). */
  | { type: 'sms'; deviceId: string; to: string; message: string };

export interface Automation {
  id: string;
  name: string;
  enabled: boolean;
  trigger: AutomationTrigger;
  actions: AutomationAction[];
  cooldownSec: number;
  lastTriggeredAt?: string | null;
  createdAt: string;
}

export interface UserProfile { id: string; email: string; displayName: string; }

/** A key that lets an AI agent (MCP) or a script act for the user. Only its hash is stored. */
export interface ApiToken {
  id: string;
  name: string;
  prefix: string;          // first characters, to recognise it
  readOnly: boolean;
  createdAt: string;
  lastUsedAt?: string | null;
}

/** New API token: "jbt_" + 64 hex characters, and its SHA-256 (what the server stores). */
export async function newApiToken(): Promise<{ token: string; hash: string; prefix: string }> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const token = 'jbt_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return { token, hash: Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join(''), prefix: token.slice(0, 12) };
}

export const WIDGET_CATALOG: { type: WidgetType; label: string; icon: string; w: number; h: number; desc: string }[] = [
  { type: 'switch', label: 'Switch', icon: 'power', w: 3, h: 2, desc: 'On/off control for a 0/1 datastream' },
  { type: 'button', label: 'Push button', icon: 'tap', w: 3, h: 2, desc: 'Momentary press sends 1, release sends 0' },
  { type: 'slider', label: 'Slider', icon: 'sliders', w: 6, h: 2, desc: 'Set a numeric value between min and max' },
  { type: 'gauge', label: 'Gauge', icon: 'gauge', w: 3, h: 3, desc: 'Radial gauge with colour thresholds' },
  { type: 'value', label: 'Value display', icon: 'hash', w: 3, h: 2, desc: 'Large live number with unit and sparkline' },
  { type: 'led', label: 'LED', icon: 'bulb', w: 2, h: 2, desc: 'Status light that glows when value > 0' },
  { type: 'chart', label: 'SuperChart', icon: 'chart', w: 6, h: 4, desc: 'Time-series history, multiple series' },
  { type: 'terminal', label: 'Terminal', icon: 'terminal', w: 6, h: 4, desc: 'Bi-directional text console' },
  { type: 'map', label: 'Map', icon: 'map', w: 6, h: 4, desc: 'Device location on a live map' },
  { type: 'color', label: 'Color picker', icon: 'palette', w: 3, h: 3, desc: 'Pick an RGB colour for LEDs' },
  { type: 'segmented', label: 'Segmented', icon: 'segments', w: 4, h: 2, desc: 'Choose one of several modes' },
  { type: 'label', label: 'Label', icon: 'text', w: 3, h: 2, desc: 'Show string values from the device' },
  { type: 'camera', label: 'Camera', icon: 'camera', w: 6, h: 6, desc: 'Photos and live view from a camera module (ESP32-CAM)' },
  { type: 'joystick', label: 'Joystick', icon: 'move', w: 4, h: 4, desc: 'Drive by hand: X and Y from −100 to 100, back to 0 when let go' },
];

export const HARDWARE = ['ESP32', 'ESP32-CAM', 'ESP32-S2', 'ESP32-S3', 'ESP32-C3', 'ESP32-C5', 'ESP32-C6', 'ESP32-C61', 'ESP8266', 'Raspberry Pi Pico W', 'Raspberry Pi', 'Arduino UNO R4 WiFi', 'STM32 + ESP-AT', 'Other'];

export function uid(prefix = ''): string {
  return prefix + crypto.randomUUID();
}

export function newAppId(): string {
  return 'JB-' + generateToken().slice(0, 8).toUpperCase();
}
export function newAppKey(): string {
  return 'jbk_' + generateToken();
}

export function generateToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/* ---------- AI agent chat (Pro) ---------- */

/** One message of the AI chat, in the shape the AI uses (kept in the browser). */
export interface AgentMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
  /** App-only extras: which tool answered, and whether it failed. */
  name?: string;
  isError?: boolean;
  error?: boolean;
  /** Tokens and cost of the reply that ended with this message. */
  usage?: { tokens: number; cost: number };
}

/** A tool call that waits for the user to press Confirm (anything that deletes). */
export interface AgentPending { id: string; name: string; title: string; arguments: Record<string, unknown>; }

export interface AgentRequest {
  messages: AgentMessage[];
  readOnly: boolean;
  approve?: { id: string };
  reject?: { id: string };
}
export interface AgentReply {
  messages: AgentMessage[];
  pending: AgentPending | null;
  usage: { tokens: number; cost: number; today: number; limit: number };
}

/* ---------- Paying for Pro (GCash / GoTyme with proof), admin ---------- */

/** A way to pay, set by admins: the account people send money to. */
export interface PayMethod {
  id: string;              // "gcash", "gotyme"
  name: string;            // "GCash"
  accountName: string;
  number: string;          // mobile or account number
  qrUrl: string | null;    // QR code picture
  note: string;            // extra instructions
  enabled: boolean;
}
export interface PriceOption { months: number; amount: number; }
export interface BillingSettings { currency: string; prices: PriceOption[]; methods: PayMethod[]; }

export type PaymentStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export interface Payment {
  id: string;
  ownerId: string;
  method: string;
  months: number;
  amount: number;
  currency: string;
  reference: string;
  proofPath: string;
  status: PaymentStatus;
  /** Why it was rejected (shown to the user). */
  note: string | null;
  createdAt: string;
  reviewedAt: string | null;
  /** Pro end date this payment gave. */
  proUntil: string | null;
  /** Admin lists only. */
  email?: string;
  displayName?: string | null;
}
export interface PaymentRequest { method: string; months: number; reference: string; proofPath: string; }

export interface AdminUser {
  id: string;
  email: string;
  displayName: string | null;
  plan: 'free' | 'pro';
  proUntil: string | null;
  isAdmin: boolean;
  suspended: boolean;
  createdAt: string;
  lastSignInAt: string | null;
  projects: number;
  devices: number;
  messages: number;
  paid: number;
}
export interface AdminStats {
  users: number; newUsers7d: number; pro: number; pending: number;
  revenueMonth: number; revenueTotal: number; devices: number; online: number;
}
export interface AdminLogEntry { id: number; action: string; targetId: string | null; detail: string; createdAt: string; }

/* ---------- Camera ---------- */
export interface Photo {
  id: string;
  deviceId: string | null;
  path: string;
  bytes: number;
  reason: string | null;                    // "app", "logic"…
  createdAt: string;
  expiresAt: string;
}

/* ---------- Internet modules ---------- */
/** One run of a Web API module (Test button). */
export interface NetTestResult {
  ok: boolean;
  status: string;
  ms: number;
  http: number | null;
  values: Record<string, string>;
  json: unknown;
  text: string | null;
}
export interface NetRun { moduleId: string; lastRunAt: string | null; nextRunAt: string | null; status: string; ms: number | null; fails: number }
export interface HookInfo { id: string; moduleId: string; url: string; lastAt: string | null; lastStatus: string | null }
export interface HookLogEntry { at: string; status: number; note: string }
export interface SecretInfo { name: string; updatedAt: string }
export interface SmsLogEntry { id: number; deviceId: string; phone: string; kind: string; status: string; error: string | null; createdAt: string; sentAt: string | null }
