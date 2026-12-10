-- JBards IoT — AI agent: messages per minute (stops scripts or stuck apps from flooding the AI).
-- Used by the agent-chat function; the daily token limit is in 0009.

alter table public.jb_ai_usage
  add column if not exists minute_at timestamptz,
  add column if not exists minute_n  int not null default 0;

/** Counts one chat message. Returns false when the user sent more than p_per_min in the last minute. */
create or replace function public.jb_ai_rate_ok(p_owner uuid, p_per_min int)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  insert into jb_ai_usage (owner_id, day, minute_at, minute_n)
  values (p_owner, (now() at time zone 'utc')::date, now(), 1)
  on conflict (owner_id, day) do update set
    minute_n  = case when jb_ai_usage.minute_at is null or jb_ai_usage.minute_at < now() - interval '1 minute'
                     then 1 else jb_ai_usage.minute_n + 1 end,
    minute_at = case when jb_ai_usage.minute_at is null or jb_ai_usage.minute_at < now() - interval '1 minute'
                     then now() else jb_ai_usage.minute_at end
  returning minute_n into v_n;
  return v_n <= p_per_min;
end $$;

revoke all on function public.jb_ai_rate_ok(uuid, int) from public, anon, authenticated;
grant execute on function public.jb_ai_rate_ok(uuid, int) to service_role;
