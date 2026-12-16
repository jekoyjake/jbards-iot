import { useEffect, useMemo, useState } from 'react';

/* ---------------- How data flows: board ⇄ cloud ⇄ app ---------------- */
export function FlowDiagram() {
  const [step, setStep] = useState(0);
  useEffect(() => { const t = setInterval(() => setStep((s) => (s + 1) % 4), 1400); return () => clearInterval(t); }, []);
  const notes = [
    '🌡️ The board reads its sensor: 28.4 °C on V0',
    '☁️ It syncs with the cloud every 2 s (instantly when something changes)',
    '📱 Your dashboard updates live, on web and Android',
    '👆 You flip a switch: the board gets it on its next sync',
  ];
  return (
    <div className="flow">
      <div className="flow-row">
        <div className={`node ${step === 0 || step === 3 ? 'hot' : ''}`}><span>🔌</span>ESP32 board</div>
        <div className={`wire ${step === 1 ? 'go' : ''} ${step === 3 ? 'back' : ''}`}><i /></div>
        <div className={`node ${step === 1 ? 'hot' : ''}`}><span>☁️</span>JBards cloud</div>
        <div className={`wire ${step === 2 ? 'go' : ''} ${step === 3 ? 'back' : ''}`}><i /></div>
        <div className={`node ${step === 2 || step === 3 ? 'hot' : ''}`}><span>📱</span>Your dashboard</div>
      </div>
      <p className="flow-note">{notes[step]}</p>
    </div>
  );
}

/* ---------------- Pin playground ---------------- */
const PIN_USES = [
  { mode: 'Output', ex: 'Relay, LED, pump', color: '#ff5b1f' },
  { mode: 'Input', ex: 'Button, door switch, PIR', color: '#3d7bf7' },
  { mode: 'Analog', ex: 'Soil moisture, LDR, pot', color: '#34d399' },
  { mode: 'Dimmer (PWM)', ex: 'LED brightness, fan speed', color: '#fbbf24' },
  { mode: 'Servo', ex: 'SG90, MG996R (0–180°)', color: '#14b8a6' },
  { mode: 'DHT11 / DHT22', ex: 'Temperature + humidity', color: '#8e6cf0' },
];
const GPIOS = [4, 5, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33];

export function PinPlayground() {
  const [sel, setSel] = useState(25);
  const [uses, setUses] = useState<Record<number, number>>({ 4: 5, 26: 0 });
  const pick = (u: number) => setUses((m) => ({ ...m, [sel]: u }));
  const cur = uses[sel];
  return (
    <div className="play">
      <div className="board">
        <div className="chip">ESP32</div>
        <div className="pins">
          {GPIOS.map((g) => (
            <button key={g} className={`pin ${sel === g ? 'sel' : ''}`} style={{ ['--c' as string]: uses[g] !== undefined ? PIN_USES[uses[g]].color : undefined }} onClick={() => setSel(g)}>
              <i className={uses[g] !== undefined ? 'used' : ''} />GPIO {g}
            </button>
          ))}
        </div>
      </div>
      <div className="play-side">
        <div className="eyebrow">GPIO {sel}</div>
        <b>What's connected here?</b>
        <div className="uses">
          {PIN_USES.map((u, k) => (
            <button key={u.mode} className={cur === k ? 'on' : ''} style={{ ['--c' as string]: u.color }} onClick={() => pick(k)}>
              <b>{u.mode}</b><small>{u.ex}</small>
            </button>
          ))}
        </div>
        {cur !== undefined && (
          <p className="play-out">
            ✅ GPIO {sel} → <b style={{ color: PIN_USES[cur].color }}>{PIN_USES[cur].mode}</b>. The app makes a datastream for it, and your board picks this up on its next sync. No code, no flashing.
            <button className="link" onClick={() => setUses((m) => { const n = { ...m }; delete n[sel]; return n; })}>Clear</button>
          </p>
        )}
      </div>
    </div>
  );
}

/* ---------------- Logic rule builder ---------------- */
const WHEN = ['Temperature goes above', 'Button turns ON', 'Every', 'At a time', 'Board starts'];
const DO = ['Turn ON the fan', 'Turn OFF the pump', 'Toggle the light', 'Turn ON the buzzer for 3 s', 'Take a photo', 'Show a message on the LCD'];

export function RuleBuilder() {
  const [w, setW] = useState(0);
  const [d, setD] = useState(0);
  const [n, setN] = useState(30);
  const [cond, setCond] = useState(false);
  const whenText = w === 0 ? `Temperature goes above ${n} °C` : w === 2 ? `Every ${n} seconds` : w === 3 ? 'At 07:30' : WHEN[w];
  return (
    <div className="rule">
      <div className="rule-cols">
        <div>
          <div className="eyebrow">WHEN</div>
          {WHEN.map((x, k) => <button key={x} className={w === k ? 'on' : ''} onClick={() => setW(k)}>{x}</button>)}
          {(w === 0 || w === 2) && <input type="range" min={5} max={60} value={n} onChange={(e) => setN(+e.target.value)} aria-label="Number" />}
        </div>
        <div>
          <div className="eyebrow">ONLY IF</div>
          <button className={cond ? 'on' : ''} onClick={() => setCond(!cond)}>{cond ? '✓ ' : ''}It's daytime (6:00–18:00)</button>
        </div>
        <div>
          <div className="eyebrow">DO</div>
          {DO.map((x, k) => <button key={x} className={d === k ? 'on' : ''} onClick={() => setD(k)}>{x}</button>)}
        </div>
      </div>
      <div className="rule-out">
        <span className="pill when">When</span> {whenText}
        {cond && <> <span className="pill if">if</span> it's daytime</>}
        {' '}<span className="pill do">do</span> {DO[d].charAt(0).toLowerCase() + DO[d].slice(1)}.
        <small>Runs on the board itself, about 20 times a second, even with no internet. ⚡</small>
      </div>
    </div>
  );
}

/* ---------------- Widget gallery (live mini widgets) ---------------- */
export function WidgetGallery() {
  const [on, setOn] = useState(true);
  const [level, setLevel] = useState(64);
  const [temp, setTemp] = useState(27.4);
  const [mode, setMode] = useState(1);
  const [pressed, setPressed] = useState(false);
  useEffect(() => { const t = setInterval(() => setTemp((v) => Math.round((v + (Math.random() - 0.5) * 0.8) * 10) / 10), 1200); return () => clearInterval(t); }, []);
  const arc = Math.min(1, Math.max(0, (temp - 10) / 40));
  return (
    <div className="gallery">
      <div className="w">
        <h6>Switch</h6>
        <button className={`sw ${on ? 'on' : ''}`} onClick={() => setOn(!on)} aria-pressed={on}><i /></button>
        <span className={on ? 'lit' : ''}>{on ? 'ON' : 'OFF'}</span>
      </div>
      <div className="w">
        <h6>Gauge</h6>
        <svg viewBox="0 0 100 70" width="110">
          <path d="M10 60 A40 40 0 1 1 90 60" fill="none" stroke="#1e293b" strokeWidth="8" strokeLinecap="round" />
          <path d="M10 60 A40 40 0 1 1 90 60" fill="none" stroke={temp > 30 ? '#e5484d' : '#ff5b1f'} strokeWidth="8" strokeLinecap="round" pathLength={100} strokeDasharray={`${arc * 100} 100`} />
          <text x="50" y="52" textAnchor="middle" fill="currentColor" fontSize="16" fontWeight="800">{temp.toFixed(1)}</text>
        </svg>
        <span>°C, live</span>
      </div>
      <div className="w">
        <h6>Slider</h6>
        <b className="big">{level}%</b>
        <input type="range" value={level} onChange={(e) => setLevel(+e.target.value)} aria-label="Level" />
      </div>
      <div className="w">
        <h6>Segmented</h6>
        <div className="seg">{['Off', 'Auto', 'On'].map((l, k) => <button key={l} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{l}</button>)}</div>
        <span>sends {mode}</span>
      </div>
      <div className="w">
        <h6>Push button</h6>
        <button className={`push ${pressed ? 'down' : ''}`} onPointerDown={() => setPressed(true)} onPointerUp={() => setPressed(false)} onPointerLeave={() => setPressed(false)}>👆</button>
        <span>{pressed ? 'sends 1' : 'sends 0'}</span>
      </div>
      <div className="w">
        <h6>LED</h6>
        <i className={`led ${on ? 'on' : ''}`} />
        <span>follows the switch</span>
      </div>
    </div>
  );
}

/* ---------------- Module explorer ---------------- */
export const MODULES: { name: string; group: string; pro?: boolean; uno?: boolean }[] = [
  { name: 'LCD 16x2 / 20x4 (I2C)', group: 'Displays', uno: true }, { name: 'OLED 0.96" / 1.3" (I2C)', group: 'Displays', uno: true },
  { name: '4-digit display (TM1637)', group: 'Displays' }, { name: 'LED matrix / 8-digit (MAX7219)', group: 'Displays' },
  { name: 'BME280 / BMP280', group: 'Climate & air' }, { name: 'AHT10 / AHT20', group: 'Climate & air' }, { name: 'SHT30 / SHT31', group: 'Climate & air' },
  { name: 'MH-Z19 CO₂ sensor', group: 'Climate & air' }, { name: 'Thermocouple (MAX6675)', group: 'Climate & air' },
  { name: 'BH1750 light sensor', group: 'Light & distance' }, { name: 'HC-SR04 ultrasonic', group: 'Light & distance', uno: true },
  { name: 'MPU6050 motion', group: 'Motion & position' }, { name: 'GPS (NEO-6M / NEO-M8N)', group: 'Motion & position' }, { name: 'DS3231 real-time clock', group: 'Motion & position' },
  { name: 'INA219 current / power', group: 'Power & weight' }, { name: 'PZEM-004T energy meter', group: 'Power & weight' },
  { name: 'HX711 load cell (scale)', group: 'Power & weight' }, { name: 'ADS1115 analog inputs', group: 'Power & weight' },
  { name: 'Water flow meter (YF-S201)', group: 'Flow & counting' },
  { name: 'RFID reader (RC522)', group: 'ID & input' }, { name: 'Keypad 4x4 / 4x3', group: 'ID & input' },
  { name: 'IR receiver (VS1838B)', group: 'ID & input' }, { name: '433 MHz receiver', group: 'ID & input' },
  { name: 'RGB LED strip (WS2812)', group: 'Outputs' }, { name: 'Buzzer', group: 'Outputs', uno: true }, { name: 'MP3 player (DFPlayer Mini)', group: 'Outputs' },
  { name: 'IR transmitter', group: 'Outputs' }, { name: '433 MHz transmitter', group: 'Outputs' },
  { name: 'DC motors / robot wheels', group: 'Motors & robots', pro: true }, { name: 'Stepper motor (A4988, DRV8825, TMC2208, TB6600, DM556, DM542)', group: 'Motors & robots', pro: true },
  { name: 'SIM800L / SIM900 (GSM)', group: 'Phone & storage', pro: true }, { name: 'microSD card logger', group: 'Phone & storage' },
  { name: 'ESP-NOW (board to board)', group: 'Wireless', pro: true }, { name: 'LoRa (SX1276 / RA-02)', group: 'Wireless', pro: true }, { name: 'nRF24L01 2.4 GHz', group: 'Wireless', pro: true },
  { name: 'Camera (ESP32-CAM)', group: 'Camera' },
  { name: 'Web API (fetch a URL)', group: 'Internet' },
  { name: 'Incoming webhook', group: 'Internet', pro: true },
  { name: 'Custom serial (UART / RS485)', group: 'Custom', pro: true }, { name: 'Custom I2C device', group: 'Custom', pro: true }, { name: 'Custom SPI device', group: 'Custom', pro: true },
];

export function ModuleExplorer() {
  const [q, setQ] = useState('');
  const [g, setG] = useState('All');
  const groups = useMemo(() => ['All', ...new Set(MODULES.map((m) => m.group))], []);
  const list = MODULES.filter((m) => (g === 'All' || m.group === g) && m.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="explorer">
      <input className="search" placeholder={`Search ${MODULES.length} modules… try "temp" or "motor"`} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="chips">{groups.map((x) => <button key={x} className={g === x ? 'on' : ''} onClick={() => setG(x)}>{x}</button>)}</div>
      <div className="mod-grid">
        {list.map((m) => (
          <div key={m.name} className="mod">
            <b>{m.name}</b>
            <span>{m.group}</span>
            <div>{m.pro && <em className="tag pro">Pro</em>}{m.uno && <em className="tag new">UNO R4 too</em>}</div>
          </div>
        ))}
        {!list.length && <p className="muted">Nothing found. Use a Custom UART / I2C / SPI module for anything not listed!</p>}
      </div>
    </div>
  );
}

/* ---------------- Plan compare ---------------- */
export function PlanCompare() {
  const rows: [string, string, string][] = [
    ['Projects & devices', '✓', '✓'],
    ['Datastreams per project', '10', 'Unlimited'],
    ['Messages a month', '30,000', '1,000,000'],
    ['Dashboards, Logic, Automations', '✓', '✓'],
    ['Camera photos', '100 a day, kept 1 day', '2,000 a day, kept 30 days'],
    ['Motors, GSM, radios, custom modules', '—', '✓'],
    ['Web API modules per project', '2 (presets, every 15 min+)', '20 (any URL, every 1 min+)'],
    ['Incoming webhooks, SMS through your board', '—', '✓'],
    ['Share a device', '3 people', '25 people'],
    ['AI agent', '—', '10M tokens a day'],
  ];
  return (
    <div className="plans">
      <div className="plan-head"><span /><b>Free</b><b className="pro">Pro 👑</b></div>
      {rows.map(([a, f, p]) => (
        <div key={a} className="plan-row"><span>{a}</span><span className={f === '—' ? 'no' : ''}>{f}</span><span>{p}</span></div>
      ))}
    </div>
  );
}
