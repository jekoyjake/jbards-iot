-- =====================================================================
-- Internet modules
--   * Secrets: API keys and passwords. Values can be written but never read
--     back by the app (column privileges); only the server functions use them.
--   * Web API module: the "net" function fetches a URL on a schedule, picks
--     values out of the JSON reply and writes them to datastreams (every device
--     of the project). A "Fetch now" datastream asks for an early run.
--   * Incoming webhook module: a private URL (net/hook/<id>) that sets
--     datastreams or sends an SMS. Requests can be checked with a token or a
--     Standard Webhooks signature (the format Supabase Auth hooks use).
--   * SMS queue: texts from webhooks, Automations ("Send SMS") and the
--     Developer API wait here; a board with a GSM module picks them up during
--     its normal sync, sends them and reports back.
-- The schedule runs every minute (pg_cron) and calls the net function through
-- pg_net, using two Vault secrets: jb_functions_url and jb_cron_secret.
-- Safe to run more than once.
-- =====================================================================

-- ---------- Where values come from ----------
alter table public.device_state drop constraint if exists device_state_source_check;
alter table public.device_state add constraint device_state_source_check
  check (source in ('app', 'device', 'automation', 'web', 'hook', 'api', 'mqtt', 'sim'));

-- ---------- Secrets ----------
create table if not exists public.jb_secrets (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null default auth.uid() references auth.users on delete cascade,
  name       text not null check (name ~ '^[A-Z][A-Z0-9_]{0,39}$'),
  value      text not null check (char_length(value) between 1 and 4096),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, name)
);
alter table public.jb_secrets enable row level security;
drop policy if exists "own secrets" on public.jb_secrets;
create policy "own secrets" on public.jb_secrets for all
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
-- Write-only: the app can list names and replace values, never read a value back.
revoke all on public.jb_secrets from anon, authenticated;
grant select (id, owner_id, name, created_at, updated_at) on public.jb_secrets to authenticated;
grant insert (name, value), update (value, updated_at), delete on public.jb_secrets to authenticated;

/** Server functions only: a secret's value. */
create or replace function public.jb_secret_value(p_owner uuid, p_name text)
returns text language sql stable security definer set search_path = public as $$
  select value from jb_secrets where owner_id = p_owner and name = p_name
$$;
revoke all on function public.jb_secret_value(uuid, text) from public, anon, authenticated;

-- ---------- Web API runs (one row per module) ----------
create table if not exists public.jb_net_runs (
  template_id uuid not null references public.templates on delete cascade,
  module_id   text not null,
  owner_id    uuid not null references auth.users on delete cascade,
  last_run_at timestamptz,
  next_run_at timestamptz not null default now(),
  forced_at   timestamptz,
  status      text not null default 'waiting',
  ms          int,
  fails       int not null default 0,
  primary key (template_id, module_id)
);
alter table public.jb_net_runs enable row level security;
drop policy if exists "own net runs" on public.jb_net_runs;
create policy "own net runs" on public.jb_net_runs for select using (owner_id = (select auth.uid()));
grant select on public.jb_net_runs to authenticated;

-- ---------- Incoming webhooks ----------
create table if not exists public.jb_hooks (
  id          text primary key check (id ~ '^[A-Za-z0-9]{20,40}$'),
  owner_id    uuid not null default auth.uid() references auth.users on delete cascade,
  template_id uuid not null references public.templates on delete cascade,
  module_id   text not null,
  secret      text not null,
  last_at     timestamptz,
  last_status text,
  created_at  timestamptz not null default now(),
  unique (template_id, module_id)
);
alter table public.jb_hooks enable row level security;
drop policy if exists "own hooks" on public.jb_hooks;
create policy "own hooks" on public.jb_hooks for select using (owner_id = (select auth.uid()));
revoke all on public.jb_hooks from anon, authenticated;
grant select (id, owner_id, template_id, module_id, last_at, last_status, created_at) on public.jb_hooks to authenticated;

create or replace function public.jb_random_text(p_len int)
returns text language sql volatile as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789', 1 + floor(random() * 57)::int, 1), '')
  from generate_series(1, p_len)
$$;

/**
 * Creates (or gives a new secret to) the webhook of a project's module. The secret is
 * returned once, in the Standard Webhooks format ("v1,whsec_…"), and can't be read again.
 */
create or replace function public.jb_hook_setup(p_template uuid, p_module text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_owner  uuid := auth.uid();
  v_secret text := 'v1,whsec_' || encode(convert_to(jb_random_text(32), 'UTF8'), 'base64');
  v_id     text;
begin
  if not exists (select 1 from templates where id = p_template and owner_id = v_owner) then
    raise exception 'Project not found' using errcode = '42501';
  end if;
  if jb_plan_of(v_owner) <> 'pro' then
    raise exception 'PLAN_LIMIT: Incoming webhooks are part of Pro' using errcode = 'P0001';
  end if;
  insert into jb_hooks (id, owner_id, template_id, module_id, secret)
  values (jb_random_text(28), v_owner, p_template, p_module, v_secret)
  on conflict (template_id, module_id) do update set secret = excluded.secret
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'secret', v_secret);
end $$;
revoke all on function public.jb_hook_setup(uuid, text) from public, anon;
grant execute on function public.jb_hook_setup(uuid, text) to authenticated;

create table if not exists public.jb_hook_log (
  id      bigint generated always as identity primary key,
  hook_id text not null references public.jb_hooks on delete cascade,
  at      timestamptz not null default now(),
  status  int not null,
  note    text
);
create index if not exists jb_hook_log_idx on public.jb_hook_log(hook_id, at desc);
alter table public.jb_hook_log enable row level security;
drop policy if exists "own hook log" on public.jb_hook_log;
create policy "own hook log" on public.jb_hook_log for select
  using (exists (select 1 from jb_hooks h where h.id = hook_id and h.owner_id = (select auth.uid())));
grant select on public.jb_hook_log to authenticated;

/** Server: everything the net function needs to handle a webhook request. */
create or replace function public.jb_hook_get(p_id text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', h.id, 'owner_id', h.owner_id, 'template_id', h.template_id, 'module_id', h.module_id,
    'secret', h.secret, 'plan', jb_plan_of(h.owner_id),
    'module', (select m from jsonb_array_elements(coalesce(t.io_config -> 'modules', '[]'::jsonb)) m where m ->> 'id' = h.module_id limit 1),
    'recent', (select count(*) from jb_hook_log l where l.hook_id = h.id and l.at > now() - interval '1 minute'))
  from jb_hooks h join templates t on t.id = h.template_id
  where h.id = p_id
$$;

create or replace function public.jb_hook_logged(p_id text, p_status int, p_note text)
returns void language sql security definer set search_path = public as $$
  insert into jb_hook_log (hook_id, status, note) values (p_id, p_status, left(p_note, 200));
  update jb_hooks set last_at = now(), last_status = p_status || ' ' || coalesce(left(p_note, 80), '') where id = p_id;
  delete from jb_hook_log where hook_id = p_id and id < (select min(id) from (select id from jb_hook_log where hook_id = p_id order by id desc limit 50) k);
$$;

-- ---------- Writing values from the internet ----------

/** Server: writes values to every device of a project (only the ones that changed). Returns how many changed. */
create or replace function public.jb_net_write(p_template uuid, p_values jsonb, p_source text default 'web')
returns int language plpgsql security definer set search_path = public as $$
declare
  kv    record;
  d     record;
  v_pin int;
  v_n   int := 0;
  v_rows int;
begin
  if p_source not in ('web', 'hook', 'api', 'mqtt', 'sim') then raise exception 'bad source'; end if;
  for d in select id from devices where template_id = p_template loop
    for kv in select key, value from jsonb_each_text(coalesce(p_values, '{}'::jsonb)) loop
      v_pin := case when kv.key ~ '^[Vv]?[0-9]{1,3}$' then regexp_replace(kv.key, '^[Vv]', '')::int end;
      continue when v_pin is null or v_pin not between 0 and 255;
      insert into device_state (device_id, pin, value, source, updated_at)
      values (d.id, v_pin, left(kv.value, 1024), p_source, now())
      on conflict (device_id, pin) do update
        set value = excluded.value, source = excluded.source, updated_at = now()
        where device_state.value is distinct from excluded.value;
      get diagnostics v_rows = row_count;
      v_n := v_n + v_rows;
    end loop;
  end loop;
  return v_n;
end $$;

/** Server: Web API modules that should run now (plus the owner's plan and secrets they need). */
create or replace function public.jb_net_due(p_limit int default 25)
returns table (template_id uuid, owner_id uuid, plan text, module jsonb, fails int)
language sql security definer set search_path = public as $$
  with mods as (
    select t.id as template_id, t.owner_id, m as module
    from templates t, jsonb_array_elements(coalesce(t.io_config -> 'modules', '[]'::jsonb)) m
    where t.io_config @> '{"modules":[{"type":"webapi"}]}' and m ->> 'type' = 'webapi'
      and exists (select 1 from devices d where d.template_id = t.id)
  )
  select m.template_id, m.owner_id, jb_plan_of(m.owner_id), m.module, coalesce(r.fails, 0)
  from mods m
  left join jb_net_runs r on r.template_id = m.template_id and r.module_id = m.module ->> 'id'
  where r.next_run_at is null or r.next_run_at <= now()
  order by r.next_run_at nulls first
  limit p_limit
$$;

/**
 * Server: records a Web API run and plans the next one. Free runs at most every 15 minutes,
 * Pro every minute; after 3 failures in a row it waits 30 minutes.
 */
create or replace function public.jb_net_done(p_template uuid, p_module text, p_ok boolean, p_status text, p_ms int, p_every_min int)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_owner uuid := (select owner_id from templates where id = p_template);
  v_min   int := case when jb_plan_of(v_owner) = 'pro' then 1 else 15 end;
  v_fails int;
begin
  if v_owner is null then return; end if;
  insert into jb_net_runs (template_id, module_id, owner_id) values (p_template, p_module, v_owner)
  on conflict (template_id, module_id) do nothing;
  update jb_net_runs set
    last_run_at = now(), status = left(p_status, 200), ms = p_ms,
    fails = case when p_ok then 0 else fails + 1 end
  where template_id = p_template and module_id = p_module
  returning fails into v_fails;
  update jb_net_runs set next_run_at = now() + make_interval(mins =>
    case when v_fails >= 3 then 30 else greatest(v_min, coalesce(p_every_min, 15)) end)
  where template_id = p_template and module_id = p_module;
end $$;

/** "Fetch now": a change on a Web API module's fetch datastream asks for a run (at most once a minute). */
create or replace function public.jb_net_force()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  m jsonb;
  v_tpl uuid;
begin
  if new.source = 'web' or coalesce(new.value, '') in ('', '0') then return new; end if;
  select template_id into v_tpl from devices where id = new.device_id;
  for m in
    select x from templates t, jsonb_array_elements(coalesce(t.io_config -> 'modules', '[]'::jsonb)) x
    where t.id = v_tpl and x ->> 'type' = 'webapi' and (x -> 'in' ->> 'fetch')::int = new.pin
  loop
    insert into jb_net_runs (template_id, module_id, owner_id, next_run_at, forced_at)
    select v_tpl, m ->> 'id', owner_id, now(), now() from templates where id = v_tpl
    on conflict (template_id, module_id) do update set next_run_at = now(), forced_at = now()
      where jb_net_runs.forced_at is null or jb_net_runs.forced_at < now() - interval '1 minute';
  end loop;
  return new;
end $$;
drop trigger if exists device_state_net_force on public.device_state;
create trigger device_state_net_force after insert or update of value on public.device_state
  for each row execute function public.jb_net_force();

-- ---------- Plan limits for Internet modules ----------
-- Pro: incoming webhooks and Web API "Custom URL". Free: 2 Web API modules per project, Pro: 20.
create or replace function public.jb_pro_module_count(p_io jsonb)
returns int language sql immutable as $$
  select count(*)::int
  from jsonb_array_elements(case when jsonb_typeof(p_io -> 'modules') = 'array' then p_io -> 'modules' else '[]'::jsonb end) m
  where m ->> 'type' in ('drive', 'stepper', 'gsm', 'espnow', 'lora', 'nrf24', 'custom_uart', 'custom_i2c', 'custom_spi', 'webhook')
     or (m ->> 'type' = 'webapi' and m -> 'opt' ->> 'preset' = 'custom')
$$;

create or replace function public.jb_check_net_limits()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_n   int := (select count(*) from jsonb_array_elements(coalesce(new.io_config -> 'modules', '[]'::jsonb)) m where m ->> 'type' = 'webapi');
  v_old int := 0;
  v_max int;
begin
  if tg_op = 'UPDATE' then
    v_old := (select count(*) from jsonb_array_elements(coalesce(old.io_config -> 'modules', '[]'::jsonb)) m where m ->> 'type' = 'webapi');
  end if;
  v_max := case when jb_plan_of(new.owner_id) = 'pro' then 20 else 2 end;
  if v_n > v_max and v_n > v_old then
    raise exception 'PLAN_LIMIT: A project can have % Web API modules on your plan', v_max using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists templates_net_limits on public.templates;
create trigger templates_net_limits before insert or update of io_config on public.templates
  for each row execute function public.jb_check_net_limits();

-- ---------- SMS queue ----------
create table if not exists public.jb_sms_outbox (
  id         bigint generated always as identity primary key,
  owner_id   uuid not null references auth.users on delete cascade,
  device_id  uuid not null references public.devices on delete cascade,   -- the gateway board
  phone      text not null check (phone ~ '^\+?[0-9]{7,15}$'),
  text       text not null check (char_length(text) <= 480),
  kind       text not null default 'hook' check (kind in ('hook', 'otp', 'automation', 'api')),
  status     text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'expired')),
  tries      int not null default 0,
  error      text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 minutes',
  claimed_at timestamptz,
  sent_at    timestamptz
);
alter table public.jb_sms_outbox add column if not exists claimed_at timestamptz;
create index if not exists jb_sms_queue_idx on public.jb_sms_outbox(device_id, status, created_at);
create index if not exists jb_sms_owner_idx on public.jb_sms_outbox(owner_id, created_at desc);
create index if not exists jb_sms_phone_idx on public.jb_sms_outbox(owner_id, phone, created_at desc);
alter table public.jb_sms_outbox enable row level security;
drop policy if exists "own sms" on public.jb_sms_outbox;
create policy "own sms" on public.jb_sms_outbox for select using (owner_id = (select auth.uid()));
revoke all on public.jb_sms_outbox from anon, authenticated;
-- The app sees the log, not the text (it may hold login codes).
grant select (id, owner_id, device_id, phone, kind, status, tries, error, created_at, expires_at, sent_at) on public.jb_sms_outbox to authenticated;

/**
 * Queues a text. p_device = the gateway board; null = pick a board of p_template (online first).
 * Limits: 5 texts an hour to the same number, 30 waiting per account, Pro only.
 */
create or replace function public.jb_sms_enqueue(p_owner uuid, p_template uuid, p_device uuid, p_phone text, p_text text, p_kind text default 'hook', p_minutes int default 2)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_dev   uuid := p_device;
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[\s()-]', '', 'g');
  v_id    bigint;
begin
  if jb_plan_of(p_owner) <> 'pro' then raise exception 'PLAN_LIMIT: Sending SMS through a board is part of Pro' using errcode = 'P0001'; end if;
  if v_phone !~ '^\+?[0-9]{7,15}$' then raise exception 'Not a phone number: %', left(p_phone, 20) using errcode = '22023'; end if;
  if char_length(coalesce(p_text, '')) = 0 then raise exception 'The text is empty' using errcode = '22023'; end if;
  if v_dev is null then
    select id into v_dev from devices where template_id = p_template and owner_id = p_owner
    order by (status = 'online') desc, last_seen_at desc nulls last limit 1;
  elsif not exists (select 1 from devices where id = v_dev and owner_id = p_owner) then
    v_dev := null;
  end if;
  if v_dev is null then raise exception 'No board to send it: add a device to this project' using errcode = '22023'; end if;
  if (select count(*) from jb_sms_outbox where owner_id = p_owner and phone = v_phone and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'RATE_LIMIT: 5 texts an hour to the same number' using errcode = 'P0001';
  end if;
  if (select count(*) from jb_sms_outbox where owner_id = p_owner and status in ('queued', 'sending')) >= 30 then
    raise exception 'RATE_LIMIT: 30 texts are already waiting' using errcode = 'P0001';
  end if;
  insert into jb_sms_outbox (owner_id, device_id, phone, text, kind, expires_at)
  values (p_owner, v_dev, v_phone, left(p_text, 480), p_kind, now() + make_interval(mins => greatest(1, least(coalesce(p_minutes, 2), 60))))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.jb_sms_enqueue(uuid, uuid, uuid, text, text, text, int) from public, anon, authenticated;

create or replace function public.jb_sms_expire()
returns void language sql security definer set search_path = public as $$
  update jb_sms_outbox set status = 'expired', text = '' where status in ('queued', 'sending') and expires_at < now();
  -- Sent and failed texts keep their log, not their words.
  update jb_sms_outbox set text = '' where status in ('sent', 'failed') and text <> '';
  delete from jb_sms_outbox where created_at < now() - interval '30 days';
$$;

-- ---------- Automations: "Send SMS" action ----------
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
        values (a.owner_id, p_device, coalesce(act->>'level', 'info'), 'AUTOMATION', coalesce(nullif(act->>'message', ''), a.name));
      when 'sms' then
        begin
          perform jb_sms_enqueue(a.owner_id, null, (act->>'deviceId')::uuid, act->>'to',
            coalesce(nullif(act->>'message', ''), a.name), 'automation', 10);
        exception when others then
          insert into events (owner_id, device_id, level, code, message)
          values (a.owner_id, p_device, 'warning', 'SMS_FAILED', 'SMS for "' || a.name || '" not queued: ' || regexp_replace(sqlerrm, '^[A-Z_]+: ', ''));
        end;
      when 'webhook' then
        if not public.jb_webhook_url_ok(act->>'url') then
          insert into events (owner_id, device_id, level, code, message)
          values (a.owner_id, p_device, 'warning', 'WEBHOOK_FAILED',
                  'Webhook for "' || a.name || '" not sent: use a public https:// address');
        else
          begin
            perform net.http_post(
              url     := act->>'url',
              body    := jsonb_build_object(
                           'automation', a.name, 'automationId', a.id, 'deviceId', p_device,
                           'device', (select name from devices where id = p_device), 'firedAt', now()),
              headers := '{"Content-Type": "application/json"}'::jsonb,
              timeout_milliseconds := 5000
            );
          exception when others then
            insert into events (owner_id, device_id, level, code, message)
            values (a.owner_id, p_device, 'warning', 'WEBHOOK_FAILED', 'Webhook for "' || a.name || '" failed: ' || sqlerrm);
          end;
        end if;
      else null;
    end case;
  end loop;
  update automations set last_triggered_at = now() where id = a.id;
end $$;
revoke execute on function public.run_automation_actions(public.automations, uuid) from public, anon, authenticated;

-- ---------- Device sync: SMS for gateway boards; cloud modules stay in the cloud ----------
create or replace function public.jb_board_io(p_io jsonb)
returns jsonb language sql immutable as $$
  select case when jsonb_typeof(p_io -> 'modules') = 'array'
    then p_io || jsonb_build_object('modules', coalesce((
      select jsonb_agg(m) from jsonb_array_elements(p_io -> 'modules') m where m ->> 'type' not in ('webapi', 'webhook')), '[]'::jsonb))
    else p_io end
$$;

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
  v_io    jsonb;
  v_ver   text;
  v_ct    text;
  v_reply jsonb;
  v_done  jsonb;
  v_sms   jsonb;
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
    chip             = coalesce(left(p_meta->>'chip', 40), chip),
    lat              = coalesce((p_meta->>'lat')::double precision, lat),
    lng              = coalesce((p_meta->>'lng')::double precision, lng)
  where id = d.id;

  if d.status = 'offline' then perform fire_status_automations(d.id, 'online'); end if;

  for kv in select key, value from jsonb_each_text(coalesce(p_values, '{}'::jsonb)) loop
    v_pin := case when kv.key ~ '^[Vv]?[0-9]{1,3}$' then regexp_replace(kv.key, '^[Vv]', '')::int end;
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

  v_reply := jsonb_build_object('server_time', v_now, 'pins', v_out);

  if p_meta ? 'io_ver' then
    select jb_board_io(io_config), (floor(extract(epoch from io_updated_at) * 1000))::bigint::text
      into v_io, v_ver
    from templates where id = d.template_id;
    if v_ver is distinct from p_meta->>'io_ver' then
      v_reply := v_reply || jsonb_build_object('io', v_io, 'io_ver', v_ver);
    end if;
  end if;

  if p_meta ? 'ct_ver' then
    v_ct := left(md5(d.contacts::text), 12);
    if v_ct is distinct from p_meta->>'ct_ver' then
      v_reply := v_reply || jsonb_build_object('contacts', d.contacts, 'ct_ver', v_ct);
    end if;
  end if;

  -- Firmware 1.7+: results of texts it sent ([{ "id": 41, "ok": true, "err": "…" }]).
  v_done := p_meta -> 'sms_done';
  if jsonb_typeof(v_done) = 'array' then
    update jb_sms_outbox o set
      status  = case when (x ->> 'ok')::boolean then 'sent' when o.tries >= 2 or o.expires_at < v_now then 'failed' else 'queued' end,
      sent_at = case when (x ->> 'ok')::boolean then v_now end,
      error   = left(x ->> 'err', 120),
      text    = case when (x ->> 'ok')::boolean or o.tries >= 2 then '' else o.text end
    from jsonb_array_elements(v_done) x
    where o.id = (x ->> 'id')::bigint and o.device_id = d.id and o.status in ('sending', 'expired');
  end if;

  -- Firmware 1.7+ with a GSM module: up to 3 waiting texts (each one goes to one sync only).
  if (p_meta ->> 'sms') = '1' then
    with picked as (
      select id from jb_sms_outbox
      where device_id = d.id and status = 'queued' and expires_at > v_now
      order by created_at limit 3
      for update skip locked
    ), upd as (
      update jb_sms_outbox o set status = 'sending', tries = o.tries + 1, claimed_at = v_now
      from picked where o.id = picked.id
      returning o.id, o.phone, o.text
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'to', phone, 'text', text) order by id), '[]'::jsonb) into v_sms from upd;
    if jsonb_array_length(v_sms) > 0 then v_reply := v_reply || jsonb_build_object('sms', v_sms); end if;
  end if;

  return v_reply;
end $$;

revoke all on function public.device_sync(text, jsonb, timestamptz, jsonb) from public;
grant execute on function public.device_sync(text, jsonb, timestamptz, jsonb) to anon, authenticated;

-- ---------- Every minute: expire texts, run due Web API modules ----------
create or replace function public.jb_net_tick()
returns void language plpgsql security definer set search_path = public, extensions as $$
declare
  v_url    text;
  v_secret text;
begin
  perform jb_sms_expire();
  -- Texts a board took but never reported: offer them again.
  -- (sending one can take a minute on the board, and it sends them one by one)
  update jb_sms_outbox set status = 'queued' where status = 'sending' and tries < 3 and claimed_at < now() - interval '3 minutes' and expires_at > now();
  if not exists (select 1 from jb_net_due(1)) then return; end if;
  begin
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'jb_functions_url';
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'jb_cron_secret';
  exception when others then return;   -- Vault not set up yet
  end;
  if v_url is null or v_secret is null then return; end if;
  perform net.http_post(
    url := rtrim(v_url, '/') || '/net/tick',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-jb-cron', v_secret),
    timeout_milliseconds := 55000);
end $$;
revoke all on function public.jb_net_tick() from public, anon, authenticated;
select cron.schedule('jb-net', '* * * * *', $$select public.jb_net_tick()$$);

revoke all on function public.jb_net_write(uuid, jsonb, text), public.jb_net_due(int), public.jb_net_done(uuid, text, boolean, text, int, int),
  public.jb_hook_get(text), public.jb_hook_logged(text, int, text), public.jb_sms_expire() from public, anon, authenticated;
