-- =====================================================================
-- Sharing devices
--   The owner shares a device with an email address as a viewer (sees the
--   dashboard, history, events and photos) or an editor (can also switch,
--   slide and press: writes values). Only the owner can rename, delete,
--   change the project or see the device token.
--
--   A share is matched to the signed-in user's VERIFIED email, so it works
--   before the person has an account, and nobody can claim it by signing up
--   with an address they don't own.
--
--   Shared devices and their projects are read through jb_shared_devices() and
--   jb_shared_templates(), which leave out secrets (device token, contacts, IP,
--   App ID / App Key, hardware setup). Live values, history, events and camera
--   pictures get extra row-level policies.
-- Safe to run more than once.
-- =====================================================================

create table if not exists public.device_shares (
  id         uuid primary key default gen_random_uuid(),
  device_id  uuid not null references public.devices on delete cascade,
  owner_id   uuid not null default auth.uid() references auth.users on delete cascade,
  email      text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254),
  role       text not null default 'viewer' check (role in ('viewer', 'editor')),
  created_at timestamptz not null default now(),
  unique (device_id, email)
);
create index if not exists device_shares_email_idx on public.device_shares(email);

-- Emails are compared in lower case.
create or replace function public.jb_shares_lower()
returns trigger language plpgsql as $$
begin
  new.email := lower(trim(new.email));
  return new;
end $$;

/** Only the device's owner can share it; Free shares a device with 3 people, Pro with 25. */
create or replace function public.jb_shares_check()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_owner uuid;
  v_max   int;
begin
  select owner_id into v_owner from devices where id = new.device_id;
  if v_owner is null or v_owner <> new.owner_id then
    raise exception 'You can only share your own devices' using errcode = '42501';
  end if;
  if new.email = (select lower(email) from auth.users where id = v_owner) then
    raise exception 'This device is already yours' using errcode = '22023';
  end if;
  if tg_op = 'INSERT' then
    v_max := case when jb_plan_of(v_owner) = 'pro' then 25 else 3 end;
    if (select count(*) from device_shares where device_id = new.device_id) >= v_max then
      raise exception 'PLAN_LIMIT: This device is already shared with % people (the most on your plan)', v_max using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists device_shares_lower on public.device_shares;
create trigger device_shares_lower before insert or update of email on public.device_shares
  for each row execute function public.jb_shares_lower();
drop trigger if exists device_shares_check on public.device_shares;
create trigger device_shares_check before insert or update on public.device_shares
  for each row execute function public.jb_shares_check();

-- ---------- Who am I, and what can I do with a device ----------

/** The signed-in user's email, only once it is verified (null otherwise). */
create or replace function public.jb_my_email()
returns text language sql stable security definer set search_path = public, auth as $$
  select lower(email) from auth.users where id = auth.uid() and email_confirmed_at is not null
$$;

/** 'owner', 'editor', 'viewer' or null. */
create or replace function public.jb_device_role(p_device uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from devices where id = p_device and owner_id = auth.uid()) then 'owner'
    else (select role from device_shares where device_id = p_device and email = jb_my_email())
  end
$$;

create or replace function public.jb_can_view(p_device uuid)
returns boolean language sql stable as $$ select public.jb_device_role(p_device) is not null $$;

create or replace function public.jb_can_edit(p_device uuid)
returns boolean language sql stable as $$ select public.jb_device_role(p_device) in ('owner', 'editor') $$;

revoke all on function public.jb_my_email() from public, anon;
grant execute on function public.jb_my_email(), public.jb_device_role(uuid), public.jb_can_view(uuid), public.jb_can_edit(uuid) to authenticated;

-- ---------- Policies ----------
alter table public.device_shares enable row level security;
drop policy if exists "owner manages shares" on public.device_shares;
create policy "owner manages shares" on public.device_shares for all
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
-- The person a device is shared with sees the share, and can remove it ("Leave").
drop policy if exists "see shares with me" on public.device_shares;
create policy "see shares with me" on public.device_shares for select using (email = (select public.jb_my_email()));
drop policy if exists "leave a share" on public.device_shares;
create policy "leave a share" on public.device_shares for delete using (email = (select public.jb_my_email()));
grant select, insert, update, delete on public.device_shares to authenticated;
revoke all on public.device_shares from anon;

-- Live values: viewers read, editors also write.
drop policy if exists "shared device state read" on public.device_state;
create policy "shared device state read" on public.device_state for select using (public.jb_can_view(device_id));
drop policy if exists "shared device state write" on public.device_state;
create policy "shared device state write" on public.device_state for insert with check (public.jb_can_edit(device_id));
drop policy if exists "shared device state update" on public.device_state;
create policy "shared device state update" on public.device_state for update
  using (public.jb_can_edit(device_id)) with check (public.jb_can_edit(device_id));

drop policy if exists "shared telemetry read" on public.telemetry;
create policy "shared telemetry read" on public.telemetry for select using (public.jb_can_view(device_id));

drop policy if exists "shared events read" on public.events;
create policy "shared events read" on public.events for select using (device_id is not null and public.jb_can_view(device_id));

drop policy if exists "shared photos read" on public.jb_photos;
create policy "shared photos read" on public.jb_photos for select using (device_id is not null and public.jb_can_view(device_id));
drop policy if exists "shared live read" on public.jb_cam_live;
create policy "shared live read" on public.jb_cam_live for select using (public.jb_can_view(device_id));

-- Camera files are stored as <owner>/<device>/<file>.
drop policy if exists "see shared camera pictures" on storage.objects;
create policy "see shared camera pictures" on storage.objects for select to authenticated
  using (bucket_id = 'camera'
         and (storage.foldername(name))[2] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         and public.jb_can_view(((storage.foldername(name))[2])::uuid));

-- ---------- Shared devices and projects, without secrets ----------

create or replace function public.jb_shared_devices()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', d.id, 'template_id', d.template_id, 'name', d.name, 'status', d.status,
           'last_seen_at', d.last_seen_at, 'firmware_version', d.firmware_version, 'chip', d.chip,
           'lat', d.lat, 'lng', d.lng, 'tags', d.tags, 'created_at', d.created_at,
           'shared_role', s.role, 'shared_by', coalesce(p.display_name, split_part(u.email, '@', 1)))
         order by d.name), '[]'::jsonb)
  from device_shares s
  join devices d on d.id = s.device_id
  left join jb_profiles p on p.id = d.owner_id
  left join auth.users u on u.id = d.owner_id
  where s.email = jb_my_email() and d.owner_id <> auth.uid()
$$;

create or replace function public.jb_shared_templates()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'name', t.name, 'description', t.description, 'hardware', t.hardware,
           'connection', t.connection, 'icon', t.icon, 'color', t.color,
           'datastreams', t.datastreams, 'widgets', t.widgets, 'created_at', t.created_at, 'shared', true)), '[]'::jsonb)
  from templates t
  where t.owner_id <> auth.uid()
    and t.id in (select d.template_id from device_shares s join devices d on d.id = s.device_id where s.email = jb_my_email())
$$;

/** The owner's list of people a device is shared with. */
create or replace function public.jb_device_shares(p_device uuid)
returns setof public.device_shares language sql stable security invoker set search_path = public as $$
  select * from device_shares where device_id = p_device order by created_at
$$;

revoke all on function public.jb_shared_devices(), public.jb_shared_templates() from public, anon;
grant execute on function public.jb_shared_devices(), public.jb_shared_templates(), public.jb_device_shares(uuid) to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.device_shares; exception when duplicate_object then null; end;
end $$;
