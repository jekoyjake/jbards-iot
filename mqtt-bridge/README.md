# JBards IoT MQTT broker

A small MQTT broker for JBards IoT. Boards and tools that speak MQTT (ESP32 with PubSubClient,
Tasmota, Node-RED, Home Assistant) log in with their **device id** and **board token**, and
their values show up in the app like any other board.

| Topic | Who sends | What |
|---|---|---|
| `jb/d/<id>/up/V0` | board | a value, like `23.5` |
| `jb/d/<id>/up` | board | several values: `{"V0": 23.5, "V1": 1}` |
| `jb/d/<id>/down/V1` | broker | values set in the app, by automations or the APIs (retained) |
| `jb/d/<id>/status` | board | `online` / `offline` (set `offline` as the last will) |

- User name: the device id (app → device → Info). Password: the board token.
- A board can only use its own topics. 120 messages a minute per board.
- Values count as messages on the owner's plan, like HTTP ones.

## Run it

Needs the database functions in `supabase/migrations/0015_mqtt.sql` (`supabase db push`).

```bash
cp .env.example .env      # fill in SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
docker compose up -d
```

Without Docker: `npm ci && npm start` (Node 20 or newer).

The service key can do anything in your database: keep `.env` on the server only.

## Ports

- `1883` plain MQTT. Use it only on a private network; on a public server use TLS.
- `8883` MQTT over TLS: put your certificate in `certs/` and set `TLS_CERT` / `TLS_KEY`.
- `8080` MQTT over WebSocket at `/mqtt`, for browsers. Put it behind your https proxy (wss://).

## Test

```bash
npm test
```
