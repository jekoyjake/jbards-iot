// Starts the JBards IoT MQTT broker.
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   required
//   MQTT_PORT=1883          plain MQTT (keep it on a private network, or set 0 to turn it off)
//   MQTTS_PORT=8883         MQTT over TLS, when TLS_CERT and TLS_KEY (file paths) are set
//   WS_PORT=8080            MQTT over WebSocket (path /mqtt), for browsers and Node-RED
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import { createClient } from '@supabase/supabase-js';
import { WebSocketServer, createWebSocketStream } from 'ws';
import { createBroker } from './broker.js';

const env = (k, d) => process.env[k] ?? d;
const url = env('SUPABASE_URL'), key = env('SUPABASE_SERVICE_ROLE_KEY');
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (see .env.example).');
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });
const { broker, close } = await createBroker({ db });

const servers = [];
const mqttPort = Number(env('MQTT_PORT', 1883));
if (mqttPort) servers.push(net.createServer(broker.handle).listen(mqttPort, () => console.log(`MQTT on :${mqttPort}`)));

const certFile = env('TLS_CERT'), keyFile = env('TLS_KEY');
if (certFile && keyFile) {
  const port = Number(env('MQTTS_PORT', 8883));
  servers.push(tls.createServer({ cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) }, broker.handle)
    .listen(port, () => console.log(`MQTT over TLS on :${port}`)));
}

const wsPort = Number(env('WS_PORT', 8080));
if (wsPort) {
  const web = http.createServer((req, res) => {
    res.writeHead(req.url === '/health' ? 200 : 404, { 'content-type': 'text/plain' }).end(req.url === '/health' ? 'ok' : 'MQTT over WebSocket: /mqtt');
  });
  const wss = new WebSocketServer({ server: web, path: '/mqtt', handleProtocols: (p) => (p.has('mqtt') ? 'mqtt' : false) });
  wss.on('connection', (ws) => broker.handle(createWebSocketStream(ws)));
  servers.push(web.listen(wsPort, () => console.log(`MQTT over WebSocket on :${wsPort}/mqtt`)));
}

const stop = async () => {
  for (const s of servers) s.close();
  await close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
