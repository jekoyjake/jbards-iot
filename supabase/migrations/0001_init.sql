-- =====================================================================
-- JBards IoT — Supabase schema
-- Run in the Supabase SQL editor, or `supabase db push`.
-- Tables:   jb_profiles, templates, devices, device_state, telemetry,
--           events, automations
-- Device API (no user session needed, auth by device token):
--           rpc device_sync(token, values, since, meta)
-- Server-side rule engine runs inside Postgres triggers so automations
-- fire even when no browser is open.
-- =====================================================================

-- ---------- Profiles (jb_ prefix: safe in a shared project) ----------
create table if not exists public.jb_profiles (
  id           uuid primary key references auth.users on delete cascade,
  display_name text,
  created_at   timestamptz not null default now()
);

create or replace function public.jb_handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.jb_profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists jb_on_auth_user_created on auth.users;
create trigger jb_on_auth_user_created after insert on auth.users
  for each row execute function public.jb_handle_new_user();

-- ---------- Templates ----------
-- A template is the blueprint of a product: its datastreams (virtual pins)
-- and its dashboard layout. Both are versioned together as JSON documents.
create table if not exists public.templates (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users on delete cascade,
  name        text not null check (char_length(name) between 1 and 80),
  description text,
  hardware    text not null default 'ESP32',
  connection  text not null default 'WiFi',
  icon        text not null default 'chip',
  color       text not null default '#22d3ee',
  datastreams jsonb not null default '[]'::jsonb check (jsonb_typeof(datastreams) = 'array'),
  widgets     jsonb not null default '[]'::jsonb check (jsonb_typeof(widgets) = 'array'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists templates_owner_idx on public.templates(owner_id);

-- ---------- Devices ----------
create table if not exists public.devices (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null default auth.uid() references auth.users on delete cascade,
  template_id      uuid not null references public.templates on delete restrict,
  name             text not null check (char_length(name) between 1 and 80),
  auth_token       text not null unique default replace(gen_random_uuid()::text, '-', ''),
  status           text not null default 'offline' check (status in ('online', 'offline')),
  last_seen_at     timestamptz,
  firmware_version text,
  ip               text,
  lat              double precision,
  lng              double precision,
  tags             text[] not null default '{}',
  created_at       timestamptz not null default now()
);
create index if not exists devices_owner_idx on public.devices(owner_id);
create index if not exists devices_template_idx on public.devices(template_id);

-- ---------- Latest value per virtual pin ----------
create table if not exists public.device_state (
  device_id  uuid not null references public.devices on delete cascade,
  pin        smallint not null check (pin between 0 and 255),
  value      text not null check (char_length(value) <= 1024),
  source     text not null default 'app' check (source in ('app', 'device', 'automation')),
  updated_at timestamptz not null default now(),
  primary key (device_id, pin)
);

-- ---------- Time series ----------
-- For large fleets convert to a TimescaleDB hypertable or partition by month.
create table if not exists public.telemetry (
  id         bigint generated always as identity primary key,
  device_id  uuid not null references public.devices on delete cascade,
  pin        smallint not null,
  value_num  double precision,
  value_text text,
  ts         timestamptz not null default now()
);
create index if not exists telemetry_series_idx on public.telemetry(device_id, pin, ts desc);

-- ---------- Events / alerts ----------
create table if not exists public.events (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references auth.users on delete cascade,
  device_id    uuid references public.devices on delete cascade,
  level        text not null default 'info' check (level in ('info', 'warning', 'critical')),
  code         text not null,
  message      text not null,
  acknowledged boolean not null default false,
  created_at   timestamptz not null default now()
);
create index if not exists events_owner_idx on public.events(owner_id, created_at desc);

-- ---------- Automations ----------
-- trigger: {"type":"datastream","deviceId":uuid,"pin":1,"op":">","value":30}
--          {"type":"schedule","time":"07:30","days":[1,2,3,4,5],"tz":"Asia/Manila"}
--          {"type":"device_status","deviceId":uuid,"status":"offline"}
-- actions: [{"type":"set_pin","deviceId":uuid,"pin":2,"value":"1"},
--           {"type":"notify","level":"warning","message":"…"},
--           {"type":"webhook","url":"https://…"}]
create table if not exists public.automations (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null default auth.uid() references auth.users on delete cascade,
  name              text not null,
  enabled           boolean not null default true,
  trigger           jsonb not null,
  actions           jsonb not null default '[]'::jsonb,
  cooldown_sec      integer not null default 60 check (cooldown_sec >= 0),
  last_triggered_at timestamptz,
  created_at        timestamptz not null default now()
);
create index if not exists automations_owner_idx on public.automations(owner_id) where enabled;

-- =====================================================================
-- Row Level Security: every row belongs to exactly one user.
-- =====================================================================
alter table public.jb_profiles  enable row level security;
alter table public.templates    enable row level security;
alter table public.devices      enable row level security;
alter table public.device_state enable row level security;
alter table public.telemetry    enable row level security;
alter table public.events       enable row level security;
alter table public.automations  enable row level security;

drop policy if exists "own profile" on public.jb_profiles;
create policy "own profile" on public.jb_profiles    for all using (id = (select auth.uid())) with check (id = (select auth.uid()));
drop policy if exists "own templates" on public.templates;
create policy "own templates" on public.templates   for all using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "own devices" on public.devices;
create policy "own devices" on public.devices     for all using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "own events" on public.events;
create policy "own events" on public.events      for all using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "own automations" on public.automations;
create policy "own automations" on public.automations for all using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

drop policy if exists "own device state" on public.device_state;
create policy "own device state" on public.device_state for all
  using (exists (select 1 from public.devices d where d.id = device_id and d.owner_id = (select auth.uid())))
  with check (exists (select 1 from public.devices d where d.id = device_id and d.owner_id = (select auth.uid())));

-- Telemetry is written only by the trigger below (security definer); users may read.
drop policy if exists "read own telemetry" on public.telemetry;
create policy "read own telemetry" on public.telemetry for select
  using (exists (select 1 from public.devices d where d.id = device_id and d.owner_id = (select auth.uid())));

-- =====================================================================
-- Rule engine
-- =====================================================================
create or replace function public.jb_to_num(v text)
returns double precision language sql immutable as $$
  select case when v ~ '^\s*-?\d+(\.\d+)?([eE][-+]?\d+)?\s*$' then v::double precision else null end
$$;

create or replace function public.jb_compare(a double precision, op text, b double precision)
returns boolean language sql immutable as $$
  select case op
    when '>'  then a >  b when '>=' then a >= b
    when '<'  then a <  b when '<=' then a <= b
    when '==' then a =  b when '!=' then a <> b
    else false end
$$;

create or replace function public.run_automation_actions(a public.automations, p_device uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  act jsonb;
begin
  for act in select * from jsonb_array_elements(a.actions) loop
    case act->>'type'
      when 'set_pin' then
        -- Only devices that belong to the automation owner can be targeted.
        insert into device_state (device_id, pin, value, source)
        select d.id, (act->>'pin')::smallint, act->>'value', 'automation'
        from devices d where d.id = (act->>'deviceId')::uuid and d.owner_id = a.owner_id
        on conflict (device_id, pin) do update
          set value = excluded.value, source = 'automation', updated_at = now();
      when 'notify' then
        insert into events (owner_id, device_id, level, code, message)
        values (a.owner_id, p_device, coalesce(act->>'level', 'info'), 'AUTOMATION', coalesce(act->>'message', a.name));
      when 'webhook' then
        begin
          -- Requires the pg_net extension (Database → Extensions → pg_net).
          perform net.http_post(
            url  := act->>'url',
            body := jsonb_build_object('automation', a.name, 'automationId', a.id, 'deviceId', p_device, 'firedAt', now())
          );
        exception when others then
          insert into events (owner_id, device_id, level, code, message)
          values (a.owner_id, p_device, 'warning', 'WEBHOOK_FAILED', 'Webhook for "' || a.name || '" failed: ' || sqlerrm);
        end;
      else null;
    end case;
  end loop;
  update automations set last_triggered_at = now() where id = a.id;
end $$;

create or replace function public.ready_to_fire(a public.automations)
returns boolean language sql stable as $$
  select a.last_triggered_at is null or a.last_triggered_at < now() - make_interval(secs => a.cooldown_sec)
$$;

-- Fires on every pin change: records history, evaluates threshold rules.
-- Edge-triggered: a rule fires when its condition goes from false → true.
create or replace function public.on_device_state_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  a        public.automations;
  v_new    double precision := jb_to_num(new.value);
  v_old    double precision := case when tg_op = 'UPDATE' then jb_to_num(old.value) else null end;
  v_owner  uuid;
  thr      double precision;
begin
  insert into telemetry (device_id, pin, value_num, value_text, ts)
  values (new.device_id, new.pin, v_new, case when v_new is null then new.value end, new.updated_at);

  if v_new is null or pg_trigger_depth() > 3 then return new; end if;   -- loop guard

  select owner_id into v_owner from devices where id = new.device_id;

  for a in
    select * from automations
    where owner_id = v_owner and enabled
      and trigger->>'type' = 'datastream'
      and (trigger->>'deviceId')::uuid = new.device_id
      and (trigger->>'pin')::int = new.pin
  loop
    thr := (a.trigger->>'value')::double precision;
    if jb_compare(v_new, a.trigger->>'op', thr)
       and (v_old is null or not jb_compare(v_old, a.trigger->>'op', thr))
       and ready_to_fire(a) then
      perform run_automation_actions(a, new.device_id);
    end if;
  end loop;
  return new;
end $$;

drop trigger if exists device_state_change on public.device_state;
create trigger device_state_change after insert or update of value on public.device_state
  for each row execute function public.on_device_state_change();

create or replace function public.fire_status_automations(p_device uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare a public.automations; v_owner uuid; v_name text;
begin
  select owner_id, name into v_owner, v_name from devices where id = p_device;
  insert into events (owner_id, device_id, level, code, message)
  values (v_owner, p_device, case when p_status = 'offline' then 'warning' else 'info' end,
          upper('DEVICE_' || p_status), v_name || ' is ' || p_status);
  for a in
    select * from automations
    where owner_id = v_owner and enabled and trigger->>'type' = 'device_status'
      and (trigger->>'deviceId')::uuid = p_device and trigger->>'status' = p_status
  loop
    if ready_to_fire(a) then perform run_automation_actions(a, p_device); end if;
  end loop;
end $$;

-- =====================================================================
-- Device API — callable with the anon key; the device token is the secret.
-- POST /rest/v1/rpc/device_sync
--   {"p_token":"…","p_values":{"V0":23.4,"V1":"1"},"p_since":"2026-…","p_meta":{"fw":"1.0.2"}}
-- → {"server_time":"…","pins":{"V3":"1"}}   (app/automation writes since p_since)
-- =====================================================================
create or replace function public.device_sync(
  p_token  text,
  p_values jsonb default '{}'::jsonb,
  p_since  timestamptz default null,
  p_meta   jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d       public.devices;
  kv      record;
  v_pin   int;
  v_out   jsonb;
  v_now   timestamptz := now();
begin
  select * into d from devices where auth_token = p_token;
  if not found then
    raise exception 'Invalid device token' using errcode = '28000';
  end if;

  update devices set
    status           = 'online',
    last_seen_at     = v_now,
    firmware_version = coalesce(p_meta->>'fw', firmware_version),
    ip               = coalesce(p_meta->>'ip', ip),
    lat              = coalesce((p_meta->>'lat')::double precision, lat),
    lng              = coalesce((p_meta->>'lng')::double precision, lng)
  where id = d.id;

  if d.status = 'offline' then perform fire_status_automations(d.id, 'online'); end if;

  for kv in select key, value from jsonb_each_text(coalesce(p_values, '{}'::jsonb)) loop
    v_pin := nullif(regexp_replace(kv.key, '^[Vv]', ''), '')::int;
    if v_pin between 0 and 255 then
      insert into device_state (device_id, pin, value, source, updated_at)
      values (d.id, v_pin, left(kv.value, 1024), 'device', v_now)
      on conflict (device_id, pin) do update
        set value = excluded.value, source = 'device', updated_at = v_now
        where device_state.value is distinct from excluded.value;
    end if;
  end loop;

  select coalesce(jsonb_object_agg('V' || pin, value), '{}'::jsonb) into v_out
  from device_state
  where device_id = d.id
    and (p_since is null or (source <> 'device' and updated_at > p_since));

  return jsonb_build_object('server_time', v_now, 'pins', v_out);
end $$;

revoke all on function public.device_sync(text, jsonb, timestamptz, jsonb) from public;
grant execute on function public.device_sync(text, jsonb, timestamptz, jsonb) to anon, authenticated;

-- Downsampled history for charts (RLS applies: security invoker).
create or replace function public.telemetry_series(
  p_device uuid, p_pin int, p_from timestamptz, p_bucket_seconds int default 60
) returns table (t timestamptz, v double precision)
language sql stable security invoker set search_path = public as $$
  select date_bin(make_interval(secs => p_bucket_seconds), ts, p_from) as t, avg(value_num) as v
  from telemetry
  where device_id = p_device and pin = p_pin and ts >= p_from and value_num is not null
  group by 1 order by 1
$$;

-- =====================================================================
-- Housekeeping (schedule with pg_cron — Database → Extensions → pg_cron)
-- =====================================================================
create or replace function public.mark_offline_devices(p_timeout_seconds int default 60)
returns integer language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in
    update devices set status = 'offline'
    where status = 'online' and last_seen_at < now() - make_interval(secs => p_timeout_seconds)
    returning id
  loop
    perform fire_status_automations(r.id, 'offline');
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.run_scheduled_automations()
returns integer language plpgsql security definer set search_path = public as $$
declare a public.automations; n int := 0; local_now timestamp;
begin
  for a in select * from automations where enabled and trigger->>'type' = 'schedule' loop
    local_now := now() at time zone coalesce(a.trigger->>'tz', 'UTC');
    if to_char(local_now, 'HH24:MI') = a.trigger->>'time'
       and (a.trigger->'days') @> to_jsonb(extract(dow from local_now)::int)
       and (a.last_triggered_at is null or a.last_triggered_at < now() - interval '59 seconds') then
      perform run_automation_actions(a, null);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

create or replace function public.prune_telemetry(p_days int default 30)
returns bigint language sql security definer set search_path = public as $$
  with d as (delete from telemetry where ts < now() - make_interval(days => p_days) returning 1)
  select count(*) from d
$$;

revoke execute on function public.mark_offline_devices(int) from public, anon, authenticated;
revoke execute on function public.run_scheduled_automations() from public, anon, authenticated;
revoke execute on function public.prune_telemetry(int) from public, anon, authenticated;
revoke execute on function public.run_automation_actions(public.automations, uuid) from public, anon, authenticated;
revoke execute on function public.fire_status_automations(uuid, text) from public, anon, authenticated;

-- Uncomment after enabling pg_cron:
-- select cron.schedule('jb-offline',   '* * * * *',  $$select public.mark_offline_devices(60)$$);
-- select cron.schedule('jb-schedules', '* * * * *',  $$select public.run_scheduled_automations()$$);
-- select cron.schedule('jb-retention', '15 3 * * *', $$select public.prune_telemetry(30)$$);

-- =====================================================================
-- Realtime: the dashboard subscribes to these tables (RLS is enforced).
-- =====================================================================
do $$
declare t text;
begin
  foreach t in array array['device_state', 'devices', 'events'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
