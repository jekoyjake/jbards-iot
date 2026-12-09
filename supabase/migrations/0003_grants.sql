-- =====================================================================
-- JBards IoT — explicit API grants.
-- Newer Supabase projects do not auto-grant new tables to the API roles.
-- Signed-in users (role `authenticated`) get table access; Row Level
-- Security still limits every row to its owner. Anonymous callers (boards)
-- get no table access at all: they only use device_connect / device_sync.
-- Safe to run more than once.
-- =====================================================================
grant usage on schema public to anon, authenticated;

grant select, insert, update, delete on
  public.jb_profiles, public.templates, public.devices, public.device_state,
  public.events, public.automations
to authenticated;

-- History is written by triggers only; users read it.
grant select on public.telemetry to authenticated;

grant execute on function public.telemetry_series(uuid, int, timestamptz, int) to authenticated;
grant execute on function public.device_sync(text, jsonb, timestamptz, jsonb) to anon, authenticated;
grant execute on function public.device_connect(text, text, text, text, jsonb) to anon, authenticated;
