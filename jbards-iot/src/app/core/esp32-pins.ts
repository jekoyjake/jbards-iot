import { DataType, IoMode } from './models';

/** GPIOs a user can wire things to, per ESP32 chip (flash/PSRAM pins left out). */
export interface ChipPins {
  gpios: number[];
  inputOnly: number[];
  boot: number;                       // BOOT button on dev boards
  notes: Record<number, string>;
}

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const strap = 'Boot pin: keep it free of pull-downs at power-up';

export const CHIP_PINS: Record<string, ChipPins> = {
  'ESP32': {
    gpios: [0, 2, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 34, 35, 36, 39],
    inputOnly: [34, 35, 36, 39], boot: 0,
    notes: { 0: 'BOOT button', 2: 'Built-in LED on many boards · boot pin', 5: strap, 12: 'Boot pin: must be LOW at power-up', 15: strap,
      16: 'Used by PSRAM on WROVER boards', 17: 'Used by PSRAM on WROVER boards', 34: 'Input only', 35: 'Input only', 36: 'Input only (VP)', 39: 'Input only (VN)' },
  },
  'ESP32-S2': {
    gpios: [...range(0, 18), 21, ...range(33, 46)], inputOnly: [46], boot: 0,
    notes: { 0: 'BOOT button', 45: strap, 46: 'Input only · boot pin' },
  },
  'ESP32-S3': {
    gpios: [...range(0, 18), 21, ...range(35, 42), 45, 46, 47, 48], inputOnly: [], boot: 0,
    notes: { 0: 'BOOT button', 3: strap, 45: strap, 46: strap, 35: 'Used by octal PSRAM (N8R8 / N16R8 boards)', 36: 'Used by octal PSRAM (N8R8 / N16R8 boards)',
      37: 'Used by octal PSRAM (N8R8 / N16R8 boards)', 38: 'RGB LED on DevKitC-1 v1.1', 48: 'RGB LED on DevKitC-1 v1.0' },
  },
  'ESP32-C3': {
    gpios: [...range(0, 10), 18, 19, 20, 21], inputOnly: [], boot: 9,
    notes: { 2: strap, 8: 'Built-in LED on many boards · boot pin', 9: 'BOOT button', 18: 'USB D- (lost when using USB)', 19: 'USB D+ (lost when using USB)',
      20: 'Serial RX', 21: 'Serial TX' },
  },
  'ESP32-C6': {
    gpios: range(0, 23), inputOnly: [], boot: 9,
    notes: { 4: strap, 5: strap, 8: 'RGB LED on DevKitC-1 · boot pin', 9: 'BOOT button', 12: 'USB D- (lost when using USB)', 13: 'USB D+ (lost when using USB)',
      15: strap, 16: 'Serial TX', 17: 'Serial RX' },
  },
};
const GENERIC: ChipPins = { gpios: range(0, 48), inputOnly: [], boot: 0, notes: {} };

export function chipPins(hardware: string | undefined): ChipPins {
  const p = CHIP_PINS[hardware ?? ''];
  if (p) return p;
  if (hardware === 'ESP32-C5') return { ...GENERIC, gpios: range(0, 28), boot: 28 };
  if (hardware === 'ESP32-C61') return { ...GENERIC, gpios: range(0, 29), boot: 9 };
  return GENERIC;
}

/** True when the chip list is a guess (no verified pin map yet). */
export const pinsVerified = (hardware: string | undefined) => !!CHIP_PINS[hardware ?? ''];

/** What each mode is called in the app, and the datastream it needs. */
export const IO_MODES: { mode: IoMode; label: string; hint: string; output: boolean; ds: { dataType: DataType; min: number; max: number; unit?: string; decimals?: number; writable: boolean } }[] = [
  { mode: 'out', label: 'Output (relay, LED)', hint: 'On/off from a switch or button', output: true, ds: { dataType: 'bool', min: 0, max: 1, writable: true } },
  { mode: 'in', label: 'Input (button, switch)', hint: 'Sends 1 or 0 when it changes', output: false, ds: { dataType: 'bool', min: 0, max: 1, writable: false } },
  { mode: 'analog', label: 'Analog input', hint: 'Potentiometer, light, soil…', output: false, ds: { dataType: 'double', min: 0, max: 4095, decimals: 0, writable: false } },
  { mode: 'pwm', label: 'Dimmer (PWM)', hint: 'Brightness or speed 0–255', output: true, ds: { dataType: 'int', min: 0, max: 255, writable: true } },
  { mode: 'servo', label: 'Servo motor', hint: 'Angle 0–180°', output: true, ds: { dataType: 'int', min: 0, max: 180, unit: '°', writable: true } },
  { mode: 'dht22', label: 'DHT22 temp + humidity', hint: 'Two datastreams: °C and %', output: false, ds: { dataType: 'double', min: -40, max: 80, unit: '°C', decimals: 1, writable: false } },
  { mode: 'dht11', label: 'DHT11 temp + humidity', hint: 'Two datastreams: °C and %', output: false, ds: { dataType: 'double', min: 0, max: 50, unit: '°C', decimals: 1, writable: false } },
  { mode: 'ds18b20', label: 'DS18B20 temperature', hint: 'Waterproof probe, °C', output: false, ds: { dataType: 'double', min: -55, max: 125, unit: '°C', decimals: 2, writable: false } },
];
export const ioMode = (m: IoMode) => IO_MODES.find((x) => x.mode === m)!;
export const isSensor = (m: IoMode) => m === 'analog' || m === 'dht11' || m === 'dht22' || m === 'ds18b20';
export const isDht = (m: IoMode) => m === 'dht11' || m === 'dht22';
