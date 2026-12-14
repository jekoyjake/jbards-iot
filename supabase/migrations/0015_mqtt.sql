-- =====================================================================
-- MQTT: functions for the JBards MQTT broker (mqtt-bridge/), which logs in with
-- the service key. A board connects with username = device id, password = board token.
--   jb/d/<id>/up/V0   board → server (a value)      jb/d/<id>/up   {"V0": 1, "V1": "x"}
--   jb/d/<id>/down/V1 server → board (retained)     jb/d/<id>/status  online / offline
-- Safe to run more than once.
-- =====================================================================

/** Is this the device's token? Returns the device's owner, or null. */
create or replace function public.jb_mqtt_auth(p_device uuid, p_token text)
returns uuid language sql stable security definer set search_path = public as $$
  select owner_id from devices where id = p_device and auth_token = p_token
$$;

/** Values from an MQTT board: like device_sync, with source 'mqtt'. */
create or replace function public.jb_mqtt_up(p_device uuid, p_values jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare
  d     public.devices;
  kv    record;
  v_pin int;
  v_n   int := 0;
  v_rows int;
begin
  select * into d from devices where id = p_device;
  if not found then return 0; end if;
  update devices set status = 'online', last_seen_at = now() where id = d.id;
  if d.status = 'offline' then perform fire_status_automations(d.id, 'online'); end if;
  for kv in select key, value from jsonb_each_text(coalesce(p_values, '{}'::jsonb)) loop
    v_pin := case when kv.key ~ '^[Vv]?[0-9]{1,3}$' then regexp_replace(kv.key, '^[Vv]', '')::int end;
    continue when v_pin is null or v_pin not between 0 and 255;
    insert into device_state (device_id, pin, value, source, updated_at)
    values (d.id, v_pin, left(kv.value, 1024), 'mqtt', now())
    on conflict (device_id, pin) do update
      set value = excluded.value, source = 'mqtt', updated_at = now()
      where device_state.value is distinct from excluded.value;
    get diagnostics v_rows = row_count;
    v_n := v_n + v_rows;
  end loop;
  return v_n;
end $$;

/** Boards still connected to the broker (called every 30 s, so they stay online). */
create or replace function public.jb_mqtt_seen(p_devices uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select id from devices where id = any(p_devices) and status = 'offline' loop
    perform fire_status_automations(r.id, 'online');
  end loop;
  update devices set last_seen_at = now(), status = 'online' where id = any(p_devices);
end $$;

/** A board said goodbye (or its connection dropped). */
create or replace function public.jb_mqtt_offline(p_device uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update devices set status = 'offline' where id = p_device and status = 'online';
  if found then perform fire_status_automations(p_device, 'offline'); end if;
end $$;

/** Values the app, automations and other sources set for a board (sent when it connects). */
create or replace function public.jb_mqtt_down(p_device uuid)
returns table (pin smallint, value text)
language sql stable security definer set search_path = public as $$
  select pin, value from device_state where device_id = p_device and source not in ('device', 'mqtt')
$$;

revoke all on function public.jb_mqtt_auth(uuid, text), public.jb_mqtt_up(uuid, jsonb), public.jb_mqtt_seen(uuid[]),
  public.jb_mqtt_offline(uuid), public.jb_mqtt_down(uuid) from public, anon, authenticated;
