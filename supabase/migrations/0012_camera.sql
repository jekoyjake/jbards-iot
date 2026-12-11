-- =====================================================================
-- Camera (ESP32-CAM and other ESP32 camera boards)
--   * Photos: taken from the app, from Logic on the board, or from Automations.
--     Kept 1 day on Free, 30 days on Pro, then removed.
--   * Live view: the board sends a new picture every half second or so while someone
--     watches. Only the newest live picture is kept (one file per device).
-- The board sends pictures to the device-api function (POST /photo), which checks
-- the device token here, stores the file in the private "camera" bucket and
-- removes expired photos.
-- Safe to run more than once.
-- =====================================================================

create table if not exists public.jb_photos (
  id          bigint generated always as identity primary key,
  owner_id    uuid not null references auth.users on delete cascade,
  device_id   uuid references public.devices on delete set null,
  path        text not null unique,
  bytes       integer not null default 0,
  reason      text,                                   -- "app", "logic", "automation"…
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index if not exists jb_photos_device_idx on public.jb_photos(device_id, created_at desc);
create index if not exists jb_photos_owner_day_idx on public.jb_photos(owner_id, created_at desc);
create index if not exists jb_photos_expires_idx on public.jb_photos(expires_at);
alter table public.jb_photos enable row level security;
drop policy if exists "own photos" on public.jb_photos;
create policy "own photos" on public.jb_photos for select using (owner_id = (select auth.uid()));

-- The newest live-view picture of each device. The app listens to this table.
create table if not exists public.jb_cam_live (
  device_id  uuid primary key references public.devices on delete cascade,
  owner_id   uuid not null references auth.users on delete cascade,
  path       text not null,
  seq        bigint not null default 0,
  at         timestamptz not null default now()
);
alter table public.jb_cam_live enable row level security;
drop policy if exists "own live pictures" on public.jb_cam_live;
create policy "own live pictures" on public.jb_cam_live for select using (owner_id = (select auth.uid()));

do $$ begin
  begin alter publication supabase_realtime add table public.jb_photos; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.jb_cam_live; exception when duplicate_object then null; end;
end $$;

-- Files: camera/<owner>/<device>/<time>.jpg and camera/<owner>/<device>/live.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('camera', 'camera', false, 600 * 1024, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "see own camera pictures" on storage.objects;
create policy "see own camera pictures" on storage.objects for select to authenticated
  using (bucket_id = 'camera' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "delete own photos" on storage.objects;
create policy "delete own photos" on storage.objects for delete to authenticated
  using (bucket_id = 'camera' and (storage.foldername(name))[1] = (select auth.uid())::text and name not like '%/live.jpg');

-- Photos of a deleted device expire right away (the next upload removes the files).
create or replace function public.jb_photos_device_gone()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update jb_photos set expires_at = now() where device_id = old.id;
  return old;
end $$;
drop trigger if exists jb_photos_device_gone on public.devices;
create trigger jb_photos_device_gone before delete on public.devices
  for each row execute function public.jb_photos_device_gone();

/** Photos a plan may take per day, and how long they are kept. */
create or replace function public.jb_camera_limits(p_owner uuid)
returns table (per_day integer, keep interval) language sql stable security definer set search_path = public as $$
  select case when jb_plan_of(p_owner) = 'pro' then 2000 else 100 end,
         case when jb_plan_of(p_owner) = 'pro' then interval '30 days' else interval '1 day' end
$$;

/**
 * device-api only (service role): a board wants to send a picture.
 * p_kind 'photo' → a new photo row (returns its file path), 'live' → the device's live picture.
 * Errors: 28000 bad token, 54000 too many photos today / live pictures too fast.
 */
create or replace function public.jb_camera_accept(p_token text, p_kind text, p_bytes integer, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d devices;
  lim record;
  v_path text;
  v_today integer;
  v_last timestamptz;
begin
  select * into d from devices where auth_token = p_token;
  if not found then raise exception 'Invalid device token' using errcode = '28000'; end if;
  if p_bytes is null or p_bytes <= 0 or p_bytes > 600 * 1024 then
    raise exception 'Picture too big (600 KB at most): use a smaller size or lower quality' using errcode = '22023';
  end if;
  if exists (select 1 from jb_profiles where id = d.owner_id and suspended) then
    raise exception 'Account suspended' using errcode = '28000';
  end if;
  select * into lim from jb_camera_limits(d.owner_id);

  if p_kind = 'live' then
    select at into v_last from jb_cam_live where device_id = d.id;
    if v_last is not null and v_last > now() - interval '300 milliseconds' then
      raise exception 'Live pictures too fast' using errcode = '54000';
    end if;
    v_path := d.owner_id || '/' || d.id || '/live.jpg';
    insert into jb_cam_live (device_id, owner_id, path, seq, at) values (d.id, d.owner_id, v_path, 0, now())
      on conflict (device_id) do update set at = now(), path = excluded.path, owner_id = excluded.owner_id;
    update devices set last_seen_at = now() where id = d.id;
    return jsonb_build_object('path', v_path, 'device_id', d.id);
  end if;

  if p_kind <> 'photo' then raise exception 'Unknown kind' using errcode = '22023'; end if;
  select count(*) into v_today from jb_photos where owner_id = d.owner_id and created_at > now() - interval '1 day';
  if v_today >= lim.per_day then
    raise exception 'Photo limit reached: % photos a day on your plan', lim.per_day using errcode = '54000';
  end if;
  v_path := d.owner_id || '/' || d.id || '/' || to_char(clock_timestamp() at time zone 'utc', 'YYYYMMDD-HH24MISS-MS') || '.jpg';
  insert into jb_photos (owner_id, device_id, path, bytes, reason, expires_at)
    values (d.owner_id, d.id, v_path, p_bytes, left(nullif(trim(p_reason), ''), 40), now() + lim.keep);
  return jsonb_build_object('path', v_path, 'device_id', d.id);
end $$;

/** device-api only: the live picture is saved: tell the app (it listens for a new seq). */
create or replace function public.jb_camera_live_ready(p_device uuid)
returns void language sql security definer set search_path = public as $$
  update jb_cam_live set seq = seq + 1 where device_id = p_device
$$;

/** device-api only: the upload failed, forget the row. */
create or replace function public.jb_camera_forget(p_path text)
returns void language sql security definer set search_path = public as $$
  delete from jb_photos where path = p_path
$$;

/** device-api only: expired photos to remove (their files first, then the rows). */
create or replace function public.jb_camera_expired(p_limit integer default 100)
returns setof text language sql stable security definer set search_path = public as $$
  select path from jb_photos where expires_at < now() order by expires_at limit least(greatest(p_limit, 1), 1000)
$$;
create or replace function public.jb_camera_drop(p_paths text[])
returns void language sql security definer set search_path = public as $$
  delete from jb_photos where path = any(p_paths) and expires_at < now()
$$;

/** The app: delete one of my photos. Returns the file path (the app removes the file). */
create or replace function public.jb_delete_photo(p_id bigint)
returns text language plpgsql security definer set search_path = public as $$
declare v_path text;
begin
  delete from jb_photos where id = p_id and owner_id = auth.uid() returning path into v_path;
  if v_path is null then raise exception 'Photo not found' using errcode = 'P0002'; end if;
  return v_path;
end $$;

revoke all on function public.jb_camera_accept(text, text, integer, text) from public, anon, authenticated;
revoke all on function public.jb_camera_forget(text) from public, anon, authenticated;
revoke all on function public.jb_camera_live_ready(uuid) from public, anon, authenticated;
grant execute on function public.jb_camera_live_ready(uuid) to service_role;
revoke all on function public.jb_camera_expired(integer) from public, anon, authenticated;
revoke all on function public.jb_camera_drop(text[]) from public, anon, authenticated;
revoke all on function public.jb_camera_limits(uuid) from public, anon;
grant execute on function public.jb_camera_accept(text, text, integer, text) to service_role;
grant execute on function public.jb_camera_forget(text) to service_role;
grant execute on function public.jb_camera_expired(integer) to service_role;
grant execute on function public.jb_camera_drop(text[]) to service_role;
grant execute on function public.jb_camera_limits(uuid) to authenticated, service_role;
revoke all on function public.jb_delete_photo(bigint) from public, anon;
grant execute on function public.jb_delete_photo(bigint) to authenticated;
grant select on public.jb_photos, public.jb_cam_live to authenticated;
