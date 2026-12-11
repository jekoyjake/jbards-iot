-- =====================================================================
-- JBards IoT — paying for Pro (GCash / GoTyme with proof), admin accounts.
--
--   1. The user picks a duration and a payment method, pays in their GCash / GoTyme app,
--      uploads a screenshot (proof) with the reference number and presses Pay.
--   2. The payment is "pending" until an admin checks it on the Admin page.
--   3. Approve: the account is Pro until the paid time ends (it is added to any time left).
--      Reject: the user sees the reason and can try again.
--
-- Make the first admin (SQL editor):  select jb_make_admin('you@example.com');
-- After that, admins manage everything from the app (Admin page).
-- =====================================================================

-- ---------- Pro until a date (null = no end, e.g. given by hand) ----------
alter table public.jb_profiles
  add column if not exists pro_until timestamptz,
  add column if not exists suspended boolean not null default false;

create or replace function public.jb_plan_of(p_owner uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select case when plan = 'pro' and (pro_until is null or pro_until > now()) then 'pro' else 'free' end
                   from jb_profiles where id = p_owner), 'free')
$$;

-- ---------- Admins ----------
create table if not exists public.jb_admins (
  user_id  uuid primary key references auth.users on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.jb_admins enable row level security;   -- no policies: read only through jb_is_admin()

create or replace function public.jb_is_admin(p_uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select p_uid is not null and exists (select 1 from jb_admins where user_id = p_uid)
$$;

/** SQL editor only: make someone an admin (or remove: jb_make_admin(email, false)). */
create or replace function public.jb_make_admin(p_email text, p_on boolean default true)
returns text language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from auth.users where lower(email) = lower(p_email);
  if v_id is null then raise exception 'No account with the email %', p_email; end if;
  if p_on then insert into jb_admins (user_id) values (v_id) on conflict do nothing;
  else delete from jb_admins where user_id = v_id; end if;
  return p_email || case when p_on then ' is now an admin' else ' is no longer an admin' end;
end $$;

-- ---------- What admins did (who approved what, plan changes, suspensions) ----------
create table if not exists public.jb_admin_log (
  id         bigint generated always as identity primary key,
  admin_id   uuid references auth.users on delete set null,
  action     text not null,
  target_id  uuid,
  detail     text not null default '',
  created_at timestamptz not null default now()
);
alter table public.jb_admin_log enable row level security;
drop policy if exists "admins read the log" on public.jb_admin_log;
create policy "admins read the log" on public.jb_admin_log for select using (jb_is_admin());

create or replace function public.jb_log(p_action text, p_target uuid, p_detail text)
returns void language sql security definer set search_path = public as $$
  insert into jb_admin_log (admin_id, action, target_id, detail) values (auth.uid(), p_action, p_target, left(coalesce(p_detail, ''), 500))
$$;

-- ---------- Prices and payment accounts (one row, edited by admins) ----------
create table if not exists public.jb_billing (
  id         int primary key default 1 check (id = 1),
  currency   text not null default 'PHP',
  prices     jsonb not null,   -- [ { "months": 1, "amount": 199 }, … ]
  methods    jsonb not null,   -- [ { "id": "gcash", "name": "GCash", "accountName": "", "number": "", "qrUrl": null, "note": "", "enabled": false }, … ]
  updated_at timestamptz not null default now()
);
insert into public.jb_billing (id, prices, methods) values (1,
  '[{"months": 1, "amount": 199}, {"months": 3, "amount": 549}, {"months": 12, "amount": 1990}]',
  '[{"id": "gcash", "name": "GCash", "accountName": "", "number": "", "qrUrl": null, "note": "", "enabled": false},
    {"id": "gotyme", "name": "GoTyme Bank", "accountName": "", "number": "", "qrUrl": null, "note": "", "enabled": false}]')
on conflict (id) do nothing;
alter table public.jb_billing enable row level security;
drop policy if exists "signed-in users read prices" on public.jb_billing;
create policy "signed-in users read prices" on public.jb_billing for select using (auth.uid() is not null);

-- ---------- Payments ----------
create table if not exists public.jb_payments (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references auth.users on delete cascade,
  method      text not null,
  months      int not null check (months between 1 and 36),
  amount      numeric(10, 2) not null check (amount > 0),
  currency    text not null default 'PHP',
  reference   text not null,
  proof_path  text not null,
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  note        text,                       -- why it was rejected (shown to the user)
  created_at  timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users on delete set null,
  pro_until   timestamptz                 -- Pro end date given by this payment
);
create index if not exists jb_payments_owner_idx on public.jb_payments (owner_id, created_at desc);
create index if not exists jb_payments_status_idx on public.jb_payments (status, created_at);
-- One reference number can't pay twice.
create unique index if not exists jb_payments_reference_uq on public.jb_payments (method, lower(reference)) where status in ('pending', 'approved');
alter table public.jb_payments enable row level security;
drop policy if exists "own payments, admins all" on public.jb_payments;
create policy "own payments, admins all" on public.jb_payments for select using (owner_id = (select auth.uid()) or jb_is_admin());

-- Live status in the app (pending → approved).
do $$ begin
  alter publication supabase_realtime add table public.jb_payments;
exception when duplicate_object then null; when undefined_object then null; end $$;

-- ---------- Proof screenshots (private) and QR codes (public) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-proofs', 'payment-proofs', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('billing', 'billing', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "upload own proof" on storage.objects;
create policy "upload own proof" on storage.objects for insert to authenticated
  with check (bucket_id = 'payment-proofs' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "see own proof, admins all" on storage.objects;
create policy "see own proof, admins all" on storage.objects for select to authenticated
  using (bucket_id = 'payment-proofs' and ((storage.foldername(name))[1] = (select auth.uid())::text or jb_is_admin()));
drop policy if exists "admins manage QR codes" on storage.objects;
create policy "admins manage QR codes" on storage.objects for all to authenticated
  using (bucket_id = 'billing' and jb_is_admin()) with check (bucket_id = 'billing' and jb_is_admin());

-- ---------- The user: pay, cancel ----------
create or replace function public.jb_submit_payment(p_method text, p_months int, p_reference text, p_proof_path text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_b jb_billing;
  v_amount numeric;
  v_ref text := upper(regexp_replace(coalesce(p_reference, ''), '\s', '', 'g'));
  v_row jb_payments;
begin
  if v_uid is null then raise exception 'Please sign in again.'; end if;
  select * into v_b from jb_billing where id = 1;
  if not exists (select 1 from jsonb_array_elements(v_b.methods) m where m->>'id' = p_method and (m->>'enabled')::boolean) then
    raise exception 'That payment method is not available right now.';
  end if;
  select (p->>'amount')::numeric into v_amount from jsonb_array_elements(v_b.prices) p where (p->>'months')::int = p_months;
  if v_amount is null then raise exception 'Pick one of the listed plans.'; end if;
  if v_ref !~ '^[A-Z0-9-]{6,40}$' then raise exception 'Enter the reference number from your receipt (6–40 letters or numbers).'; end if;
  if p_proof_path is null or p_proof_path not like v_uid::text || '/%' then raise exception 'Upload a screenshot of your payment first.'; end if;
  if exists (select 1 from jb_payments where owner_id = v_uid and status = 'pending') then
    raise exception 'You already have a payment waiting for review.';
  end if;
  if (select count(*) from jb_payments where owner_id = v_uid and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Too many payments today. Please contact the JBards IoT team.';
  end if;
  if exists (select 1 from jb_payments where method = p_method and lower(reference) = lower(v_ref) and status in ('pending', 'approved')) then
    raise exception 'This reference number was already used.';
  end if;
  insert into jb_payments (owner_id, method, months, amount, currency, reference, proof_path)
  values (v_uid, p_method, p_months, v_amount, v_b.currency, v_ref, p_proof_path)
  returning * into v_row;
  return to_jsonb(v_row);
end $$;

create or replace function public.jb_cancel_payment(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update jb_payments set status = 'cancelled' where id = p_id and owner_id = auth.uid() and status = 'pending';
  if not found then raise exception 'This payment can no longer be cancelled.'; end if;
end $$;

-- ---------- Admins: review payments ----------
create or replace function public.jb_review_payment(p_id uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v jb_payments;
  v_until timestamptz;
  v_prof jb_profiles;
begin
  if not jb_is_admin() then raise exception 'Admins only.'; end if;
  select * into v from jb_payments where id = p_id for update;
  if v.id is null then raise exception 'Payment not found.'; end if;
  if v.status <> 'pending' then raise exception 'This payment was already %.', v.status; end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then raise exception 'Write the reason, so the user knows what to fix.'; end if;

  if p_approve then
    select * into v_prof from jb_profiles where id = v.owner_id;
    if v_prof.plan = 'pro' and v_prof.pro_until is null and v_prof.id is not null then
      v_until := null;   -- already Pro with no end date: stays that way
    else
      v_until := greatest(coalesce(case when v_prof.plan = 'pro' then v_prof.pro_until end, now()), now()) + make_interval(months => v.months);
    end if;
    insert into jb_profiles (id, plan, pro_until) values (v.owner_id, 'pro', v_until)
    on conflict (id) do update set plan = 'pro', pro_until = excluded.pro_until;
    update jb_payments set status = 'approved', reviewed_at = now(), reviewed_by = auth.uid(), pro_until = v_until, note = nullif(trim(p_note), '')
    where id = p_id returning * into v;
    insert into events (owner_id, level, code, message)
    values (v.owner_id, 'info', 'PAYMENT_APPROVED', 'Payment approved: you are on Pro' ||
            coalesce(' until ' || to_char(v_until at time zone 'Asia/Manila', 'Mon DD, YYYY'), '') || '. Thank you!');
    perform jb_log('approve_payment', v.owner_id, v.method || ' ' || v.amount || ' ' || v.currency || ', ' || v.months || ' month(s), ref ' || v.reference);
  else
    update jb_payments set status = 'rejected', reviewed_at = now(), reviewed_by = auth.uid(), note = left(trim(p_note), 300)
    where id = p_id returning * into v;
    insert into events (owner_id, level, code, message)
    values (v.owner_id, 'warning', 'PAYMENT_REJECTED', 'Payment not approved: ' || v.note);
    perform jb_log('reject_payment', v.owner_id, 'ref ' || v.reference || ': ' || v.note);
  end if;
  return to_jsonb(v);
end $$;

/** Payments for the Admin page, with the payer's email and name. */
create or replace function public.jb_admin_payments(p_status text default null, p_limit int default 100)
returns table (id uuid, owner_id uuid, email text, display_name text, method text, months int, amount numeric, currency text,
               reference text, proof_path text, status text, note text, created_at timestamptz, reviewed_at timestamptz, pro_until timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not jb_is_admin() then raise exception 'Admins only.'; end if;
  return query
    select p.id, p.owner_id, u.email::text, pr.display_name, p.method, p.months, p.amount, p.currency,
           p.reference, p.proof_path, p.status, p.note, p.created_at, p.reviewed_at, p.pro_until
    from jb_payments p
    join auth.users u on u.id = p.owner_id
    left join jb_profiles pr on pr.id = p.owner_id
    where p_status is null or p.status = p_status
    order by (p.status = 'pending') desc, case when p.status = 'pending' then p.created_at end asc, p.created_at desc
    limit least(greatest(p_limit, 1), 500);
end $$;

-- ---------- Admins: users ----------
create or replace function public.jb_admin_users(p_search text default null, p_limit int default 200)
returns table (id uuid, email text, display_name text, plan text, pro_until timestamptz, is_admin boolean, suspended boolean,
               created_at timestamptz, last_sign_in_at timestamptz, projects int, devices int, messages bigint, paid numeric)
language plpgsql stable security definer set search_path = public as $$
declare v_q text := '%' || lower(coalesce(trim(p_search), '')) || '%';
begin
  if not jb_is_admin() then raise exception 'Admins only.'; end if;
  return query
    select u.id, u.email::text, pr.display_name, jb_plan_of(u.id), pr.pro_until,
           exists (select 1 from jb_admins a where a.user_id = u.id), coalesce(pr.suspended, false),
           u.created_at, u.last_sign_in_at,
           (select count(*)::int from templates t where t.owner_id = u.id),
           (select count(*)::int from devices d where d.owner_id = u.id),
           coalesce((select us.messages from jb_usage us where us.owner_id = u.id and us.month = date_trunc('month', now())::date), 0)::bigint,
           coalesce((select sum(p.amount) from jb_payments p where p.owner_id = u.id and p.status = 'approved'), 0)
    from auth.users u
    left join jb_profiles pr on pr.id = u.id
    where lower(u.email) like v_q or lower(coalesce(pr.display_name, '')) like v_q
    order by u.created_at desc
    limit least(greatest(p_limit, 1), 1000);
end $$;

/** Give Pro for some months (added to time left), Pro with no end (p_months null), or back to Free. */
create or replace function public.jb_admin_set_plan(p_user uuid, p_plan text, p_months int default null)
returns text language plpgsql security definer set search_path = public as $$
declare v_until timestamptz; v_prof jb_profiles;
begin
  if not jb_is_admin() then raise exception 'Admins only.'; end if;
  if p_plan not in ('free', 'pro') then raise exception 'plan must be free or pro'; end if;
  if p_months is not null and (p_months < 1 or p_months > 120) then raise exception 'months must be 1–120'; end if;
  select * into v_prof from jb_profiles where id = p_user;
  if p_plan = 'pro' and p_months is not null then
    v_until := greatest(coalesce(case when jb_plan_of(p_user) = 'pro' then v_prof.pro_until end, now()), now()) + make_interval(months => p_months);
  end if;
  insert into jb_profiles (id, plan, pro_until) values (p_user, p_plan, v_until)
  on conflict (id) do update set plan = excluded.plan, pro_until = excluded.pro_until;
  perform jb_log('set_plan', p_user, p_plan || coalesce(' until ' || v_until::date, case when p_plan = 'pro' then ' (no end date)' else '' end));
  return 'ok';
end $$;

/** Suspend: the person can't sign in (and is signed out within the hour). Admins can't be suspended. */
create or replace function public.jb_admin_suspend(p_user uuid, p_on boolean)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not jb_is_admin() then raise exception 'Admins only.'; end if;
  if p_user = auth.uid() then raise exception 'You can''t suspend yourself.'; end if;
  if p_on and jb_is_admin(p_user) then raise exception 'Remove the admin role first.'; end if;
  insert into jb_profiles (id, suspended) values (p_user, p_on)
  on conflict (id) do update set suspended = excluded.suspended;
  begin
    update auth.users set banned_until = case when p_on then now() + interval '100 years' else null end where id = p_user;
  exception when others then null;   -- the app still signs them out (jb_my_plan reports suspended)
  end;
  perform jb_log(case when p_on then 'suspend' else 'unsuspend' end, p_user, '');
  return 'ok';
end $$;

/** Admins: prices and payment accounts. */
create or replace function public.jb_admin_save_billing(p_prices jsonb, p_methods jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not jb_is_admin() then raise exception 'Admins only.'; end if;
  if jsonb_typeof(p_prices) <> 'array' or jsonb_array_length(p_prices) not between 1 and 6
     or exists (select 1 from jsonb_array_elements(p_prices) p
                where coalesce((p->>'months')::int, 0) not between 1 and 36 or coalesce((p->>'amount')::numeric, 0) <= 0) then
    raise exception 'Prices: 1–6 options, each with months (1–36) and an amount above 0.';
  end if;
  if jsonb_typeof(p_methods) <> 'array' or jsonb_array_length(p_methods) not between 1 and 6
     or exists (select 1 from jsonb_array_elements(p_methods) m
                where coalesce(m->>'id', '') !~ '^[a-z0-9_]{2,20}$' or coalesce(trim(m->>'name'), '') = ''
                   or ((m->>'enabled')::boolean and (coalesce(trim(m->>'number'), '') = '' or coalesce(trim(m->>'accountName'), '') = ''))) then
    raise exception 'Payment methods: each needs a name, and an account name and number before it can be turned on.';
  end if;
  update jb_billing set prices = p_prices, methods = p_methods, updated_at = now() where id = 1;
  perform jb_log('billing_settings', null, '');
end $$;

/** Numbers for the Admin page. */
create or replace function public.jb_admin_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not jb_is_admin() then raise exception 'Admins only.'; end if;
  return jsonb_build_object(
    'users',        (select count(*) from auth.users),
    'new_users_7d', (select count(*) from auth.users where created_at > now() - interval '7 days'),
    'pro',          (select count(*) from jb_profiles where plan = 'pro' and (pro_until is null or pro_until > now())),
    'pending',      (select count(*) from jb_payments where status = 'pending'),
    'revenue_month', coalesce((select sum(amount) from jb_payments where status = 'approved' and reviewed_at >= date_trunc('month', now())), 0),
    'revenue_total', coalesce((select sum(amount) from jb_payments where status = 'approved'), 0),
    'devices',      (select count(*) from devices),
    'online',       (select count(*) from devices where status = 'online')
  );
end $$;

-- ---------- What the app reads for itself ----------
create or replace function public.jb_my_plan()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'plan',      jb_plan_of(auth.uid()),
    'limits',    jb_plan_limits(jb_plan_of(auth.uid())),
    'pro_until', (select pro_until from jb_profiles where id = auth.uid() and plan = 'pro'),
    'is_admin',  jb_is_admin(),
    'suspended', coalesce((select suspended from jb_profiles where id = auth.uid()), false),
    'month',     date_trunc('month', now())::date,
    'messages',  coalesce((select messages from jb_usage where owner_id = auth.uid() and month = date_trunc('month', now())::date), 0),
    'day',       (now() at time zone 'utc')::date,
    'ai_tokens', coalesce((select tokens from jb_ai_usage where owner_id = auth.uid() and day = (now() at time zone 'utc')::date), 0),
    'ai_cost',   coalesce((select cost_usd from jb_ai_usage where owner_id = auth.uid() and day = (now() at time zone 'utc')::date), 0)
  )
$$;

-- jb_set_plan (SQL editor) now means "Pro with no end date".
create or replace function public.jb_set_plan(p_email text, p_plan text)
returns text language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_plan not in ('free', 'pro') then raise exception 'plan must be free or pro'; end if;
  select id into v_id from auth.users where lower(email) = lower(p_email);
  if v_id is null then raise exception 'No account with the email %', p_email; end if;
  insert into jb_profiles (id, plan, pro_until) values (v_id, p_plan, null)
  on conflict (id) do update set plan = excluded.plan, pro_until = null;
  return p_email || ' is now ' || p_plan;
end $$;

-- ---------- Grants ----------
revoke all on function public.jb_make_admin(text, boolean) from public, anon, authenticated;
revoke all on function public.jb_set_plan(text, text) from public, anon, authenticated;
revoke all on function public.jb_log(text, uuid, text) from public, anon, authenticated;
revoke all on function public.jb_submit_payment(text, int, text, text), public.jb_cancel_payment(uuid),
  public.jb_review_payment(uuid, boolean, text), public.jb_admin_payments(text, int), public.jb_admin_users(text, int),
  public.jb_admin_set_plan(uuid, text, int), public.jb_admin_suspend(uuid, boolean), public.jb_admin_save_billing(jsonb, jsonb),
  public.jb_admin_stats(), public.jb_is_admin(uuid) from public, anon;
grant execute on function public.jb_submit_payment(text, int, text, text), public.jb_cancel_payment(uuid),
  public.jb_review_payment(uuid, boolean, text), public.jb_admin_payments(text, int), public.jb_admin_users(text, int),
  public.jb_admin_set_plan(uuid, text, int), public.jb_admin_suspend(uuid, boolean), public.jb_admin_save_billing(jsonb, jsonb),
  public.jb_admin_stats(), public.jb_is_admin(uuid) to authenticated;
grant select on public.jb_payments, public.jb_billing, public.jb_admin_log to authenticated;
grant select on public.jb_payments, public.jb_billing to service_role;
