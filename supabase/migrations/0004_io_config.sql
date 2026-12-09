-- Pin setup for the JBards universal firmware (one setup per project).
-- Boards running the universal firmware send the setup version they use (p_meta.io_ver)
-- with every sync; when the project's setup is newer, device_sync returns it.

alter table public.templates
  add column if not exists io_config jsonb not null default '{}'::jsonb
    check (jsonb_typeof(io_config) = 'object' and pg_column_size(io_config) < 8000);
alter table public.templates
  add column if not exists io_updated_at timestamptz not null default now();

-- Which ESP32 chip a board is (reported by the board, e.g. "ESP32-C3").
alter table public.devices add column if not exists chip text;

create or replace function public.jb_touch_io() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.io_config is distinct from old.io_config then new.io_updated_at := now(); end if;
  return new;
end $$;
revoke execute on function public.jb_touch_io() from public, anon, authenticated;

drop trigger if exists templates_touch_io on public.templates;
create trigger templates_touch_io before update on public.templates
  for each row execute function public.jb_touch_io();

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

  -- Universal firmware: send the pin setup when the board's copy is out of date.
  if p_meta ? 'io_ver' then
    select io_config, (floor(extract(epoch from io_updated_at) * 1000))::bigint::text
      into v_io, v_ver
    from templates where id = d.template_id;
    if v_ver is distinct from p_meta->>'io_ver' then
      return jsonb_build_object('server_time', v_now, 'pins', v_out, 'io', v_io, 'io_ver', v_ver);
    end if;
  end if;

  return jsonb_build_object('server_time', v_now, 'pins', v_out);
end $$;

revoke all on function public.device_sync(text, jsonb, timestamptz, jsonb) from public;
grant execute on function public.device_sync(text, jsonb, timestamptz, jsonb) to anon, authenticated;
