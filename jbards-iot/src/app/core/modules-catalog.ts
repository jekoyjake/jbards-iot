import { DataType, IoConfig, IoModule } from './models';

/**
 * Every add-on module the JBards universal firmware can drive, described once.
 * The Hardware tab builds its forms from this, the Logic tab its blocks, and the firmware
 * has a driver with the same `type` key (firmware/universal/JBardsUniversal/JBUModules.h).
 */

export type ModBus = 'i2c' | 'spi' | 'uart' | 'pins' | 'radio' | 'cloud';

export interface ModPin {
  key: string;
  label: string;
  /** The board sends on this pin (input-only GPIOs can't be used). */
  drives?: boolean;
  optional?: boolean;
  hint?: string;
}
export interface ModReading {
  key: string;
  label: string;
  unit?: string;
  dataType?: DataType;           // default 'double'
  decimals?: number;
  min?: number;
  max?: number;
  /** Make a datastream for it when the module is added (others can be turned on later). */
  auto?: boolean;
}
export interface ModOption {
  key: string;
  label: string;
  type: 'select' | 'number' | 'text' | 'bool';
  choices?: { value: string | number; label: string }[];
  def: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  hint?: string;
}
/** How a command block asks for its value in the Logic tab. */
export type ModArg = 'none' | 'x' | 'text' | 'line' | 'phone' | 'call' | 'color' | 'reg';
export interface ModCommand {
  cmd: string;
  label: string;                 // palette: "Show text"
  verb: string;                  // block: "Show on"
  arg: ModArg;
  argLabel?: string;
  min?: number;
  max?: number;
  def?: number | string;
  hint?: string;
}
export interface ModuleDef {
  type: string;
  label: string;
  short: string;                 // board labels: "OLED", "BME280"
  group: string;
  bus: ModBus;
  icon: string;
  hint: string;
  pins?: ModPin[];
  addrs?: number[];              // I2C addresses to pick from; 0 = find it
  baud?: number;
  readings?: ModReading[];
  inputs?: ModReading[];         // datastreams the module follows (app or rules change them)
  options?: ModOption[];
  commands?: ModCommand[];
  /** What the module "says" (Logic: "When a module says…"), e.g. "the card's ID". */
  events?: string;
  every?: number;                // default seconds between readings
  wiring?: string[];
  power?: string;
  console?: boolean;             // can have a console datastream (Terminal widget)
  link?: boolean;                // radio link: group / share / receive
  custom?: boolean;
  /** Logs the shared datastreams (SD card). */
  logs?: boolean;
  /** Pins, settings, inputs or commands that depend on the module's own settings (motor driver, wheel layout). */
  dyn?: (m: IoModule) => Partial<ModuleDef>;
}

const I2C_WIRING = ['VCC → 3V3 (or 5V if the module says so)', 'GND → GND', 'SDA → I2C SDA', 'SCL → I2C SCL'];
const SPI_WIRING = ['VCC → 3V3', 'GND → GND', 'SCK → SPI SCK', 'MISO → SPI MISO', 'MOSI → SPI MOSI', 'CS → its CS pin'];
const T: ModReading = { key: 'temp', label: 'Temperature', unit: '°C', decimals: 1, min: -40, max: 85, auto: true };
const H: ModReading = { key: 'hum', label: 'Humidity', unit: '%', decimals: 1, min: 0, max: 100, auto: true };
const LINE_SHOW: ModCommand = { cmd: 'show', label: 'Show text', verb: 'Show on', arg: 'line', hint: 'A line of text, with live values like {V2}' };
const CLEAR: ModCommand = { cmd: 'clear', label: 'Clear', verb: 'Clear', arg: 'none' };
const SEND_TEXT: ModCommand = { cmd: 'send', label: 'Send a message', verb: 'Send through', arg: 'text', hint: 'Boards in the group get it as a message' };
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/* ---------------- Camera boards (fixed pins, for the camera module) ---------------- */
export const CAMERA_BOARDS = [
  { value: 'aithinker', label: 'ESP32-CAM (AI-Thinker)', chip: 'ESP32', gpios: [0, 5, 18, 19, 21, 22, 23, 25, 26, 27, 32, 34, 35, 36, 39] },
  { value: 'wrover', label: 'ESP32-WROVER-KIT / M5 camera (WROVER pins)', chip: 'ESP32', gpios: [4, 5, 18, 19, 21, 22, 23, 25, 26, 27, 34, 35, 36, 39] },
  { value: 's3eye', label: 'ESP32-S3-EYE / Freenove ESP32-S3 CAM', chip: 'ESP32-S3', gpios: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18] },
  { value: 'xiaos3', label: 'Seeed XIAO ESP32S3 Sense', chip: 'ESP32-S3', gpios: [10, 11, 12, 13, 14, 15, 16, 17, 18, 38, 39, 40, 47, 48] },
];
export const cameraBoard = (m: IoModule) => CAMERA_BOARDS.find((b) => b.value === m.opt?.['board']) ?? CAMERA_BOARDS[0];

/* ---------------- Motors & robots: one "drive" module for any driver and wheel layout ---------------- */
export const MOTOR_DRIVERS = [
  { value: 'l298n', label: 'L298N', style: 'inen' },
  { value: 'tb6612', label: 'TB6612FNG', style: 'inen' },
  { value: 'drv8833', label: 'DRV8833', style: 'pwm2' },
  { value: 'l9110s', label: 'L9110S / HG7881', style: 'pwm2' },
  { value: 'mx1508', label: 'MX1508', style: 'pwm2' },
  { value: 'bts7960', label: 'BTS7960 / IBT-2 (big motors)', style: 'pwm2' },
  { value: 'dirpwm', label: 'DIR + PWM (Cytron MD10C, MDD10A…)', style: 'dirpwm' },
] as const;
export const DRIVE_LAYOUTS = [
  { value: 'single', label: '1 motor (conveyor, winch, fan…)' },
  { value: 'diff2', label: '2 wheels (left + right)' },
  { value: 'tank4', label: '4 wheels, tank / skid steer' },
  { value: 'mecanum', label: '4 mecanum wheels (moves sideways too)' },
];
const DRIVE_WHEELS: Record<string, [string, string][]> = {
  single: [['m', 'Motor']],
  diff2: [['l', 'Left'], ['r', 'Right']],
  tank4: [['fl', 'Front-left'], ['fr', 'Front-right'], ['rl', 'Rear-left'], ['rr', 'Rear-right']],
  mecanum: [['fl', 'Front-left'], ['fr', 'Front-right'], ['rl', 'Rear-left'], ['rr', 'Rear-right']],
};
/* ---------------- Stepper drivers: same STEP / DIR signals, different labels, wiring and timing ---------------- */
export const STEPPER_DRIVERS = [
  { value: 'a4988', label: 'A4988 / DRV8825 / TMC2208 (small module)' },
  { value: 'tb6600', label: 'TB6600 (up to 4 A)' },
  { value: 'dm556', label: 'DM556 / DM542 / DM860 (digital, Leadshine-style)' },
  { value: 'other', label: 'Other pulse / direction driver' },
] as const;
function stepperSpec(m: IoModule): Partial<ModuleDef> {
  const drv = String(m.opt?.['driver'] ?? 'a4988');
  const big = drv !== 'a4988';   // optocoupled industrial drivers: PUL± / DIR± / ENA±
  const options: ModOption[] = [
    { key: 'driver', label: 'Driver', type: 'select', def: 'a4988', choices: STEPPER_DRIVERS.map((d) => ({ value: d.value, label: d.label })),
      hint: big ? 'Uses longer pulses and a set-up delay after changing direction, as these drivers need.' : undefined },
    { key: 'speed', label: 'Speed (steps/s)', type: 'number', def: 800, min: 10, max: 20000,
      hint: big ? 'Counts microsteps: with the DIP switches on 1600 pulses/rev, 1600 steps/s = 1 turn a second.' : undefined },
    { key: 'accel', label: 'Acceleration (steps/s²)', type: 'number', def: 2000, min: 10, max: 100000 },
  ];
  const pins: ModPin[] = big
    ? [{ key: 'step', label: 'PUL+ (step)', drives: true }, { key: 'dir', label: 'DIR+ (direction)', drives: true },
      { key: 'en', label: 'ENA+ (enable)', drives: true, optional: true, hint: 'Optional. Leave ENA unconnected and the motor always holds; wired, it lets the motor go free when idle.' }]
    : [{ key: 'step', label: 'STEP', drives: true }, { key: 'dir', label: 'DIR', drives: true },
      { key: 'en', label: 'EN', drives: true, optional: true, hint: 'Turns the motor off when idle (saves power)' }];
  const wiring = drv === 'a4988'
    ? ['VMOT → motor supply (8–35 V) with a 100 µF capacitor', 'VDD → 3V3, GND → GND', 'STEP / DIR (/ EN) → their pins', 'RESET → SLEEP (link them)',
      'Set the current limit with the small screw before running']
    : [
      'Common ground: PUL−, DIR− and ENA− → board GND',
      'A+ / A− and B+ / B− → the motor coils (check the motor datasheet for pairs)',
      `VCC / GND → motor supply (${drv === 'tb6600' ? '9–42 V DC' : drv === 'dm556' ? '20–50 V DC' : 'as the driver says'}), not from the board`,
      'Set current and microsteps with the DIP switches, with the power off',
      '3.3 V signals work with most of these drivers. If steps are missed, add a 74HCT245 level shifter to 5 V',
    ];
  return { pins, options, wiring,
    power: big ? 'The driver needs its own motor supply. Never connect or disconnect the motor while it is powered.' : undefined };
}

/** Where a distance sensor points, for "Avoid obstacles". */
export const SENSOR_DIRS = [
  { value: 'f', label: 'Front' }, { value: 'fl', label: 'Front-left' }, { value: 'fr', label: 'Front-right' },
  { value: 'l', label: 'Left' }, { value: 'r', label: 'Right' }, { value: 'b', label: 'Back' },
] as const;
const SPEED: Omit<ModReading, 'key' | 'label'> = { dataType: 'int', min: -100, max: 100, decimals: 0, auto: true };

function driveSpec(m: IoModule): Partial<ModuleDef> {
  const drv = MOTOR_DRIVERS.find((d) => d.value === m.opt?.['driver']) ?? MOTOR_DRIVERS[0];
  const layout = String(m.opt?.['layout'] ?? 'diff2');
  const wheels = DRIVE_WHEELS[layout] ?? DRIVE_WHEELS['diff2'];
  const single = layout === 'single', mecanum = layout === 'mecanum';
  const pins: ModPin[] = [];
  for (const [k, w] of wheels) {
    if (drv.style === 'inen') {
      const l298 = drv.value === 'l298n';
      pins.push({ key: k + '1', label: `${w} IN1`, drives: true }, { key: k + '2', label: `${w} IN2`, drives: true },
        { key: k + 'e', label: `${w} ${l298 ? 'EN (speed)' : 'PWM'}`, drives: true, optional: l298,
          hint: l298 ? 'Take the ENA/ENB jumper off and wire EN here for speed control. Empty = full speed only.' : undefined });
    } else if (drv.style === 'pwm2') {
      const bts = drv.value === 'bts7960';
      pins.push({ key: k + '1', label: `${w} ${bts ? 'RPWM' : 'IN1'}`, drives: true }, { key: k + '2', label: `${w} ${bts ? 'LPWM' : 'IN2'}`, drives: true });
    } else {
      pins.push({ key: k + '1', label: `${w} DIR`, drives: true }, { key: k + 'e', label: `${w} PWM`, drives: true });
    }
  }
  if (drv.value === 'tb6612') pins.push({ key: 'stby', label: 'STBY', drives: true, optional: true, hint: 'Or tie STBY to 3V3' });

  const options: ModOption[] = [
    { key: 'driver', label: 'Motor driver', type: 'select', def: 'l298n', choices: MOTOR_DRIVERS.map((d) => ({ value: d.value, label: d.label })) },
    { key: 'layout', label: 'Wheels', type: 'select', def: 'diff2', choices: DRIVE_LAYOUTS,
      hint: layout === 'diff2' ? '4 wheels with both left motors wired together on one channel? Use this too.' : undefined },
    { key: 'top', label: 'Top speed (%)', type: 'number', def: 100, min: 10, max: 100 },
    { key: 'min', label: 'Start-up power (%)', type: 'number', def: drv.value === 'l298n' ? 45 : 25, min: 0, max: 90, hint: 'The least power that still turns the wheels' },
    { key: 'ramp', label: 'Soft start (ms to full speed)', type: 'number', def: 300, min: 0, max: 5000 },
    { key: 'freq', label: 'PWM frequency (Hz)', type: 'number', def: drv.value === 'l298n' ? 1000 : 20000, min: 100, max: 40000,
      hint: drv.value === 'l298n' ? 'L298N works best at about 1000 Hz' : 'High (20000) is quiet; lower it if slow speeds are weak' },
    ...wheels.map(([k, w]): ModOption => ({ key: 'flip_' + k, label: `Reverse the ${w.toLowerCase()} motor`, type: 'bool', def: false })),
  ];
  if (!single) {
    options.push({ key: 'failsafe', label: 'Stop when the connection drops (driving by hand)', type: 'bool', def: true });
    if ((m.sens ?? []).length) {
      options.push(
        { key: 'stop', label: 'Avoid: turn away below (cm)', type: 'number', def: 20, min: 5, max: 200 },
        { key: 'slow', label: 'Avoid: slow down below (cm)', type: 'number', def: 45, min: 10, max: 400 },
        { key: 'cruise', label: 'Avoid: cruise speed (%)', type: 'number', def: 60, min: 10, max: 100 },
        { key: 'turn', label: 'Avoid: turning speed (%)', type: 'number', def: 55, min: 10, max: 100 },
      );
    }
  }

  const inputs: ModReading[] = [{ key: 'y', label: single ? 'Speed (−100 back … 100 forward)' : 'Forward / back (−100…100)', ...SPEED }];
  if (mecanum) inputs.push({ key: 'x', label: 'Sideways (−100 left … 100 right)', ...SPEED });
  if (!single) inputs.push({ key: 'r', label: 'Turn (−100 left … 100 right)', ...SPEED },
    { key: 'mode', label: 'Avoid obstacles on/off (1 / 0)', dataType: 'bool', min: 0, max: 1, decimals: 0, auto: (m.sens ?? []).length > 0 });

  const sp = (cmd: string, label: string, verb: string): ModCommand => ({ cmd, label, verb, arg: 'x', argLabel: 'speed %', min: 0, max: 100, def: 60 });
  const commands: ModCommand[] = [sp('fwd', 'Forward', 'Forward with'), sp('back', 'Back', 'Back with')];
  if (!single) commands.push(sp('left', 'Turn left (spin)', 'Turn left with'), sp('right', 'Turn right (spin)', 'Turn right with'));
  if (mecanum) commands.push(sp('sleft', 'Slide left', 'Slide left with'), sp('sright', 'Slide right', 'Slide right with'));
  commands.push({ cmd: 'stop', label: 'Stop', verb: 'Stop', arg: 'none' });
  if (!single) commands.push({ cmd: 'auto', label: 'Avoid obstacles on/off', verb: 'Avoid obstacles with', arg: 'x', argLabel: 'on (1) / off (0)', min: 0, max: 1, def: 1 });

  const wiring = drv.style === 'inen'
    ? ['Motor battery + → driver 12V/VM, − → GND', 'Driver GND → board GND (needed)', 'Each motor → its OUT1/OUT2 (or A/B) pair', 'IN / EN / PWM pins → the board pins below', 'Never power motors from the board\'s 3V3 / 5V']
    : drv.style === 'pwm2'
      ? ['Motor battery + → driver VM/VCC, − → GND', 'Driver GND → board GND (needed)', 'Each motor → its output pair', drv.value === 'bts7960' ? 'R_EN and L_EN → 3V3; VCC → 5V' : 'IN1 / IN2 → the board pins below']
      : ['Motor battery → driver power input', 'Driver GND → board GND (needed)', 'DIR and PWM → the board pins below'];
  return { pins, options, inputs, commands, wiring };
}

export const MODULES: ModuleDef[] = [
  /* ---------------- Displays ---------------- */
  { type: 'lcd', label: 'LCD 16x2 / 20x4 (I2C)', short: 'LCD', group: 'Displays', bus: 'i2c', icon: 'text', hint: 'Character display with a PCF8574 backpack',
    addrs: [0, 0x27, 0x3f],
    options: [{ key: 'size', label: 'Size', type: 'select', def: '16x2', choices: [{ value: '16x2', label: '16 x 2' }, { value: '20x4', label: '20 x 4' }] }],
    commands: [LINE_SHOW, CLEAR, { cmd: 'light', label: 'Backlight', verb: 'Backlight of', arg: 'x', argLabel: 'on (1) / off (0)', min: 0, max: 1, def: 1 }],
    wiring: ['VCC → VIN (5V)', 'GND → GND', 'SDA → I2C SDA', 'SCL → I2C SCL', 'No text? Turn the contrast screw on the back.'] },
  { type: 'oled', label: 'OLED 0.96" / 1.3" (I2C)', short: 'OLED', group: 'Displays', bus: 'i2c', icon: 'text', hint: 'SSD1306 or SH1106, 128x64 or 128x32',
    addrs: [0x3c, 0x3d],
    options: [
      { key: 'chip', label: 'Driver chip', type: 'select', def: 'ssd1306', choices: [{ value: 'ssd1306', label: 'SSD1306 (0.96")' }, { value: 'sh1106', label: 'SH1106 (1.3")' }] },
      { key: 'h', label: 'Height', type: 'select', def: 64, choices: [{ value: 64, label: '128 x 64' }, { value: 32, label: '128 x 32' }] },
      { key: 'big', label: 'Big text (2x)', type: 'bool', def: false, hint: '8 lines of 21 letters, or 4 lines of 10 when big' },
      { key: 'flip', label: 'Upside down', type: 'bool', def: false },
    ],
    commands: [LINE_SHOW, CLEAR], wiring: I2C_WIRING },
  { type: 'tm1637', label: '4-digit display (TM1637)', short: 'TM1637', group: 'Displays', bus: 'pins', icon: 'hash', hint: 'Clock-style 7-segment display',
    pins: [{ key: 'clk', label: 'CLK', drives: true }, { key: 'dio', label: 'DIO', drives: true }],
    inputs: [{ key: 'value', label: 'Shows this datastream' }],
    commands: [{ cmd: 'show', label: 'Show', verb: 'Show on', arg: 'text', hint: 'Up to 4 digits, e.g. {V2} or 12:30' }, CLEAR,
      { cmd: 'bright', label: 'Brightness', verb: 'Brightness of', arg: 'x', argLabel: '0–7', min: 0, max: 7, def: 4 }],
    wiring: ['VCC → 3V3 or 5V', 'GND → GND', 'CLK → its CLK pin', 'DIO → its DIO pin'] },
  { type: 'max7219', label: 'LED matrix / 8-digit (MAX7219)', short: 'MAX7219', group: 'Displays', bus: 'pins', icon: 'grid', hint: '8x8 dot matrix panels (scrolling text) or 8-digit 7-segment',
    pins: [{ key: 'din', label: 'DIN', drives: true }, { key: 'clk', label: 'CLK', drives: true }, { key: 'cs', label: 'CS', drives: true }],
    options: [
      { key: 'kind', label: 'Type', type: 'select', def: 'matrix', choices: [{ value: 'matrix', label: '8x8 matrix panels' }, { value: 'digits', label: '8-digit 7-segment' }] },
      { key: 'n', label: 'Panels in a row', type: 'number', def: 4, min: 1, max: 8, hint: 'FC-16 boards have 4' },
    ],
    inputs: [{ key: 'value', label: 'Shows this datastream' }],
    commands: [{ cmd: 'show', label: 'Show text', verb: 'Show on', arg: 'text', hint: 'Long text scrolls' }, CLEAR,
      { cmd: 'bright', label: 'Brightness', verb: 'Brightness of', arg: 'x', argLabel: '0–15', min: 0, max: 15, def: 4 }],
    wiring: ['VCC → VIN (5V)', 'GND → GND', 'DIN → its DIN pin', 'CLK → its CLK pin', 'CS → its CS pin'] },

  /* ---------------- Climate & air ---------------- */
  { type: 'bme280', label: 'BME280 / BMP280', short: 'BME280', group: 'Climate & air', bus: 'i2c', icon: 'thermo', hint: 'Temperature, humidity, air pressure (BMP280: no humidity)',
    addrs: [0x76, 0x77], every: 10,
    readings: [T, H, { key: 'pres', label: 'Pressure', unit: 'hPa', decimals: 1, min: 300, max: 1100, auto: true }], wiring: I2C_WIRING },
  { type: 'aht20', label: 'AHT10 / AHT20', short: 'AHT20', group: 'Climate & air', bus: 'i2c', icon: 'droplet', hint: 'Temperature and humidity',
    addrs: [0x38], every: 10, readings: [T, H], wiring: I2C_WIRING },
  { type: 'sht31', label: 'SHT30 / SHT31', short: 'SHT31', group: 'Climate & air', bus: 'i2c', icon: 'droplet', hint: 'Accurate temperature and humidity',
    addrs: [0x44, 0x45], every: 10, readings: [T, H], wiring: I2C_WIRING },
  { type: 'mhz19', label: 'MH-Z19 CO₂ sensor', short: 'MH-Z19', group: 'Climate & air', bus: 'uart', icon: 'wind', hint: 'CO₂ in ppm (serial)',
    baud: 9600, every: 10,
    pins: [{ key: 'rx', label: 'RX (to sensor TX)' }, { key: 'tx', label: 'TX (to sensor RX)', drives: true }],
    readings: [{ key: 'co2', label: 'CO2', unit: 'ppm', decimals: 0, min: 400, max: 5000, dataType: 'int', auto: true }],
    commands: [{ cmd: 'zero', label: 'Calibrate to 400 ppm', verb: 'Calibrate', arg: 'none', hint: 'Only after 20 minutes in fresh outdoor air' }],
    wiring: ['Vin → VIN (5V)', 'GND → GND', 'Sensor TX → its RX pin', 'Sensor RX → its TX pin'], power: 'Needs 5V; warms up for 3 minutes.' },

  /* ---------------- Light & distance ---------------- */
  { type: 'bh1750', label: 'BH1750 light sensor', short: 'BH1750', group: 'Light & distance', bus: 'i2c', icon: 'sun', hint: 'Light level in lux',
    addrs: [0x23, 0x5c], every: 5, readings: [{ key: 'lux', label: 'Light', unit: 'lx', decimals: 0, min: 0, max: 65000, auto: true }], wiring: I2C_WIRING },
  { type: 'hcsr04', label: 'HC-SR04 ultrasonic', short: 'HC-SR04', group: 'Light & distance', bus: 'pins', icon: 'activity', hint: 'Distance 2–400 cm (water tank level, parking…)',
    every: 1, pins: [{ key: 'trig', label: 'TRIG', drives: true }, { key: 'echo', label: 'ECHO' }],
    readings: [{ key: 'cm', label: 'Distance', unit: 'cm', decimals: 1, min: 0, max: 400, auto: true }],
    wiring: ['VCC → VIN (5V)', 'GND → GND', 'TRIG → its TRIG pin', 'ECHO → its ECHO pin through a divider (1 kΩ + 2 kΩ): ECHO is 5V'] },

  /* ---------------- Motion, position & time ---------------- */
  { type: 'mpu6050', label: 'MPU6050 motion', short: 'MPU6050', group: 'Motion & position', bus: 'i2c', icon: 'move', hint: 'Tilt, acceleration, rotation',
    addrs: [0x68, 0x69], every: 1,
    readings: [
      { key: 'pitch', label: 'Pitch', unit: '°', decimals: 1, min: -90, max: 90, auto: true }, { key: 'roll', label: 'Roll', unit: '°', decimals: 1, min: -180, max: 180, auto: true },
      { key: 'ax', label: 'Accel X', unit: 'g', decimals: 2, min: -4, max: 4 }, { key: 'ay', label: 'Accel Y', unit: 'g', decimals: 2, min: -4, max: 4 },
      { key: 'az', label: 'Accel Z', unit: 'g', decimals: 2, min: -4, max: 4 }, { key: 'gx', label: 'Turn X', unit: '°/s', decimals: 1, min: -500, max: 500 },
      { key: 'gy', label: 'Turn Y', unit: '°/s', decimals: 1, min: -500, max: 500 }, { key: 'gz', label: 'Turn Z', unit: '°/s', decimals: 1, min: -500, max: 500 },
      { key: 'shake', label: 'Shake', unit: 'g', decimals: 2, min: 0, max: 4 },
    ], wiring: I2C_WIRING },
  { type: 'gps', label: 'GPS (NEO-6M / NEO-M8N)', short: 'GPS', group: 'Motion & position', bus: 'uart', icon: 'map', hint: 'Location for the Map widget, speed, height',
    baud: 9600, every: 5,
    pins: [{ key: 'rx', label: 'RX (to GPS TX)' }, { key: 'tx', label: 'TX (to GPS RX)', drives: true, optional: true }],
    readings: [
      { key: 'loc', label: 'Location', dataType: 'location', auto: true }, { key: 'speed', label: 'Speed', unit: 'km/h', decimals: 1, min: 0, max: 200, auto: true },
      { key: 'sats', label: 'Satellites', dataType: 'int', decimals: 0, min: 0, max: 30, auto: true }, { key: 'alt', label: 'Height', unit: 'm', decimals: 0, min: -100, max: 5000 },
      { key: 'lat', label: 'Latitude', unit: '°', decimals: 6, min: -90, max: 90 }, { key: 'lon', label: 'Longitude', unit: '°', decimals: 6, min: -180, max: 180 },
    ],
    wiring: ['VCC → 3V3 or 5V', 'GND → GND', 'GPS TX → its RX pin', 'GPS RX → its TX pin (optional)', 'First fix outdoors can take a few minutes.'] },
  { type: 'ds3231', label: 'DS3231 real-time clock', short: 'RTC', group: 'Motion & position', bus: 'i2c', icon: 'clock', hint: 'Keeps time with no internet: "at a time" rules keep working',
    addrs: [0x68], every: 60, readings: [{ ...T, decimals: 2 }], wiring: I2C_WIRING },

  /* ---------------- Power & weight ---------------- */
  { type: 'ina219', label: 'INA219 current / power', short: 'INA219', group: 'Power & weight', bus: 'i2c', icon: 'bolt', hint: 'Voltage, current, power (up to 26 V DC)',
    addrs: [0x40, 0x41, 0x44, 0x45], every: 2,
    options: [{ key: 'shunt', label: 'Shunt resistor (Ω)', type: 'number', def: 0.1, min: 0.001, max: 10, step: 0.001, hint: 'R100 on the board = 0.1 Ω' }],
    readings: [{ key: 'v', label: 'Voltage', unit: 'V', decimals: 2, min: 0, max: 26, auto: true }, { key: 'ma', label: 'Current', unit: 'mA', decimals: 1, min: -3200, max: 3200, auto: true },
      { key: 'mw', label: 'Power', unit: 'mW', decimals: 0, min: 0, max: 80000, auto: true }],
    wiring: [...I2C_WIRING, 'VIN+ → supply +, VIN- → load +'] },
  { type: 'pzem', label: 'PZEM-004T energy meter', short: 'PZEM', group: 'Power & weight', bus: 'uart', icon: 'bolt', hint: 'Mains voltage, current, power, kWh (v3, Modbus)',
    baud: 9600, every: 2,
    pins: [{ key: 'rx', label: 'RX (to PZEM TX)' }, { key: 'tx', label: 'TX (to PZEM RX)', drives: true }],
    readings: [
      { key: 'v', label: 'Voltage', unit: 'V', decimals: 1, min: 0, max: 260, auto: true }, { key: 'a', label: 'Current', unit: 'A', decimals: 3, min: 0, max: 100, auto: true },
      { key: 'w', label: 'Power', unit: 'W', decimals: 1, min: 0, max: 23000, auto: true }, { key: 'kwh', label: 'Energy', unit: 'kWh', decimals: 3, min: 0, max: 10000, auto: true },
      { key: 'hz', label: 'Frequency', unit: 'Hz', decimals: 1, min: 45, max: 65 }, { key: 'pf', label: 'Power factor', decimals: 2, min: 0, max: 1 },
    ],
    commands: [{ cmd: 'reset', label: 'Reset energy', verb: 'Reset kWh of', arg: 'none' }],
    wiring: ['5V → VIN (5V)', 'GND → GND', 'PZEM TX → its RX pin', 'PZEM RX → its TX pin'], power: 'Mains side: let an electrician connect it. Never touch it while plugged in.' },
  { type: 'hx711', label: 'HX711 load cell (scale)', short: 'HX711', group: 'Power & weight', bus: 'pins', icon: 'gauge', hint: 'Weight: scales, tank weight, feeders',
    every: 1, pins: [{ key: 'dt', label: 'DT (DOUT)' }, { key: 'sck', label: 'SCK', drives: true }],
    options: [{ key: 'scale', label: 'Counts per unit', type: 'number', def: 420, step: 0.01, hint: 'Use the Calibrate block with a known weight to find it' },
      { key: 'offset', label: 'Zero (tare) offset', type: 'number', def: 0, hint: 'Set by the Tare block' }],
    readings: [{ key: 'w', label: 'Weight', unit: 'g', decimals: 1, min: 0, max: 50000, auto: true }],
    commands: [{ cmd: 'tare', label: 'Tare (zero)', verb: 'Tare', arg: 'none' }, { cmd: 'cal', label: 'Calibrate', verb: 'Calibrate', arg: 'x', argLabel: 'weight on it now', def: 1000, hint: 'Put a known weight on it, then run this' }],
    wiring: ['VCC → 3V3', 'GND → GND', 'DT → its DT pin', 'SCK → its SCK pin', 'Load cell: red E+, black E-, white A-, green A+'] },
  { type: 'ads1115', label: 'ADS1115 analog inputs', short: 'ADS1115', group: 'Power & weight', bus: 'i2c', icon: 'sliders', hint: '4 precise analog inputs (16-bit), work with WiFi on',
    addrs: [0x48, 0x49, 0x4a, 0x4b], every: 2,
    options: [{ key: 'gain', label: 'Range', type: 'select', def: 1, choices: [{ value: 0, label: '±6.144 V' }, { value: 1, label: '±4.096 V' }, { value: 2, label: '±2.048 V' }, { value: 3, label: '±1.024 V' }, { value: 4, label: '±0.512 V' }, { value: 5, label: '±0.256 V' }] }],
    readings: [0, 1, 2, 3].map((i) => ({ key: 'a' + i, label: 'A' + i, unit: 'V', decimals: 3, min: 0, max: 5, auto: i === 0 })), wiring: I2C_WIRING },

  /* ---------------- Flow & counting ---------------- */
  { type: 'flow', label: 'Water flow meter (YF-S201)', short: 'Flow', group: 'Flow & counting', bus: 'pins', icon: 'droplet', hint: 'Litres per minute and total litres (any pulse sensor)',
    every: 2, pins: [{ key: 'sig', label: 'Signal (yellow)' }],
    options: [{ key: 'ppl', label: 'Pulses per litre', type: 'number', def: 450, min: 1, hint: 'YF-S201: 450 · YF-B6: 660 · FS300A: 330' }],
    readings: [{ key: 'rate', label: 'Flow', unit: 'L/min', decimals: 2, min: 0, max: 60, auto: true }, { key: 'total', label: 'Water used', unit: 'L', decimals: 1, min: 0, max: 100000, auto: true }],
    commands: [{ cmd: 'reset', label: 'Reset total', verb: 'Reset total of', arg: 'none' }],
    wiring: ['Red → VIN (5V)', 'Black → GND', 'Yellow → its signal pin (10 kΩ to 3V3)'] },

  /* ---------------- ID & input ---------------- */
  { type: 'rc522', label: 'RFID reader (RC522)', short: 'RFID', group: 'ID & input', bus: 'spi', icon: 'key', hint: 'Cards and key tags: door locks, attendance',
    every: 0, events: "the card's ID (e.g. A1B2C3D4)",
    pins: [{ key: 'cs', label: 'SDA / CS', drives: true }, { key: 'rst', label: 'RST', drives: true, optional: true }],
    options: [{ key: 'cards', label: 'Known cards', type: 'text', def: '', hint: 'Card IDs, comma separated. "Card" becomes 1, 2… for these, 0 for others' }],
    readings: [{ key: 'card', label: 'Card', dataType: 'int', decimals: 0, min: 0, max: 50, auto: true }, { key: 'uid', label: 'Card ID', dataType: 'string', auto: true }],
    wiring: ['3.3V → 3V3 (not 5V)', 'GND → GND', 'SCK → SPI SCK', 'MISO → SPI MISO', 'MOSI → SPI MOSI', 'SDA → its CS pin', 'RST → its RST pin (or 3V3)'] },
  { type: 'keypad', label: 'Keypad 4x4 / 4x3', short: 'Keypad', group: 'ID & input', bus: 'pins', icon: 'grid', hint: 'Keys and PIN codes (type the code, then #)',
    every: 0, events: 'the key ("5") or the code typed before # ("code 1234")',
    pins: [...[1, 2, 3, 4].map((i) => ({ key: 'r' + i, label: 'Row ' + i, drives: true })), ...[1, 2, 3, 4].map((i) => ({ key: 'c' + i, label: 'Column ' + i, optional: i === 4 }))],
    readings: [{ key: 'code', label: 'Code entered', dataType: 'int', decimals: 0, min: 0, max: 99999999, auto: true }, { key: 'key', label: 'Last key', dataType: 'string' }],
    wiring: ['Keypad pins 1–4 → Row pins, 5–8 → Column pins (left to right)'] },
  { type: 'ir_rx', label: 'IR receiver (VS1838B)', short: 'IR in', group: 'ID & input', bus: 'pins', icon: 'tap', hint: 'TV remote buttons (NEC)',
    every: 0, events: 'the button code (e.g. 20DF10EF)', pins: [{ key: 'rx', label: 'OUT' }],
    readings: [{ key: 'code', label: 'IR code', dataType: 'string', auto: true }],
    wiring: ['VCC → 3V3', 'GND → GND', 'OUT → its pin'] },
  { type: 'rf433_rx', label: '433 MHz receiver', short: 'RF in', group: 'ID & input', bus: 'pins', icon: 'wifi', hint: 'Cheap remotes, door and PIR sensors (EV1527 / PT2262)',
    every: 0, events: 'the code number (e.g. 5592405)', pins: [{ key: 'rx', label: 'DATA' }],
    readings: [{ key: 'code', label: 'RF code', dataType: 'int', decimals: 0, min: 0, max: 16777215, auto: true }],
    wiring: ['VCC → VIN (5V)', 'GND → GND', 'DATA → its pin through a divider (5V signal)', 'Antenna: 17 cm wire'] },

  /* ---------------- Outputs ---------------- */
  { type: 'ws2812', label: 'RGB LED strip (WS2812 / NeoPixel)', short: 'LEDs', group: 'Outputs', bus: 'pins', icon: 'bulb', hint: 'Addressable colour LEDs',
    pins: [{ key: 'din', label: 'DIN', drives: true }],
    options: [{ key: 'n', label: 'Number of LEDs', type: 'number', def: 8, min: 1, max: 300 },
      { key: 'order', label: 'Colour order', type: 'select', def: 'grb', choices: [{ value: 'grb', label: 'GRB (most strips)' }, { value: 'rgb', label: 'RGB' }] }],
    inputs: [{ key: 'color', label: 'Colour from', dataType: 'color' }, { key: 'level', label: 'Brightness from (0–255)' }],
    commands: [{ cmd: 'color', label: 'Set colour', verb: 'Colour of', arg: 'color', def: '#ff8800' },
      { cmd: 'level', label: 'Brightness', verb: 'Brightness of', arg: 'x', argLabel: '0–255', min: 0, max: 255, def: 128 },
      { cmd: 'rainbow', label: 'Rainbow', verb: 'Rainbow on', arg: 'none' }, { cmd: 'off', label: 'Turn off', verb: 'Turn off', arg: 'none' }],
    wiring: ['5V → a 5V supply (60 mA per LED at full white)', 'GND → GND (shared with the board)', 'DIN → its pin (330 Ω in series helps)'] },
  { type: 'buzzer', label: 'Buzzer', short: 'Buzzer', group: 'Outputs', bus: 'pins', icon: 'bell', hint: 'Beeps and alarms',
    pins: [{ key: 'sig', label: 'Signal (+)', drives: true }],
    options: [{ key: 'kind', label: 'Type', type: 'select', def: 'passive', choices: [{ value: 'passive', label: 'Passive (makes any tone)' }, { value: 'active', label: 'Active (one tone)' }] }],
    commands: [{ cmd: 'beep', label: 'Beep', verb: 'Beep', arg: 'x', argLabel: 'times', min: 1, max: 20, def: 2 },
      { cmd: 'alarm', label: 'Alarm', verb: 'Alarm on', arg: 'x', argLabel: 'seconds', min: 1, max: 600, def: 10 },
      { cmd: 'tone', label: 'Tone', verb: 'Tone on', arg: 'x', argLabel: 'Hz (0.5 s)', min: 50, max: 10000, def: 1000 },
      { cmd: 'stop', label: 'Stop', verb: 'Stop', arg: 'none' }],
    wiring: ['+ → its pin', '− → GND', 'Loud buzzers: drive them through a transistor'] },
  { type: 'stepper', label: 'Stepper motor (A4988, DRV8825, TMC2208, TB6600, DM556, DM542)', short: 'Stepper', group: 'Motors & robots', bus: 'pins', icon: 'refresh',
    hint: 'Exact moves: curtains, feeders, valves, CNC axes. Small modules or TB6600 / DM556 industrial drivers',
    inputs: [{ key: 'target', label: 'Goes to the position in' }],
    readings: [{ key: 'pos', label: 'Position', dataType: 'int', decimals: 0, min: -1000000, max: 1000000, auto: true }],
    commands: [{ cmd: 'move', label: 'Move', verb: 'Move', arg: 'x', argLabel: 'steps (− = back)', def: 200 },
      { cmd: 'goto', label: 'Go to position', verb: 'Go to position on', arg: 'x', argLabel: 'position', def: 0 },
      { cmd: 'zero', label: 'Set position 0', verb: 'Set position 0 on', arg: 'none' }, { cmd: 'stop', label: 'Stop', verb: 'Stop', arg: 'none' }],
    ...stepperSpec({ id: '', type: 'stepper' }), dyn: stepperSpec },
  { type: 'dfplayer', label: 'MP3 player (DFPlayer Mini)', short: 'MP3', group: 'Outputs', bus: 'uart', icon: 'play', hint: 'Voice messages and sounds from a microSD card',
    baud: 9600, events: '"finished 3" when track 3 ends',
    pins: [{ key: 'rx', label: 'RX (to player TX)', optional: true }, { key: 'tx', label: 'TX (to player RX)', drives: true }],
    commands: [{ cmd: 'play', label: 'Play track', verb: 'Play track on', arg: 'x', argLabel: 'track number', min: 1, max: 3000, def: 1 },
      { cmd: 'vol', label: 'Volume', verb: 'Volume of', arg: 'x', argLabel: '0–30', min: 0, max: 30, def: 20 },
      { cmd: 'next', label: 'Next track', verb: 'Next track on', arg: 'none' }, { cmd: 'stop', label: 'Stop', verb: 'Stop', arg: 'none' }],
    wiring: ['VCC → VIN (5V)', 'GND → GND', 'Player TX → its RX pin', 'Player RX → its TX pin through 1 kΩ', 'SPK1 / SPK2 → a small speaker', 'SD card: files 0001.mp3, 0002.mp3… in a folder named mp3'] },
  { type: 'ir_tx', label: 'IR transmitter', short: 'IR out', group: 'Outputs', bus: 'pins', icon: 'tap', hint: 'Acts as a TV / aircon remote (NEC codes)',
    pins: [{ key: 'tx', label: 'Signal', drives: true }],
    commands: [{ cmd: 'send', label: 'Send IR code', verb: 'Send IR code with', arg: 'text', hint: 'NEC code in hex, from the IR receiver (e.g. 20DF10EF)' }],
    wiring: ['Signal → its pin (through a transistor for range)', 'GND → GND'] },
  { type: 'rf433_tx', label: '433 MHz transmitter', short: 'RF out', group: 'Outputs', bus: 'pins', icon: 'wifi', hint: 'Controls 433 MHz sockets and gates (EV1527 / PT2262)',
    pins: [{ key: 'tx', label: 'DATA', drives: true }],
    options: [{ key: 'bits', label: 'Code bits', type: 'number', def: 24, min: 8, max: 32 }, { key: 'pulse', label: 'Pulse length (µs)', type: 'number', def: 350, min: 100, max: 1000 }],
    commands: [{ cmd: 'send', label: 'Send RF code', verb: 'Send RF code with', arg: 'x', argLabel: 'code (from the receiver)', def: 0 }],
    wiring: ['VCC → VIN (5V) or up to 12 V for range', 'GND → GND', 'DATA → its pin', 'Antenna: 17 cm wire'] },
  { type: 'max6675', label: 'Thermocouple (MAX6675)', short: 'MAX6675', group: 'Climate & air', bus: 'spi', icon: 'thermo', hint: 'K-type thermocouple, 0–1024 °C (ovens, kilns)',
    every: 2, pins: [{ key: 'cs', label: 'CS', drives: true }],
    readings: [{ ...T, min: 0, max: 1024, decimals: 2 }], wiring: ['VCC → 3V3', 'GND → GND', 'SCK → SPI SCK', 'SO → SPI MISO', 'CS → its CS pin'] },

  /* ---------------- Phone & storage ---------------- */
  { type: 'gsm', label: 'SIM800L / SIM900 (GSM)', short: 'SIM800L', group: 'Phone & storage', bus: 'uart', icon: 'bell', hint: 'Send and receive SMS, ring a phone',
    baud: 9600, console: true, events: 'texts it receives ("SMS from +63917…: PUMP ON")',
    pins: [{ key: 'rx', label: 'RX (to module TXD)' }, { key: 'tx', label: 'TX (to module RXD)', drives: true }],
    options: [{ key: 'only', label: 'Only obey my contacts', type: 'bool', def: true, hint: 'SMS and calls from numbers that are not in the device\'s contacts are ignored (strangers can\'t text your pump on)' }],
    commands: [{ cmd: 'sms', label: 'Send SMS', verb: 'Send SMS with', arg: 'phone', hint: 'At most 10 an hour, to protect your load' },
      { cmd: 'call', label: 'Ring a phone', verb: 'Ring a phone with', arg: 'call', hint: 'Rings, then hangs up: a free alarm' }],
    wiring: ['Module TXD → its RX pin', 'Module RXD → its TX pin', 'GND → GND (shared with the board)', 'SIM card with load, PIN lock off'],
    power: 'SIM800L: 3.7–4.2 V that can give 2 A (Li-ion cell or buck converter). SIM900: 5 V, 2 A. Not the 3V3 pin.' },
  { type: 'sdcard', label: 'microSD card logger', short: 'SD', group: 'Phone & storage', bus: 'spi', icon: 'database', hint: 'Saves datastreams to a CSV file, even offline',
    every: 60, logs: true, pins: [{ key: 'cs', label: 'CS', drives: true }],
    options: [{ key: 'file', label: 'File name', type: 'text', def: '/log.csv' }],
    commands: [{ cmd: 'log', label: 'Write a row now', verb: 'Write a row to', arg: 'none' }, { cmd: 'note', label: 'Write a note', verb: 'Write a note to', arg: 'text' }],
    wiring: [...SPI_WIRING, 'Card: FAT32, up to 32 GB'] },

  /* ---------------- Camera ---------------- */
  { type: 'camera', label: 'Camera (ESP32-CAM, ESP32-S3 camera boards)', short: 'Camera', group: 'Camera', bus: 'pins', icon: 'camera',
    hint: 'Photos from the app, Logic or Automations, and live view',
    events: '"photo sent" after each photo',
    options: [
      { key: 'board', label: 'Camera board', type: 'select', def: 'aithinker', choices: CAMERA_BOARDS.map((b) => ({ value: b.value, label: b.label })) },
      { key: 'size', label: 'Picture size', type: 'select', def: 'vga', choices: [{ value: 'qvga', label: '320 × 240 (fastest live view)' }, { value: 'vga', label: '640 × 480' },
        { value: 'svga', label: '800 × 600' }, { value: 'xga', label: '1024 × 768' }, { value: 'hd', label: '1280 × 720' }, { value: 'uxga', label: '1600 × 1200 (slow)' }],
        hint: 'Bigger pictures make live view slower. Boards without PSRAM stop at 640 × 480.' },
      { key: 'quality', label: 'JPEG quality (lower = sharper)', type: 'number', def: 12, min: 6, max: 40, hint: '10–15 is a good balance. A picture must stay under 600 KB.' },
      { key: 'flip', label: 'Upside down', type: 'bool', def: false },
      { key: 'mirror', label: 'Mirror', type: 'bool', def: false },
    ],
    inputs: [{ key: 'shot', label: 'Take photo (written by the camera widget, Automations)', dataType: 'int', decimals: 0, min: 0, max: 1000000, auto: true },
      { key: 'live', label: 'Live view (the camera widget keeps it on)', dataType: 'int', decimals: 0, min: 0, max: 1000000, auto: true }],
    commands: [{ cmd: 'photo', label: 'Take photo', verb: 'Take a photo with', arg: 'none', hint: 'Sent to the camera widget. Free: 100 a day, kept 1 day. Pro: 2,000 a day, kept 30 days.' }],
    wiring: ['Camera ribbon cable: lift the black latch, push the cable in (contacts down on ESP32-CAM), close the latch',
      'Power: 5V and GND (a weak USB port makes the camera reset)', 'ESP32-CAM has no USB: install with a USB-TTL adapter or the ESP32-CAM-MB board',
      'Free pins on ESP32-CAM: GPIO 2, 12, 13, 14, 15 (and 4, the flash LED)'],
    power: '5 V that can give 500 mA. The camera and WiFi together pull a lot at once.' },

  /* ---------------- Wireless ---------------- */
  { type: 'espnow', label: 'ESP-NOW (board to board)', short: 'ESP-NOW', group: 'Wireless', bus: 'radio', icon: 'wifi', hint: 'Boards talk directly, no router or internet, ~100 m',
    link: true, events: 'messages from other boards in the group', commands: [SEND_TEXT],
    wiring: ['No wiring: uses the board\'s own radio', 'Boards on WiFi must use the same router (same channel)'] },
  { type: 'lora', label: 'LoRa (SX1276 / RA-02)', short: 'LoRa', group: 'Wireless', bus: 'spi', icon: 'wifi', hint: 'Long range between boards: 1–10 km, slow',
    link: true, events: 'messages from other boards in the group',
    pins: [{ key: 'cs', label: 'NSS / CS', drives: true }, { key: 'rst', label: 'RST', drives: true }, { key: 'dio0', label: 'DIO0' }],
    options: [{ key: 'mhz', label: 'Band', type: 'select', def: 433, choices: [{ value: 433, label: '433 MHz' }, { value: 868, label: '868 MHz (EU)' }, { value: 915, label: '915 MHz (US / AU / PH)' }], hint: 'Must match the module and your country\'s rules' },
      { key: 'sf', label: 'Range vs speed', type: 'select', def: 9, choices: [7, 8, 9, 10, 11, 12].map((v) => ({ value: v, label: `SF${v}${v === 7 ? ' (fast)' : v === 12 ? ' (longest range)' : ''}` })) }],
    commands: [SEND_TEXT], wiring: [...SPI_WIRING, 'RST → its RST pin', 'DIO0 → its DIO0 pin', 'Always connect the antenna before powering it'] },
  { type: 'nrf24', label: 'nRF24L01 2.4 GHz', short: 'nRF24', group: 'Wireless', bus: 'spi', icon: 'wifi', hint: 'Fast link between boards, 50–1000 m (PA+LNA)',
    link: true, events: 'messages from other boards in the group',
    pins: [{ key: 'cs', label: 'CSN', drives: true }, { key: 'ce', label: 'CE', drives: true }],
    options: [{ key: 'ch', label: 'Channel', type: 'number', def: 76, min: 0, max: 125, hint: 'Same on every board' }],
    commands: [SEND_TEXT], wiring: [...SPI_WIRING, 'CE → its CE pin', '10 µF capacitor across VCC and GND'], power: '3.3 V only; PA+LNA versions need a steady 3.3 V supply.' },

  /* ---------------- Motors & robots ---------------- */
  { type: 'drive', label: 'DC motors / robot wheels', short: 'Drive', group: 'Motors & robots', bus: 'pins', icon: 'move',
    hint: 'L298N, TB6612, DRV8833, BTS7960 and more: 1 motor, 2 wheels, 4 wheels or mecanum. Drive by hand, from rules, or let it avoid obstacles.',
    readings: [{ key: 'state', label: 'Drive status', dataType: 'string', auto: true }],
    events: '"avoid: turning right", "stopped: connection lost"…',
    power: 'Use a separate battery for the motors and connect its GND to the board GND.',
    ...driveSpec({ id: '', type: 'drive' }), dyn: driveSpec },

  /* ---------------- Internet (run on the server, not on the board) ---------------- */
  { type: 'webapi', label: 'Web API (fetch a URL)', short: 'Web API', group: 'Internet', bus: 'cloud', icon: 'globe',
    hint: 'Weather, rain forecast, exchange rates, earthquakes or any JSON API: values go to datastreams on a schedule',
    readings: [{ key: 'status', label: 'Last result ("ok" or the error)', dataType: 'string', auto: true }],
    inputs: [{ key: 'fetch', label: 'Fetch now (any change asks for an early fetch, at most once a minute)', dataType: 'int', decimals: 0, min: 0, max: 1, auto: true }],
    wiring: ['No wiring: the server fetches the URL', 'Every device of this project gets the values'] },
  { type: 'webhook', label: 'Incoming webhook', short: 'Webhook', group: 'Internet', bus: 'cloud', icon: 'webhook',
    hint: 'A private URL other apps can call: set datastreams from their JSON, or send an SMS through a board with a GSM module',
    wiring: ['No wiring: other services call the URL', 'For SMS: a device of this project needs a GSM module (firmware 1.7 or newer)'] },

  /* ---------------- Custom ---------------- */
  { type: 'custom_uart', label: 'Custom serial (UART / RS485)', short: 'Serial', group: 'Custom', bus: 'uart', icon: 'terminal', hint: 'Any serial module: AT commands, text lines, raw bytes or Modbus RTU',
    baud: 9600, custom: true, console: true, events: 'lines it sends by itself',
    pins: [{ key: 'rx', label: 'RX (to module TX)' }, { key: 'tx', label: 'TX (to module RX)', drives: true }],
    commands: [{ cmd: 'send', label: 'Send a command', verb: 'Send to', arg: 'text', hint: 'Text like AT+CSQ, or hex bytes like FF 01 86, with {V2} values' }],
    wiring: ['Module TX → its RX pin', 'Module RX → its TX pin (5V modules: through a divider)', 'GND → GND', 'RS485: module DE+RE → its DE pin'] },
  { type: 'custom_i2c', label: 'Custom I2C device', short: 'I2C', group: 'Custom', bus: 'i2c', icon: 'code', hint: 'Any I2C chip: write registers, read numbers',
    addrs: [], custom: true, console: true,
    commands: [{ cmd: 'send', label: 'Write register', verb: 'Write to', arg: 'reg', hint: 'Register and hex bytes, with {V2} values' }], wiring: I2C_WIRING },
  { type: 'custom_spi', label: 'Custom SPI device', short: 'SPI', group: 'Custom', bus: 'spi', icon: 'code', hint: 'Any SPI chip: send bytes, read numbers',
    custom: true, console: true, pins: [{ key: 'cs', label: 'CS', drives: true }],
    commands: [{ cmd: 'send', label: 'Send bytes', verb: 'Send to', arg: 'text', hint: 'Hex bytes like 9F 00 00, with {V2} values' }], wiring: SPI_WIRING },
];

export const MODULE_GROUPS = ['Displays', 'Climate & air', 'Light & distance', 'Motion & position', 'Power & weight', 'Flow & counting', 'ID & input', 'Outputs', 'Motors & robots', 'Phone & storage', 'Camera', 'Wireless', 'Internet', 'Custom'];
export const GROUP_COLOR: Record<string, string> = {
  'Displays': '#60a5fa', 'Climate & air': '#f472b6', 'Light & distance': '#facc15', 'Motion & position': '#2dd4bf', 'Power & weight': '#fb923c',
  'Flow & counting': '#38bdf8', 'ID & input': '#c084fc', 'Outputs': '#4ade80', 'Motors & robots': '#fb7185', 'Phone & storage': '#f87171', 'Camera': '#a3e635', 'Wireless': '#a5b4fc', 'Internet': '#ff5b1f', 'Custom': '#e2e8f0',
};
const BY_TYPE = new Map(MODULES.map((d) => [d.type, d]));
const UNKNOWN: ModuleDef = { type: '?', label: 'Unknown module', short: '?', group: 'Custom', bus: 'pins', icon: 'alert', hint: 'Not known by this app version' };

export function moduleDef(type: string): ModuleDef { return BY_TYPE.get(type) ?? UNKNOWN; }
/** The module's definition with the parts that depend on its own settings (pins of the chosen motor driver…). */
export function moduleSpec(m: IoModule): ModuleDef {
  const d = moduleDef(m.type);
  return d.dyn ? { ...d, ...d.dyn(m) } : d;
}
/** Runs on the server (Web API, webhook): no pins, not sent to the board. */
export const isCloud = (m: IoModule | string) => moduleDef(typeof m === 'string' ? m : m.type).bus === 'cloud';
export function moduleColor(m: IoModule) { return GROUP_COLOR[moduleDef(m.type).group] ?? '#e2e8f0'; }
export function moduleName(m: IoModule) { return m.name?.trim() || moduleDef(m.type).short; }

/** Lines a display module can show (for the Logic tab's line picker). */
export function displayLines(m: IoModule): number {
  if (m.type === 'lcd') return String(m.opt?.['size'] ?? '16x2') === '20x4' ? 4 : 2;
  if (m.type === 'oled') return (Number(m.opt?.['h'] ?? 64) / 8) / (m.opt?.['big'] ? 2 : 1);
  return 1;
}
export function displayCols(m: IoModule): number {
  if (m.type === 'lcd') return String(m.opt?.['size'] ?? '16x2') === '20x4' ? 20 : 16;
  if (m.type === 'oled') return m.opt?.['big'] ? 10 : 21;
  if (m.type === 'tm1637') return 4;
  if (m.type === 'max7219') return m.opt?.['kind'] === 'digits' ? 8 : 64;
  return 160;
}

/** Every GPIO a module uses, with its role: its own pins plus the shared bus pins. */
export function moduleGpios(io: IoConfig, m: IoModule): { gpio: number; role: string; shared: boolean }[] {
  const d = moduleSpec(m);
  const out: { gpio: number; role: string; shared: boolean }[] = [];
  for (const p of d.pins ?? []) {
    const g = m.pins?.[p.key];
    if (g !== undefined && g >= 0) out.push({ gpio: g, role: p.label.split(' (')[0], shared: false });
  }
  if (m.type === 'custom_uart' && m.de !== undefined) out.push({ gpio: m.de, role: 'DE', shared: false });
  if (m.type === 'camera') for (const g of cameraBoard(m).gpios) out.push({ gpio: g, role: 'Camera', shared: false });
  if (d.bus === 'i2c' && io.i2c) out.push({ gpio: io.i2c.sda, role: 'SDA', shared: true }, { gpio: io.i2c.scl, role: 'SCL', shared: true });
  if (d.bus === 'spi' && io.spi) out.push({ gpio: io.spi.sck, role: 'SCK', shared: true }, { gpio: io.spi.miso, role: 'MISO', shared: true }, { gpio: io.spi.mosi, role: 'MOSI', shared: true });
  return out;
}

/** Next free module id: m1, m2… */
export function nextModuleId(mods: IoModule[]) {
  let n = 1;
  while (mods.some((m) => m.id === 'm' + n)) n++;
  return 'm' + n;
}

export const hex2 = (n: number) => '0x' + n.toString(16).toUpperCase().padStart(2, '0');
export const I2C_ANY = range(0x08, 0x77);
