-- =====================================================================
-- JBards IoT — Free / Pro plans, usage counters and limits.
--
--   Free: 10 datastreams per project, 30,000 messages a month, some modules locked, no AI chat
--   Pro:  unlimited datastreams, 1,000,000 messages a month, every module, AI chat 10M tokens a day
--
-- A "message" is a value that really changes: a board sending a reading, or the app /
-- an automation / the AI sending a command. The 1-second "anything new?" syncs don't count.
-- Over the message limit, live values and controls keep working; history stops being saved.
--
-- Make someone Pro (SQL editor):   select jb_set_plan('their@email.com', 'pro');
-- =====================================================================

-- ---------- The plan, on the profile ----------
alter table public.jb_profiles
  add column if not exists plan text not null default 'free' check (plan in ('free', 'pro'));

-- People may edit their own name, never their own plan.
revoke insert, update on public.jb_profiles from anon, authenticated;
grant insert (id, display_name), update (display_name) on public.jb_profiles to authenticated;

create or replace function public.jb_plan_of(p_owner uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select plan from jb_profiles where id = p_owner), 'free')
$$;

/** Limits of a plan. null = no limit. Keep in step with jbards-iot/src/app/core/plans.ts. */
create or replace function public.jb_plan_limits(p_plan text)
returns jsonb language sql immutable as $$
  select case when p_plan = 'pro'
    then '{"datastreams": null, "messages": 1000000, "ai_tokens": 10000000}'::jsonb
    else '{"datastreams": 10,   "messages": 30000,   "ai_tokens": 0}'::jsonb
  end
$$;

/** Modules only Pro accounts can add. Keep in step with PRO_MODULES in plans.ts. */
create or replace function public.jb_pro_module_count(p_io jsonb)
returns int language sql immutable as $$
  select count(*)::int
  from jsonb_array_elements(case when jsonb_typeof(p_io -> 'modules') = 'array' then p_io -> 'modules' else '[]'::jsonb end) m
  where m ->> 'type' in ('drive', 'stepper', 'gsm', 'espnow', 'lora', 'nrf24', 'custom_uart', 'custom_i2c', 'custom_spi')
$$;

-- ---------- Project limits (also applies to the MCP server and the AI chat) ----------
-- Only blocks going further over a limit, so a project made on Pro keeps working after a downgrade.
create or replace function public.jb_check_plan_limits()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_new int := jsonb_array_length(coalesce(new.datastreams, '[]'::jsonb));
  v_old int := 0;
  v_lim int;
  v_pro_old int := 0;
begin
  if jb_plan_of(new.owner_id) = 'pro' then return new; end if;
  v_lim := (jb_plan_limits('free') ->> 'datastreams')::int;
  if tg_op = 'UPDATE' then
    v_old := jsonb_array_length(coalesce(old.datastreams, '[]'::jsonb));
    v_pro_old := jb_pro_module_count(old.io_config);
  end if;
  if v_new > v_lim and v_new > v_old then
    raise exception 'Free plan: up to % datastreams per project (this one would have %). Upgrade to Pro for unlimited datastreams.', v_lim, v_new
      using errcode = 'P0001', hint = 'plan_limit';
  end if;
  if jb_pro_module_count(new.io_config) > v_pro_old then
    raise exception 'Free plan: motors & robots, GSM / SMS, radio (ESP-NOW, LoRa, nRF24) and custom modules need Pro. Upgrade to Pro to add this module.'
      using errcode = 'P0001', hint = 'plan_limit';
  end if;
  return new;
end $$;

drop trigger if exists templates_plan_limits on public.templates;
create trigger templates_plan_limits before insert or update of datastreams, io_config on public.templates
  for each row execute function public.jb_check_plan_limits();

-- ---------- Message counter (per account, per month) ----------
create table if not exists public.jb_usage (
  owner_id uuid not null references auth.users on delete cascade,
  month    date not null,
  messages bigint not null default 0,
  warned   int not null default 0,          -- 80 or 100 once that warning was sent
  primary key (owner_id, month)
);
alter table public.jb_usage enable row level security;
drop policy if exists "read own usage" on public.jb_usage;
create policy "read own usage" on public.jb_usage for select using (owner_id = (select auth.uid()));

/** Counts one message. Returns false when the account is over its limit (then history is not saved). */
create or replace function public.jb_count_message(p_owner uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', now())::date;
  v_n     bigint;
  v_w     int;
  v_lim   bigint := (jb_plan_limits(jb_plan_of(p_owner)) ->> 'messages')::bigint;
begin
  if p_owner is null then return true; end if;
  insert into jb_usage (owner_id, month, messages) values (p_owner, v_month, 1)
  on conflict (owner_id, month) do update set messages = jb_usage.messages + 1
  returning messages, warned into v_n, v_w;

  if v_n >= v_lim and v_w < 100 then
    update jb_usage set warned = 100 where owner_id = p_owner and month = v_month;
    insert into events (owner_id, level, code, message) values (p_owner, 'critical', 'MESSAGE_LIMIT',
      format('You used all %s messages of your plan this month. Live values and controls keep working, but history is not saved until next month. Upgrade to Pro for more.', v_lim));
  elsif v_n >= v_lim * 0.8 and v_w < 80 then
    update jb_usage set warned = 80 where owner_id = p_owner and month = v_month;
    insert into events (owner_id, level, code, message) values (p_owner, 'warning', 'MESSAGE_LIMIT_80',
      format('You used 80%% of this month''s %s messages.', v_lim));
  end if;
  return v_n <= v_lim;
end $$;

-- Same as 0001, plus: count the message, and save history only while under the limit.
create or replace function public.on_device_state_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  a        public.automations;
  v_new    double precision := jb_to_num(new.value);
  v_old    double precision := case when tg_op = 'UPDATE' then jb_to_num(old.value) else null end;
  v_owner  uuid;
  thr      double precision;
begin
  select owner_id into v_owner from devices where id = new.device_id;

  if jb_count_message(v_owner) then
    insert into telemetry (device_id, pin, value_num, value_text, ts)
    values (new.device_id, new.pin, v_new, case when v_new is null then new.value end, new.updated_at);
  end if;

  if v_new is null or pg_trigger_depth() > 3 then return new; end if;   -- loop guard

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

-- ---------- AI chat usage (per account, per day, UTC) ----------
create table if not exists public.jb_ai_usage (
  owner_id uuid not null references auth.users on delete cascade,
  day      date not null,
  tokens   bigint not null default 0,
  requests int not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  primary key (owner_id, day)
);
alter table public.jb_ai_usage enable row level security;
drop policy if exists "read own ai usage" on public.jb_ai_usage;
create policy "read own ai usage" on public.jb_ai_usage for select using (owner_id = (select auth.uid()));

/** Called by the agent-chat function after each AI reply. */
create or replace function public.jb_add_ai_usage(p_owner uuid, p_tokens bigint, p_cost numeric)
returns bigint language sql security definer set search_path = public as $$
  insert into jb_ai_usage (owner_id, day, tokens, requests, cost_usd)
  values (p_owner, (now() at time zone 'utc')::date, p_tokens, 1, p_cost)
  on conflict (owner_id, day) do update
    set tokens = jb_ai_usage.tokens + excluded.tokens,
        requests = jb_ai_usage.requests + 1,
        cost_usd = jb_ai_usage.cost_usd + excluded.cost_usd
  returning tokens
$$;

-- ---------- What the app shows: plan, limits, usage ----------
create or replace function public.jb_my_plan()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'plan',      jb_plan_of(auth.uid()),
    'limits',    jb_plan_limits(jb_plan_of(auth.uid())),
    'month',     date_trunc('month', now())::date,
    'messages',  coalesce((select messages from jb_usage where owner_id = auth.uid() and month = date_trunc('month', now())::date), 0),
    'day',       (now() at time zone 'utc')::date,
    'ai_tokens', coalesce((select tokens from jb_ai_usage where owner_id = auth.uid() and day = (now() at time zone 'utc')::date), 0),
    'ai_cost',   coalesce((select cost_usd from jb_ai_usage where owner_id = auth.uid() and day = (now() at time zone 'utc')::date), 0)
  )
$$;

-- ---------- For the owner only (SQL editor): change someone's plan ----------
create or replace function public.jb_set_plan(p_email text, p_plan text)
returns text language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_plan not in ('free', 'pro') then raise exception 'plan must be free or pro'; end if;
  select id into v_id from auth.users where lower(email) = lower(p_email);
  if v_id is null then raise exception 'No account with the email %', p_email; end if;
  insert into jb_profiles (id, plan) values (v_id, p_plan)
  on conflict (id) do update set plan = excluded.plan;
  return p_email || ' is now ' || p_plan;
end $$;

-- ---------- Grants ----------
revoke all on function public.jb_set_plan(text, text) from public, anon, authenticated;
revoke all on function public.jb_add_ai_usage(uuid, bigint, numeric) from public, anon, authenticated;
revoke all on function public.jb_count_message(uuid) from public, anon, authenticated;
grant execute on function public.jb_my_plan() to authenticated;
grant select on public.jb_usage, public.jb_ai_usage to authenticated;
grant select, insert, update on public.jb_usage, public.jb_ai_usage to service_role;
grant select on public.jb_profiles to service_role;
grant execute on function public.jb_add_ai_usage(uuid, bigint, numeric), public.jb_my_plan(), public.jb_plan_of(uuid), public.jb_plan_limits(text) to service_role;
