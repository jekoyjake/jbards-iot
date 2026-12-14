// JBards IoT MQTT broker: Aedes + the Supabase database.
//
// A board logs in with username = its device id and password = its board token.
//   publish   jb/d/<id>/up/V0        "23.5"                 a value
//   publish   jb/d/<id>/up           {"V0": 23.5, "V1": 1}  several values
//   publish   jb/d/<id>/status       "online" / "offline"   (set "offline" as the last will)
//   subscribe jb/d/<id>/down/#       values the app, automations and APIs set (retained)
// A board can only use its own topics. Values it sends are saved with source "mqtt";
// values set anywhere else are published to jb/d/<id>/down/V<pin>.
import { Aedes } from 'aedes';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PIN = /^[Vv]?(\d{1,3})$/;
const pinOf = (s) => { const m = String(s).match(PIN); const n = m ? Number(m[1]) : NaN; return n >= 0 && n <= 255 ? n : null; };
const SOURCES_DOWN = new Set(['app', 'automation', 'web', 'hook', 'api', 'sim']);

/** Which topics a board may use. */
export function allowed(deviceId, topic, action) {
  const base = `jb/d/${deviceId}/`;
  if (!topic.startsWith(base)) return false;
  const rest = topic.slice(base.length);
  if (action === 'publish') return rest === 'up' || rest === 'status' || /^up\/[Vv]?\d{1,3}$/.test(rest);
  return rest === 'down/#' || rest === 'down/+' || /^down\/[Vv]?\d{1,3}$/.test(rest);
}

/** Values in a publish: {"V0": "23.5"} (null = not understood). */
export function parseUp(topic, payload) {
  const parts = topic.split('/');
  const text = payload.toString('utf8').trim();
  if (parts.length === 5) {
    const pin = pinOf(parts[4]);
    if (pin === null || text.length > 1024) return null;
    return { ['V' + pin]: text };
  }
  let obj;
  try { obj = JSON.parse(text); } catch { return null; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const out = {};
  for (const [k, v] of Object.entries(obj).slice(0, 64)) {
    const pin = pinOf(k);
    if (pin === null || v === null || v === undefined) continue;
    out['V' + pin] = (typeof v === 'boolean' ? (v ? '1' : '0') : typeof v === 'object' ? JSON.stringify(v) : String(v)).slice(0, 1024);
  }
  return Object.keys(out).length ? out : null;
}

/**
 * @param {{ db: any, log?: (…a: unknown[]) => void, seenEveryMs?: number, maxPerMinute?: number }} opts
 *   db: a supabase-js client with the service key (or a stand-in with .rpc and .channel).
 */
export async function createBroker({ db, log = console.log, seenEveryMs = 30_000, maxPerMinute = 120 }) {
  const broker = await Aedes.createBroker({ concurrency: 200, heartbeatInterval: 30_000 });
  /** device id → number of open connections */
  const online = new Map();
  /** device id → publish times in the last minute */
  const rate = new Map();

  broker.authenticate = (client, username, password, done) => {
    const id = String(username ?? '');
    const token = password ? password.toString('utf8') : '';
    const deny = (msg) => { const e = new Error(msg); e.returnCode = 4; done(e, false); };
    if (!UUID.test(id) || !token || token.length > 200) return deny('Bad user name or password');
    db.rpc('jb_mqtt_auth', { p_device: id, p_token: token }).then(({ data, error }) => {
      if (error) { log('auth error', error.message); const e = new Error('Server error'); e.returnCode = 3; return done(e, false); }
      if (!data) return deny('Bad user name or password');
      client.jbDevice = id.toLowerCase();
      done(null, true);
    }, (e) => { log('auth failed', e?.message); const er = new Error('Server error'); er.returnCode = 3; done(er, false); });
  };

  broker.authorizePublish = (client, packet, cb) => {
    if (!client) return cb(null);                         // the broker itself (down messages)
    const id = client.jbDevice;
    if (!id || !allowed(id, packet.topic, 'publish')) return cb(new Error('Not your topic'));
    if (packet.topic.endsWith('/status')) {
      const s = packet.payload.toString().trim().toLowerCase();
      if (s === 'offline') db.rpc('jb_mqtt_offline', { p_device: id }).then(() => {}, () => {});
      else if (s === 'online') db.rpc('jb_mqtt_seen', { p_devices: [id] }).then(() => {}, () => {});
      return cb(null);
    }
    const now = Date.now(), hits = (rate.get(id) ?? []).filter((t) => t > now - 60_000);
    hits.push(now);
    rate.set(id, hits);
    if (hits.length > maxPerMinute) return cb(new Error('Too many messages'));
    const values = parseUp(packet.topic, packet.payload);
    if (!values) return cb(new Error('Send a value, or JSON like {"V0": 1}'));
    db.rpc('jb_mqtt_up', { p_device: id, p_values: values }).then(({ error }) => {
      if (error) log('up error', id, error.message);
    }, (e) => log('up failed', id, e?.message));
    packet.retain = false;                                // up messages are not kept on the broker
    cb(null);
  };

  broker.authorizeSubscribe = (client, sub, cb) => {
    const id = client.jbDevice;
    if (!id || !allowed(id, sub.topic, 'subscribe')) return cb(null, null);   // refused (SUBACK 0x80), stays connected
    cb(null, sub);
  };

  /** Values set elsewhere → retained down messages. */
  const down = (deviceId, pin, value) => new Promise((res) => broker.publish({
    topic: `jb/d/${deviceId}/down/V${pin}`, payload: Buffer.from(String(value ?? '')), qos: 1, retain: true, cmd: 'publish', dup: false,
  }, () => res()));

  broker.on('client', (client) => {
    const id = client.jbDevice;
    if (!id) return;
    online.set(id, (online.get(id) ?? 0) + 1);
    db.rpc('jb_mqtt_seen', { p_devices: [id] }).then(() => {}, () => {});
    // What the app set while the board was away.
    db.rpc('jb_mqtt_down', { p_device: id }).then(async ({ data }) => {
      for (const r of data ?? []) await down(id, r.pin, r.value);
    }, () => {});
  });
  broker.on('clientDisconnect', (client) => {
    const id = client.jbDevice;
    if (!id) return;
    const n = (online.get(id) ?? 1) - 1;
    if (n > 0) { online.set(id, n); return; }
    online.delete(id);
    rate.delete(id);
    db.rpc('jb_mqtt_offline', { p_device: id }).then(() => {}, () => {});
  });

  const channel = db.channel('jb-mqtt-down')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'device_state' }, (msg) => {
      const r = msg.new;
      if (!r || !SOURCES_DOWN.has(r.source)) return;
      down(r.device_id, r.pin, r.value);
    })
    .subscribe((status) => log('realtime', status));

  const timer = setInterval(() => {
    if (online.size) db.rpc('jb_mqtt_seen', { p_devices: [...online.keys()] }).then(() => {}, () => {});
  }, seenEveryMs);
  timer.unref?.();

  return {
    broker, online, down,
    async close() {
      clearInterval(timer);
      try { await db.removeChannel?.(channel); } catch { /* closing */ }
      await new Promise((r) => broker.close(r));
    },
  };
}
