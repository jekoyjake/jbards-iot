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
  | 'led' | 'chart' | 'terminal' | 'map' | 'color' | 'segmented' | 'label';

export interface Widget {
  id: string;
  type: WidgetType;
  title: string;
  pin?: number;          // bound datastream
  pins?: number[];       // multi-series charts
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
  | { type: 'webhook'; url: string };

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
];

export const HARDWARE = ['ESP32', 'ESP32-S2', 'ESP32-S3', 'ESP32-C3', 'ESP32-C5', 'ESP32-C6', 'ESP32-C61', 'ESP8266', 'Raspberry Pi Pico W', 'Raspberry Pi', 'Arduino UNO R4 WiFi', 'STM32 + ESP-AT', 'Other'];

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
