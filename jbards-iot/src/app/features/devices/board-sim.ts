import type { BoardRule, CompareOp, IoConfig, IoModule, RuleAction } from '../../core/models';

/**
 * The board's own brain, in the browser: Logic rules and the drive module's "Avoid obstacles",
 * written to behave like the universal firmware (JBardsUniversal.ino rule engine, JBUMotors.h).
 * The simulator feeds it sensor values and what the app sets; it answers with the values the
 * board itself would change (rules, timers, modules), which the simulator reports to the server.
 */

export type SimSrc = 'app' | 'sensor' | 'rule' | 'timer' | 'module';
export interface SimHooks {
  /** The board changed a value itself (rule, pulse timer, module): show it and report it. */
  set(v: number, text: string, src: SimSrc): void;
  /** A line for the traffic log ("rule "Too close": V2 changed to 12"). */
  log(text: string): void;
}

export interface DriveView {
  name: string;
  status: string;
  auto: boolean;
  y: number; x: number; r: number;
  wheels: { label: string; pct: number }[];
}

const MAX_DEPTH = 4;
const MAX_RUNNERS = 8;

function compare(a: number, op: CompareOp, b: number) {
  switch (op) {
    case '>': return a > b;
    case '>=': return a >= b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '!=': return Math.abs(a - b) > 0.0001;
    default: return Math.abs(a - b) <= 0.0001;
  }
}
export function parseVal(s: string): number {
  const t = s.trim().toLowerCase();
  if (t === 'true' || t === 'on') return 1;
  if (t === 'false' || t === 'off') return 0;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}
export function fmtNum(x: number) {
  if (Math.abs(x - Math.round(x)) < 0.005) return String(Math.round(x));
  return x.toFixed(2).replace(/0+$/, '');
}
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/* ------------------------------------------------------------------ */
/*  Drive module (DC motors / robot wheels) with "Avoid obstacles"    */
/* ------------------------------------------------------------------ */

type AState = 'cruise' | 'turn' | 'backup' | 'stuck' | 'blind';
const DIRS = ['f', 'fl', 'fr', 'l', 'r', 'b'] as const;
const WHEELS: Record<string, string[]> = {
  single: ['Motor'], diff2: ['Left', 'Right'],
  tank4: ['Front left', 'Front right', 'Rear left', 'Rear right'],
  mecanum: ['Front left', 'Front right', 'Rear left', 'Rear right'],
};

class SimDrive {
  readonly name: string;
  private readonly layout: string;
  private readonly single: boolean;
  private readonly mecanum: boolean;
  private readonly tank: boolean;
  private readonly top: number;
  private readonly stopCm: number;
  private readonly slowCm: number;
  private readonly cruise: number;
  private readonly turnSp: number;
  private readonly sens: { v: number; dir: number }[];
  readonly inputs: Record<string, number>;   // key → datastream
  private readonly statusV: number | undefined;
  private readonly modeV: number | undefined;

  y = 0; x = 0; r = 0;
  auto = false;
  status = 'stopped';
  private ast: AState = 'cruise';
  private turnDir = 1;
  private tries = 0;
  private stateAt = 0;
  private lastSeen = 0;

  constructor(m: IoModule, private readonly board: BoardSim) {
    const o = m.opt ?? {};
    const num = (k: string, def: number) => (typeof o[k] === 'number' ? (o[k] as number) : Number(o[k] ?? def) || def);
    this.name = m.name?.trim() || 'Drive';
    this.layout = String(o['layout'] ?? 'diff2');
    this.single = this.layout === 'single';
    this.mecanum = this.layout === 'mecanum';
    this.tank = this.layout === 'tank4';
    this.top = clamp(num('top', 100), 10, 100);
    this.stopCm = clamp(num('stop', 20), 5, 200);
    this.slowCm = Math.max(this.stopCm + 5, clamp(num('slow', 45), 10, 400));
    this.cruise = clamp(num('cruise', 60), 10, 100);
    this.turnSp = clamp(num('turn', 55), 10, 100);
    this.sens = (m.sens ?? []).slice(0, 8).map((s) => ({ v: s.v, dir: Math.max(0, DIRS.indexOf(s.dir)) }));
    this.inputs = { ...(m.in ?? {}) };
    this.statusV = m.out?.['state'];
    this.modeV = m.in?.['mode'];
  }

  get hasSensors() { return this.sens.length > 0; }

  private setStatus(s: string, announce = true) {
    if (this.status === s) return;
    this.status = s;
    if (this.statusV !== undefined) this.board.moduleSet(this.statusV, s);
    if (announce) this.board.moduleSaid(this, s);
  }
  private drive(y: number, x: number, r: number) {
    this.y = clamp(y, -100, 100); this.x = clamp(x, -100, 100); this.r = clamp(r, -100, 100);
  }
  private setAuto(on: boolean, now: number, why?: string) {
    if (on === this.auto) return;
    this.auto = on;
    this.drive(0, 0, 0);
    this.ast = 'cruise'; this.tries = 0; this.stateAt = this.lastSeen = now;
    if (on) this.setStatus(this.sens.length ? 'avoid: on' : 'avoid: no distance sensors set');
    else {
      this.setStatus(why ?? 'avoid: off');
      if (why && this.modeV !== undefined) this.board.moduleSet(this.modeV, '0');   // show it on the app's switch
    }
  }

  onInput(key: string, value: number, now: number) {
    const v = clamp(value, -100, 100);
    if (key === 'mode') { this.setAuto(v >= 0.5, now); return; }
    let { y, x, r } = this;
    if (key === 'y') y = v; else if (key === 'x') x = v; else if (key === 'r') r = v; else return;
    if (this.auto && Math.abs(v) > 0.5) this.setAuto(false, now, 'avoid: off, driving by hand');
    if (this.auto) return;
    this.drive(y, x, r);
    this.setStatus(Math.abs(y) + Math.abs(x) + Math.abs(r) < 1 ? 'stopped' : 'driving by hand', false);
  }

  command(cmd: string, x: number, now: number) {
    const s = x > 0 ? clamp(x, 0, 100) : 60;
    if (cmd === 'auto') { this.setAuto(x >= 0.5, now); return; }
    if (cmd === 'stop') { this.setAuto(false, now); this.drive(0, 0, 0); this.setStatus('stopped'); return; }
    if ((cmd === 'sleft' || cmd === 'sright') && !this.mecanum) { this.board.hooks.log(`${this.name}: sliding sideways needs mecanum wheels`); return; }
    if ((cmd === 'left' || cmd === 'right') && this.single) { this.board.hooks.log(`${this.name}: a single motor can't turn`); return; }
    const moves: Record<string, [number, number, number]> = {
      fwd: [s, 0, 0], back: [-s, 0, 0], left: [0, 0, -s], right: [0, 0, s], sleft: [0, -s, 0], sright: [0, s, 0],
    };
    const mv = moves[cmd];
    if (!mv) return;
    this.setAuto(false, now);
    this.drive(...mv);
    this.setStatus(`${cmd} ${Math.round(s)}%`);
  }

  tick(now: number) {
    if (!this.auto) return;
    const d = [9999, 9999, 9999, 9999, 9999, 9999];
    let any = false;
    for (const s of this.sens) {
      const cm = this.board.value(s.v);
      if (cm === undefined || !(cm > 0)) continue;
      any = true;
      d[s.dir] = Math.min(d[s.dir], cm);
    }
    if (any) this.lastSeen = now;
    if (!any && now - this.lastSeen > 800) {
      if (this.ast !== 'blind') { this.ast = 'blind'; this.drive(0, 0, 0); this.setStatus('avoid: no distance readings, stopped'); }
      return;
    }
    if (this.ast === 'blind') { if (!any) return; this.ast = 'cruise'; this.tries = 0; this.stateAt = now; }
    const front = Math.min(d[0], d[1], d[2]);
    const left = Math.min(d[3], d[1]), right = Math.min(d[4], d[2]);
    const back = d[5];
    const inState = now - this.stateAt;
    const go = (s: AState, st: string) => { this.ast = s; this.stateAt = now; this.setStatus(st); };
    const turnText = () => (this.turnDir > 0 ? 'avoid: turning right' : 'avoid: turning left');

    switch (this.ast) {
      case 'cruise': {
        if (front < this.stopCm) {
          if (left < this.stopCm && right < this.stopCm) {
            go(back < this.stopCm ? 'stuck' : 'backup', back < this.stopCm ? 'avoid: boxed in, stopped' : 'avoid: backing up');
            break;
          }
          if (left < 9999 || right < 9999) this.turnDir = left >= right ? -1 : 1;   // the side with more room
          go('turn', turnText());
          break;
        }
        let sp = this.cruise;
        if (front < this.slowCm) sp = this.cruise * Math.max(0.35, (front - this.stopCm) / Math.max(1, this.slowCm - this.stopCm));
        let steer = 0;
        if (left < this.stopCm && right >= this.stopCm) steer = 1;
        else if (right < this.stopCm && left >= this.stopCm) steer = -1;
        if (this.mecanum) this.drive(sp, steer * this.turnSp * 0.7, 0);
        else this.drive(sp, 0, steer * this.turnSp * 0.6);
        if (steer) this.setStatus(steer > 0 ? 'avoid: keeping off the left' : 'avoid: keeping off the right', false);
        else this.setStatus(front < this.slowCm ? 'avoid: slowing down' : 'avoid: driving', false);
        this.tries = 0;
        break;
      }
      case 'turn':
        this.drive(0, 0, this.turnDir * this.turnSp);
        if (front > this.slowCm && inState > 200) go('cruise', 'avoid: driving');
        else if (inState > 4000) {
          this.turnDir = -this.turnDir;
          if (++this.tries >= 3) go('stuck', 'avoid: stuck, stopped');
          else go(back < this.stopCm ? 'turn' : 'backup', 'avoid: backing up');
        }
        break;
      case 'backup':
        this.drive(-this.turnSp, 0, 0);
        if (back < this.stopCm * 0.6 || inState > 700) go('turn', turnText());
        break;
      case 'stuck':
        this.drive(0, 0, 0);
        if (inState > 2000 && front > this.slowCm) { this.tries = 0; go('cruise', 'avoid: driving'); }
        break;
    }
  }

  view(): DriveView {
    const { y, x, r } = this;
    let w: number[];
    if (this.single) w = [y];
    else if (this.mecanum) w = [y + x + r, y - x - r, y - x + r, y + x - r];
    else if (this.tank) w = [y + r, y - r, y + r, y - r];
    else w = [y + r, y - r];
    const big = Math.max(0, ...w.map(Math.abs));
    const k = (big > 100 ? 100 / big : 1) * this.top / 100;
    const labels = WHEELS[this.layout] ?? WHEELS['diff2'];
    return {
      name: this.name, status: this.status, auto: this.auto, y, x, r,
      wheels: w.map((p, i) => ({ label: labels[i] ?? `Wheel ${i + 1}`, pct: Math.round(p * k) })),
    };
  }
}

/* ------------------------------------------------------------------ */
/*  The board: values, Logic rules, timers                            */
/* ------------------------------------------------------------------ */

interface Runner { rule: number; next: number; at: number }

export class BoardSim {
  private readonly vals = new Map<number, number>();
  private readonly rules: (BoardRule & { nextAt: number; lastDay: number })[];
  private readonly runners: Runner[] = [];
  private readonly timers = new Map<number, number>();   // pulse: datastream → when it goes back to 0
  private readonly onOff = new Set<number>();             // digital output pins: only 0 or 1
  private readonly mods: IoModule[];
  private readonly drives: { id: string; d: SimDrive }[] = [];
  private depth = 0;
  private lastClock = 0;

  constructor(io: IoConfig, readonly hooks: SimHooks, private readonly tz = io.tz ?? 0, private readonly clock = () => Date.now()) {
    const now = clock();
    this.rules = (io.rules ?? []).filter((r) => r.on !== false && r.when).map((r) => ({
      ...r, nextAt: now + this.everyMs(r), lastDay: -1,
    }));
    for (const p of io.pins ?? []) if (p.mode === 'out') this.onOff.add(p.v);
    this.mods = (io.modules ?? []).filter((m) => m.type !== 'webapi' && m.type !== 'webhook');
    for (const m of this.mods) if (m.type === 'drive') this.drives.push({ id: m.id, d: new SimDrive(m, this) });
  }

  /** What runs here, for the simulator's header. */
  get summary() { return { rules: this.rules.length, drives: this.drives.length, avoid: this.drives.some((x) => x.d.hasSensors) }; }
  /** Modules the simulator only logs (displays, GSM, MP3…). */
  get otherModules() { return this.mods.filter((m) => m.type !== 'drive').map((m) => m.name?.trim() || m.type); }
  drivesView(): DriveView[] { return this.drives.map((x) => x.d.view()); }
  value(v: number) { return this.vals.get(v); }

  /** The board is starting: remembers current values without firing rules, then runs "When the board starts". */
  start(initial: Record<number, string>) {
    for (const [k, t] of Object.entries(initial)) {
      const n = parseVal(t);
      if (!Number.isNaN(n)) this.vals.set(Number(k), n);
    }
    this.rules.forEach((r, i) => { if (r.when?.type === 'boot') this.fire(i, 'board started'); });
  }

  /** A value from outside: a sensor reading, or what the app / an automation set. */
  input(v: number, text: string, src: 'app' | 'sensor') { this.setV(v, text, src); }

  /** Called about every 100 ms: pulses, waits, "every" and "at time" rules, avoid obstacles. */
  tick() {
    const now = this.clock();
    for (const [v, at] of [...this.timers]) {
      if (now >= at) { this.timers.delete(v); this.setV(v, '0', 'timer'); }
    }
    for (const run of [...this.runners]) {
      if (now >= run.at) {
        this.runners.splice(this.runners.indexOf(run), 1);
        this.depth++;
        this.runActions(run.rule, run.next);
        this.depth--;
      }
    }
    this.rules.forEach((r, i) => {
      if (r.when?.type === 'every' && now >= r.nextAt) { r.nextAt = now + this.everyMs(r); this.fire(i, 'timer'); }
    });
    if (now - this.lastClock >= 1000) { this.lastClock = now; this.clockRules(now); }
    for (const x of this.drives) x.d.tick(now);
  }

  /* ---------- used by modules ---------- */
  moduleSet(v: number, text: string) { this.setV(v, text, 'module'); }
  moduleSaid(d: SimDrive, text: string) {
    const id = this.drives.find((x) => x.d === d)?.id;
    this.hooks.log(`${d.name}: ${text}`);
    if (!id) return;
    this.rules.forEach((r, i) => {
      if (r.when?.type !== 'msg' || r.when.m !== id) return;
      if (!text.toLowerCase().includes((r.when.text ?? '').toLowerCase())) return;
      this.fire(i, `${d.name} says "${text.slice(0, 50)}"`);
    });
  }

  /* ---------- internals ---------- */
  private everyMs(r: BoardRule) { return clamp(r.when?.secs ?? 60, 0.1, 86400) * 1000; }

  private setV(v: number, text: string, src: SimSrc) {
    let n = parseVal(text);
    if (!Number.isNaN(n) && this.onOff.has(v)) n = n >= 0.5 ? 1 : 0;
    const out = Number.isNaN(n) ? text : this.onOff.has(v) ? String(n) : text;
    if (src !== 'app' && src !== 'sensor') this.hooks.set(v, out, src);   // the board reports what it changed itself
    if (Number.isNaN(n)) return;                                        // text values: shown, no rules
    const had = this.vals.has(v);
    const old = this.vals.get(v) ?? 0;
    this.vals.set(v, n);
    if (had && Math.abs(old - n) <= 0.0001) return;
    const now = this.clock();
    for (const x of this.drives) {
      for (const [key, dv] of Object.entries(x.d.inputs)) if (dv === v) x.d.onInput(key, n, now);
    }
    this.onValueChanged(v, had, old, n);
  }

  private onValueChanged(v: number, had: boolean, old: number, now: number) {
    this.rules.forEach((r, i) => {
      const w = r.when!;
      if (w.v !== v) return;
      const x = w.x ?? 0;
      let go = false;
      switch (w.type) {
        case 'on': go = had && old < 0.5 && now >= 0.5; break;
        case 'off': go = had && old >= 0.5 && now < 0.5; break;
        case 'change': go = had; break;
        case 'above': go = now > x && (!had || old <= x); break;
        case 'below': go = now < x && (!had || old >= x); break;
      }
      if (go) this.fire(i, `V${v} changed to ${fmtNum(now)}`);
    });
  }

  private clockRules(now: number) {
    const t = new Date(now + this.tz * 60000);
    const minute = t.getUTCHours() * 60 + t.getUTCMinutes();
    const day = Math.floor((now + this.tz * 60000) / 86400000);
    this.rules.forEach((r, i) => {
      const w = r.when!;
      if (w.type !== 'time' || !w.at || r.lastDay === day) return;
      const [h, m] = w.at.split(':').map(Number);
      if (h * 60 + (m || 0) !== minute) return;
      if (w.days?.length && !w.days.includes(t.getUTCDay())) return;
      r.lastDay = day;
      this.fire(i, 'scheduled time');
    });
  }

  private conditionsHold(r: BoardRule) {
    return (r.if ?? []).every((c) => {
      const v = this.vals.get(c.v);
      return v !== undefined && compare(v, c.op, c.x);
    });
  }

  private fire(ri: number, why: string) {
    const r = this.rules[ri];
    if (!this.conditionsHold(r)) return;
    if (this.depth > MAX_DEPTH) { this.hooks.log(`rule "${r.name}" skipped: rules are triggering each other in a loop`); return; }
    for (let k = this.runners.length - 1; k >= 0; k--) if (this.runners[k].rule === ri) this.runners.splice(k, 1);   // restart, don't stack up
    if (why !== 'timer') this.hooks.log(`rule "${r.name}": ${why}`);   // "every N s" rules would flood the log
    this.depth++;
    this.runActions(ri, 0);
    this.depth--;
  }

  private fill(text: string) {
    return text.replace(/\{[Vv](\d{1,3})\}/g, (_, d) => {
      const v = this.vals.get(Number(d));
      return v === undefined ? '--' : fmtNum(v);
    });
  }

  private runActions(ri: number, from: number) {
    const r = this.rules[ri];
    const now = this.clock();
    for (let i = from; i < r.do.length; i++) {
      const a: RuleAction = r.do[i];
      switch (a.type) {
        case 'set':
          if (a.v !== undefined) this.setV(a.v, fmtNum(a.x ?? 0), 'rule');
          break;
        case 'toggle':
          if (a.v !== undefined) this.setV(a.v, (this.vals.get(a.v) ?? 0) >= 0.5 ? '0' : '1', 'rule');
          break;
        case 'pulse':
          if (a.v === undefined) break;
          this.setV(a.v, fmtNum(a.x ?? 1), 'rule');
          this.timers.set(a.v, now + clamp(a.secs ?? 1, 0.05, 86400) * 1000);   // press again = restart the countdown
          break;
        case 'cmd': {
          const drive = this.drives.find((x) => x.id === a.m);
          if (drive) { drive.d.command(a.cmd ?? '', a.x ?? 0, now); break; }
          const m = this.mods.find((x) => x.id === a.m);
          const name = m?.name?.trim() || m?.type || 'module';
          const text = a.text ? ` "${this.fill(a.text)}"` : '';
          const to = a.to ? ` to ${a.to}` : '';
          this.hooks.log(`${name}: ${a.cmd ?? ''}${to}${text} (not run in the simulator)`);
          break;
        }
        case 'wait':
          if (this.runners.length >= MAX_RUNNERS) { this.hooks.log(`rule "${r.name}": too many waits at once, the rest of this rule was skipped`); return; }
          this.runners.push({ rule: ri, next: i + 1, at: now + clamp(a.secs ?? 1, 0.05, 86400) * 1000 });
          return;   // the rest runs when the wait is over
      }
    }
  }
}
