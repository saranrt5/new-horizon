-- New Horizon's daily schedule, run by the database (pg_cron + pg_net), replacing the Vercel crons removed in #74.
-- Run once in the Supabase SQL editor, only after APP_RUNNING=1 is set in Vercel. Needs the Vault secret
-- cron_secret (same value as CRON_SECRET in Vercel), as for collect-schedule.sql.
-- The Pause switch in Settings stops every run without touching this schedule. Times are UTC (Pacific + 8 in winter).

create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.call_app(p_path text) returns void language sql as $$
  select net.http_get(
    url := 'https://new-horizon-rose.vercel.app' || p_path,
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    timeout_milliseconds := 300000
  );
$$;
revoke all on function public.call_app(text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.call_app(text) from anon, authenticated; end if;
end $$;

select cron.schedule('nh-discover', '0 10 * * *', $$ select public.call_app('/api/cron/discover') $$);       -- 2 AM PT: find new roles
select cron.schedule('nh-rank', '0 14 * * *', $$ select public.call_app('/api/cron/rank') $$);               -- 6 AM: rank and queue
select cron.schedule('nh-digest', '30 14 * * *', $$ select public.call_app('/api/cron/digest') $$);          -- 6:30 AM: morning digest
select cron.schedule('nh-tailor', '0 15 * * *', $$ select public.call_app('/api/cron/tailor') $$);           -- 7 AM: tailor
select cron.schedule('nh-tailor-rest', '0 18 * * *', $$ select public.call_app('/api/cron/tailor') $$);      -- 10 AM: tailor the rest
-- Collect finished batches every 5 minutes, only while one is pending (was collect-schedule.sql).
select cron.schedule('collect-tailoring', '*/5 * * * *', $$
  select public.call_app('/api/cron/collect') where exists (select 1 from public.tailoring_jobs where status = 'pending')
$$);

-- Check:   select jobname, schedule, active from cron.job order by jobname;
-- Results: select * from cron.job_run_details order by start_time desc limit 10;
-- Remove:  select cron.unschedule(j) from unnest(array['nh-discover','nh-rank','nh-digest','nh-tailor','nh-tailor-rest','collect-tailoring']) j;
