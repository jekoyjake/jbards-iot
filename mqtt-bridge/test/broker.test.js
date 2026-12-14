// Runs the broker against an in-memory stand-in for the database, with real MQTT clients.
import net from 'node:net';
import mqtt from 'mqtt';
import { createBroker, allowed, parseUp } from '../src/broker.js';

let failed = 0;
const expect = (label, cond, extra = '') => { if (!cond) failed++; console.log((cond ? 'ok   ' : 'FAIL ') + label + (cond ? '' : '  -> ' + JSON.stringify(extra))); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const A = 'aaaaaaaa-1111-4111-8111-111111111111', B = 'bbbbbbbb-2222-4222-8222-222222222222';
const tokens = { [A]: 'tokA', [B]: 'tokB' };
const calls = [];
let onChange = null;
const db = {
  rpc: async (name, args) => {
    calls.push([name, args]);
    if (name === 'jb_mqtt_auth') return { data: tokens[args.p_device] === args.p_token ? 'owner' : null, error: null };
    if (name === 'jb_mqtt_down') return { data: args.p_device === A ? [{ pin: 7, value: 'from app' }] : [], error: null };
    return { data: null, error: null };
  },
  channel: () => ({ on(_e, _f, fn) { onChange = fn; return this; }, subscribe() { return this; } }),
  removeChannel: async () => {},
};

// pure helpers
expect('allowed: own up', allowed(A, `jb/d/${A}/up/V1`, 'publish') && allowed(A, `jb/d/${A}/up`, 'publish'));
expect('allowed: not others', !allowed(A, `jb/d/${B}/up/V1`, 'publish') && !allowed(A, `jb/d/${B}/down/#`, 'subscribe'));
expect('allowed: no wildcards outside own down', !allowed(A, 'jb/d/#', 'subscribe') && !allowed(A, `jb/d/${A}/#`, 'subscribe') && !allowed(A, `jb/d/${A}/down/V1`, 'publish'));
expect('parseUp single', JSON.stringify(parseUp(`jb/d/${A}/up/V3`, Buffer.from(' 21.5 '))) === '{"V3":"21.5"}');
const pj = parseUp(`jb/d/${A}/up`, Buffer.from('{"V0":1,"2":true,"x":5,"V9":null}'));
expect('parseUp json', pj.V0 === '1' && pj.V2 === '1' && Object.keys(pj).length === 2, pj);
expect('parseUp bad', parseUp(`jb/d/${A}/up`, Buffer.from('nope')) === null && parseUp(`jb/d/${A}/up/V999`, Buffer.from('1')) === null);

const logs = [];
const { broker, online, close } = await createBroker({ db, log: (...a) => logs.push(a.join(' ')), seenEveryMs: 300, maxPerMinute: 5 });
const server = net.createServer(broker.handle).listen(0);
const port = server.address().port;
const connect = (username, password, opts = {}) => new Promise((res) => {
  const c = mqtt.connect(`mqtt://127.0.0.1:${port}`, { username, password, reconnectPeriod: 0, connectTimeout: 3000, ...opts });
  c.once('connect', () => res({ c, ok: true }));
  c.once('error', (e) => res({ c, ok: false, e }));
  c.once('close', () => res({ c, ok: false }));
});

let r = await connect(A, 'wrong'); expect('wrong token refused', !r.ok, r.e?.message); r.c.end(true);
r = await connect('not-a-uuid', 'x'); expect('bad user name refused', !r.ok); r.c.end(true);
const { c: a, ok } = await connect(A, 'tokA', { will: { topic: `jb/d/${A}/status`, payload: 'offline', qos: 1 } });
expect('device logs in', ok);
await sleep(150);
expect('marked online on connect', calls.some(([n, x]) => n === 'jb_mqtt_seen' && x.p_devices[0] === A) && online.has(A));

// retained down value from the app arrives on subscribe
const got = [];
a.on('message', (t, p) => got.push([t, p.toString()]));
await new Promise((res) => a.subscribe(`jb/d/${A}/down/#`, { qos: 1 }, (e, g) => { expect('subscribe own down', !e && g[0].qos !== 128, g); res(); }));
await sleep(200);
expect('gets value set while away', got.some(([t, v]) => t === `jb/d/${A}/down/V7` && v === 'from app'), got);

await new Promise((res) => a.subscribe(`jb/d/${B}/down/#`, () => res()));
onChange({ new: { device_id: B, pin: 1, value: 'secret', source: 'app' } });
await sleep(150);
expect("can't read another board's values", !got.some(([t]) => t.includes(B)) && a.connected, got);

// publish values
a.publish(`jb/d/${A}/up/V0`, '23.5', { qos: 1 });
a.publish(`jb/d/${A}/up`, JSON.stringify({ V1: 1, V2: 'on' }), { qos: 1 });
await sleep(200);
const ups = calls.filter(([n]) => n === 'jb_mqtt_up');
expect('values saved with the device id', ups.length === 2 && ups[0][1].p_device === A && ups[0][1].p_values.V0 === '23.5' && ups[1][1].p_values.V2 === 'on', ups);
calls.length = 0;
a.publish(`jb/d/${B}/up/V0`, '1', { qos: 1 });
await sleep(150);
expect("can't write another board's values", !calls.some(([n]) => n === 'jb_mqtt_up'));
// MQTT 3.1.1 brokers drop the connection on a refused publish; reconnect.
const { c: a2 } = await connect(A, 'tokA');
a2.on('message', (t, p) => got.push([t, p.toString()]));
await new Promise((res) => a2.subscribe(`jb/d/${A}/down/+`, { qos: 1 }, res));

// app changes something → down message
got.length = 0;
onChange({ new: { device_id: A, pin: 4, value: '1', source: 'app' } });
onChange({ new: { device_id: A, pin: 5, value: '9', source: 'mqtt' } });
onChange({ new: { device_id: A, pin: 6, value: '9', source: 'device' } });
await sleep(200);
expect('app change published to the board', got.some(([t, v]) => t === `jb/d/${A}/down/V4` && v === '1'), got);
expect('no echo of the board\'s own values', !got.some(([t]) => t.endsWith('/V5') || t.endsWith('/V6')), got);

// keep-alive "seen" timer
calls.length = 0;
await sleep(400);
expect('still connected boards stay online', calls.some(([n, x]) => n === 'jb_mqtt_seen' && x.p_devices.includes(A)));

// rate limit (5 a minute in this test)
calls.length = 0;
for (let i = 0; i < 8; i++) a2.publish(`jb/d/${A}/up/V0`, String(i), { qos: 0 });
await sleep(300);
expect('rate limit', calls.filter(([n]) => n === 'jb_mqtt_up').length <= 5, calls.length);

// disconnect → offline
a.end(true); a2.end(true);
await sleep(200);
const { c: a3 } = await connect(A, 'tokA');
await sleep(100);
calls.length = 0;
a3.end(true);
await sleep(300);
expect('offline when the last connection closes', calls.some(([n, x]) => n === 'jb_mqtt_offline' && x.p_device === A) && !online.has(A), calls);

server.close();
await close();
console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED');
process.exit(failed ? 1 : 0);
