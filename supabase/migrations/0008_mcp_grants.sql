-- The MCP Edge Function reads and writes tables as service_role and checks the
-- owner itself (supabase/functions/mcp/tools.ts). This project does not give new
-- tables to service_role automatically, so grant them here. service_role is only
-- used on the server; browsers and boards never get it.
grant usage on schema public to service_role;

grant select, insert, update, delete on
  public.templates,
  public.devices,
  public.device_state,
  public.events,
  public.automations,
  public.api_tokens
to service_role;

grant select on public.telemetry to service_role;
grant execute on function public.telemetry_series(uuid, int, timestamptz, int) to service_role;
