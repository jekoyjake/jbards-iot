import { DataType, IoMode } from './models';

/** What one GPIO can do besides plain digital in/out (from the board's pinout). */
export interface PinCaps {
  adc?: string;                       // "ADC1_4"
  touch?: string;                     // "Touch 9"
  dac?: string;                       // "DAC1"
  bus?: string;                       // "I2C SDA", "MOSI", "TX2"…
}

/** GPIOs a user can wire things to, per ESP32 chip (flash/PSRAM pins left out). */
export interface ChipPins {
  gpios: number[];
  inputOnly: number[];
  boot: number;                       // BOOT button on dev boards
  notes: Record<number, string>;
  /** Analog pins that keep working with WiFi on (ADC1). ADC2 pins read 0 while WiFi is active. */
  adc1?: number[];
  adc1Label?: string;
  /** Suggested pins for an I2C bus (LCD…) and a serial port (GSM…). Any free GPIO works; these are the usual ones. */
  i2c?: { sda: number; scl: number };
  uart?: { rx: number; tx: number };
  spi?: { sck: number; miso: number; mosi: number; cs: number };
  /** Serial ports free for modules (UART0 is the USB / Serial Monitor port). */
  uarts?: number;
  caps?: Record<number, PinCaps>;
}

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const strap = 'Boot pin: keep it free of pull-downs at power-up';

export const CHIP_PINS: Record<string, ChipPins> = {
  'ESP32': {
    gpios: [0, 2, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 34, 35, 36, 39],
    inputOnly: [34, 35, 36, 39], boot: 0, i2c: { sda: 21, scl: 22 }, uart: { rx: 16, tx: 17 }, spi: { sck: 18, miso: 19, mosi: 23, cs: 5 }, uarts: 2,
    adc1: [32, 33, 34, 35, 36, 37, 38, 39], adc1Label: 'GPIO 32–39',
    notes: { 0: 'BOOT button', 2: 'Built-in LED on many boards · boot pin', 5: strap, 12: 'Boot pin: must be LOW at power-up, or the board won\'t start', 15: strap,
      16: 'Used by PSRAM on WROVER boards', 17: 'Used by PSRAM on WROVER boards', 34: 'Input only', 35: 'Input only', 36: 'Input only (VP)', 39: 'Input only (VN)' },
    // ESP32 DevKit V1 pinout
    caps: {
      36: { adc: 'ADC1_0' }, 39: { adc: 'ADC1_3' }, 34: { adc: 'ADC1_6' }, 35: { adc: 'ADC1_7' },
      32: { adc: 'ADC1_4', touch: 'Touch 9' }, 33: { adc: 'ADC1_5', touch: 'Touch 8' },
      25: { adc: 'ADC2_8', dac: 'DAC1' }, 26: { adc: 'ADC2_9', dac: 'DAC2' }, 27: { adc: 'ADC2_7', touch: 'Touch 7' },
      14: { adc: 'ADC2_6', touch: 'Touch 6' }, 12: { adc: 'ADC2_5', touch: 'Touch 5' }, 13: { adc: 'ADC2_4', touch: 'Touch 4' },
      23: { bus: 'MOSI' }, 22: { bus: 'I2C SCL' }, 21: { bus: 'I2C SDA' }, 19: { bus: 'MISO' }, 18: { bus: 'SCK' }, 5: { bus: 'CS' },
      1: { bus: 'TX0' }, 3: { bus: 'RX0' }, 17: { bus: 'TX2' }, 16: { bus: 'RX2' },
      4: { adc: 'ADC2_0', touch: 'Touch 0' }, 2: { adc: 'ADC2_2', touch: 'Touch 2' }, 15: { adc: 'ADC2_3', touch: 'Touch 3' }, 0: { adc: 'ADC2_1', touch: 'Touch 1' },
    },
  },
  'ESP32-S2': {
    gpios: [...range(0, 18), 21, ...range(33, 46)], inputOnly: [46], boot: 0, i2c: { sda: 8, scl: 9 }, uart: { rx: 18, tx: 17 }, spi: { sck: 36, miso: 37, mosi: 35, cs: 34 }, uarts: 1,
    adc1: range(1, 10), adc1Label: 'GPIO 1–10',
    notes: { 0: 'BOOT button', 45: strap, 46: 'Input only · boot pin' },
  },
  'ESP32-S3': {
    gpios: [...range(0, 18), 21, ...range(35, 42), 45, 46, 47, 48], inputOnly: [], boot: 0, i2c: { sda: 8, scl: 9 }, uart: { rx: 18, tx: 17 }, spi: { sck: 12, miso: 13, mosi: 11, cs: 10 }, uarts: 2,
    adc1: range(1, 10), adc1Label: 'GPIO 1–10',
    notes: { 0: 'BOOT button', 3: strap, 45: strap, 46: strap, 35: 'Used by octal PSRAM (N8R8 / N16R8 boards)', 36: 'Used by octal PSRAM (N8R8 / N16R8 boards)',
      37: 'Used by octal PSRAM (N8R8 / N16R8 boards)', 38: 'RGB LED on DevKitC-1 v1.1', 48: 'RGB LED on DevKitC-1 v1.0' },
  },
  'ESP32-C3': {
    gpios: [...range(0, 10), 18, 19, 20, 21], inputOnly: [], boot: 9, i2c: { sda: 6, scl: 7 }, uart: { rx: 20, tx: 21 }, spi: { sck: 4, miso: 5, mosi: 10, cs: 3 }, uarts: 1,
    adc1: range(0, 4), adc1Label: 'GPIO 0–4',
    notes: { 2: strap, 8: 'Built-in LED on many boards · boot pin', 9: 'BOOT button', 18: 'USB D- (lost when using USB)', 19: 'USB D+ (lost when using USB)',
      20: 'Serial RX', 21: 'Serial TX' },
  },
  'ESP32-C6': {
    gpios: range(0, 23), inputOnly: [], boot: 9, i2c: { sda: 23, scl: 22 }, uart: { rx: 17, tx: 16 }, spi: { sck: 21, miso: 20, mosi: 19, cs: 18 }, uarts: 1,
    adc1: range(0, 6), adc1Label: 'GPIO 0–6',
    notes: { 4: strap, 5: strap, 8: 'RGB LED on DevKitC-1 · boot pin', 9: 'BOOT button', 12: 'USB D- (lost when using USB)', 13: 'USB D+ (lost when using USB)',
      15: strap, 16: 'Serial TX', 17: 'Serial RX' },
  },
};
const GENERIC: ChipPins = { gpios: range(0, 48), inputOnly: [], boot: 0, notes: {}, uarts: 1 };

export function chipPins(hardware: string | undefined): ChipPins {
  const p = CHIP_PINS[hardware ?? ''];
  if (p) return p;
  if (hardware === 'ESP32-C5') return { ...GENERIC, gpios: range(0, 28), boot: 28 };
  if (hardware === 'ESP32-C61') return { ...GENERIC, gpios: range(0, 29), boot: 9 };
  return GENERIC;
}

/** What a GPIO can do, as short tags: "I2C SDA", "ADC1_4", "Touch 9"… */
export function pinCaps(chip: ChipPins, g: number): string[] {
  const c = chip.caps?.[g];
  const out: string[] = [];
  if (c?.bus) out.push(c.bus);
  else if (chip.i2c?.sda === g) out.push('I2C SDA');
  else if (chip.i2c?.scl === g) out.push('I2C SCL');
  else if (chip.uart?.rx === g) out.push('Serial RX');
  else if (chip.uart?.tx === g) out.push('Serial TX');
  else if (chip.spi?.sck === g) out.push('SCK');
  else if (chip.spi?.miso === g) out.push('MISO');
  else if (chip.spi?.mosi === g) out.push('MOSI');
  else if (chip.spi?.cs === g) out.push('CS');
  if (c?.adc) out.push(c.adc);
  else if (chip.adc1?.includes(g)) out.push('ADC1');
  if (c?.touch) out.push(c.touch);
  if (c?.dac) out.push(c.dac);
  if (chip.inputOnly.includes(g)) out.push('input only');
  return out;
}

/** Short tag shown next to a GPIO in pin lists: "I2C SDA", "Serial RX", "BOOT"… */
export function pinTag(chip: ChipPins, g: number): string {
  if (chip.i2c?.sda === g) return 'I2C SDA';
  if (chip.i2c?.scl === g) return 'I2C SCL';
  if (chip.uart?.rx === g) return 'Serial RX';
  if (chip.uart?.tx === g) return 'Serial TX';
  if (chip.boot === g) return 'BOOT';
  if (chip.inputOnly.includes(g)) return 'input only';
  return '';
}

/** True when the chip list is a guess (no verified pin map yet). */
export const pinsVerified = (hardware: string | undefined) => !!CHIP_PINS[hardware ?? ''];

/* ---------- Board drawings for the visual pin setup ---------- */

/** One header pin: a GPIO (with the label printed on the board) or a power pin. */
export interface BoardSlot { g?: number; label: string; power?: 'GND' | '3V3' | '5V' | 'EN'; usb?: boolean; }
export interface BoardLayout { name: string; left: BoardSlot[]; right: BoardSlot[]; exact: boolean; }

const DEVKIT_V1: BoardLayout = {
  name: 'ESP32 DevKit V1 (30 pins, ESP-WROOM-32)', exact: true,
  left: [
    { label: 'EN', power: 'EN' },
    { g: 36, label: 'VP' }, { g: 39, label: 'VN' }, { g: 34, label: 'D34' }, { g: 35, label: 'D35' }, { g: 32, label: 'D32' }, { g: 33, label: 'D33' },
    { g: 25, label: 'D25' }, { g: 26, label: 'D26' }, { g: 27, label: 'D27' }, { g: 14, label: 'D14' }, { g: 12, label: 'D12' }, { g: 13, label: 'D13' },
    { label: 'GND', power: 'GND' }, { label: 'VIN', power: '5V' },
  ],
  right: [
    { g: 23, label: 'D23' }, { g: 22, label: 'D22' }, { g: 1, label: 'TX0', usb: true }, { g: 3, label: 'RX0', usb: true }, { g: 21, label: 'D21' },
    { g: 19, label: 'D19' }, { g: 18, label: 'D18' }, { g: 5, label: 'D5' }, { g: 17, label: 'TX2' }, { g: 16, label: 'RX2' }, { g: 4, label: 'D4' },
    { g: 2, label: 'D2' }, { g: 15, label: 'D15' }, { label: 'GND', power: 'GND' }, { label: '3V3', power: '3V3' },
  ],
};

/** The board drawn in the Hardware tab: the exact DevKit V1 for ESP32, a simple two-row board for the other chips. */
export function boardLayout(hardware: string | undefined): BoardLayout {
  if (hardware === 'ESP32') return DEVKIT_V1;
  const gpios = chipPins(hardware).gpios;
  const half = Math.ceil(gpios.length / 2);
  const slot = (g: number): BoardSlot => ({ g, label: String(g) });
  return {
    name: `${hardware ?? 'ESP32'} board (GPIO numbers; check the labels printed on yours)`, exact: false,
    left: [{ label: '3V3', power: '3V3' }, ...gpios.slice(0, half).map(slot), { label: 'GND', power: 'GND' }],
    right: [{ label: '5V', power: '5V' }, ...gpios.slice(half).map(slot), { label: 'GND', power: 'GND' }],
  };
}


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
