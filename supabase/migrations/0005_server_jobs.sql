-- =====================================================================
-- Server jobs: turns on the automation features that run on a timer or
-- call out to the internet.
--   pg_cron → schedule automations, "device went offline" alerts, cleanup
--   pg_net  → webhook actions
-- Safe to run more than once.
-- =====================================================================
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net  with schema extensions;

grant usage on schema cron to postgres;

-- Webhooks: only https:// to a public domain name. pg_net sends from inside the
-- database server, so raw IP addresses and local names are refused.
create or replace function public.jb_webhook_url_ok(p_url text)
returns boolean language sql immutable as $$
  select coalesce(
         p_url !~ '[@\s\\]'
     and lower(substring(p_url from '^[hH][tT][tT][pP][sS]://([^:/?#]+)(?::[0-9]{1,5})?(?:[/?#]|$)'))
           ~ '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$'
     and lower(substring(p_url from '^[hH][tT][tT][pP][sS]://([^:/?#]+)'))
           !~ '(^|\.)(localhost|local|internal|lan|home|corp|intranet|localdomain)$',
         false)
$$;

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
      when 'webhook' then
        if not public.jb_webhook_url_ok(act->>'url') then
          insert into events (owner_id, device_id, level, code, message)
          values (a.owner_id, p_device, 'warning', 'WEBHOOK_FAILED',
                  'Webhook for "' || a.name || '" not sent: use a public https:// address');
        else
          begin
            -- Queued now, sent by pg_net in the background right after this change is saved.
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

-- Jobs (same name = replaced, so re-running this file doesn't duplicate them).
select cron.schedule('jb-offline',   '* * * * *',  $$select public.mark_offline_devices(60)$$);
select cron.schedule('jb-schedules', '* * * * *',  $$select public.run_scheduled_automations()$$);
select cron.schedule('jb-retention', '15 3 * * *', $$select public.prune_telemetry(30)$$);
-- pg_cron logs every run (two jobs a minute): keep one week of it.
-- (pg_net clears its own log after a few hours.)
select cron.schedule('jb-job-log-cleanup', '30 3 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$);
