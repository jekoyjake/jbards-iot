-- =====================================================================
-- JBards IoT — App ID + App Key per project (multi-user, zero-setup devices)
-- Run AFTER 0001_init.sql. Safe to run more than once.
--
-- Every user signs up in JBards IoT (Supabase Auth runs behind the scenes).
-- Each project (table `templates`) gets a public App ID and a secret App Key.
-- The same two values go into every board of that project; on first boot a
-- board calls `device_connect` with its hardware id (MAC) and is registered
-- automatically under the project owner — no manual provisioning, no tokens
-- to copy per device, and the user never sees Supabase.
-- =====================================================================

create or replace function public.jb_new_app_id()
returns text language sql volatile as $$
  select 'JB-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
$$;

create or replace function public.jb_new_app_key()
returns text language sql volatile as $$
  select 'jbk_' || replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)
$$;

alter table public.templates add column if not exists app_id  text not null default public.jb_new_app_id();
alter table public.templates add column if not exists app_key text not null default public.jb_new_app_key();
create unique index if not exists templates_app_id_key  on public.templates(app_id);
create unique index if not exists templates_app_key_key on public.templates(app_key);

-- The board's own id (MAC / chip id). One row per board per project.
alter table public.devices add column if not exists hardware_id text;
create unique index if not exists devices_template_hw_key on public.devices(template_id, hardware_id);

-- Users may rotate their App Key, but the App ID is fixed once created.
create or replace function public.jb_lock_app_id()
returns trigger language plpgsql as $$
begin
  if new.app_id is distinct from old.app_id then new.app_id := old.app_id; end if;
  if coalesce(new.app_key, '') !~ '^jbk_[0-9a-f]{32,64}$' then new.app_key := old.app_key; end if;
  return new;
end $$;
drop trigger if exists jb_lock_app_id on public.templates;
create trigger jb_lock_app_id before update on public.templates
  for each row execute function public.jb_lock_app_id();

-- =====================================================================
-- Device API: register / look up a board with App ID + App Key.
-- POST /rest/v1/rpc/device_connect
--   {"p_app_id":"JB-1A2B3C4D","p_app_key":"jbk_…","p_hardware_id":"A1B2C3D4E5F6","p_name":"Kitchen"}
-- → {"token":"…","device_id":"…","name":"…","new":true}
-- The returned token is then used with device_sync (unchanged).
-- =====================================================================
create or replace function public.device_connect(
  p_app_id      text,
  p_app_key     text,
  p_hardware_id text,
  p_name        text default null,
  p_meta        jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t       public.templates;
  d       public.devices;
  v_hw    text := upper(regexp_replace(coalesce(p_hardware_id, ''), '[^A-Za-z0-9]', '', 'g'));
  v_count int;
  v_new   boolean := false;
begin
  if char_length(v_hw) not between 4 and 64 then
    raise exception 'Invalid hardware id' using errcode = '22023';
  end if;

  select * into t from templates
  where app_id = upper(trim(p_app_id)) and app_key = trim(p_app_key);
  if not found then
    raise exception 'Invalid App ID or App Key' using errcode = '28000';
  end if;

  select * into d from devices where template_id = t.id and hardware_id = v_hw;
  if not found then
    select count(*) into v_count from devices where owner_id = t.owner_id;
    if v_count >= 100 then
      raise exception 'Device limit reached (100 per account)' using errcode = '54000';
    end if;
    select count(*) into v_count from devices where template_id = t.id;

    insert into devices (owner_id, template_id, name, hardware_id, firmware_version, ip)
    values (
      t.owner_id, t.id,
      coalesce(nullif(left(trim(p_name), 80), ''), t.name || ' #' || (v_count + 1)),
      v_hw, p_meta->>'fw', p_meta->>'ip'
    )
    on conflict (template_id, hardware_id) do nothing
    returning * into d;

    if d.id is null then   -- lost a race with a parallel boot of the same board
      select * into d from devices where template_id = t.id and hardware_id = v_hw;
    else
      v_new := true;
      insert into events (owner_id, device_id, level, code, message)
      values (t.owner_id, d.id, 'info', 'DEVICE_REGISTERED', d.name || ' joined ' || t.name);
    end if;
  end if;

  return jsonb_build_object('token', d.auth_token, 'device_id', d.id, 'name', d.name, 'new', v_new);
end $$;

revoke all on function public.device_connect(text, text, text, text, jsonb) from public;
grant execute on function public.device_connect(text, text, text, text, jsonb) to anon, authenticated;
