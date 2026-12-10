-- Superseded by schedule.sql, which schedules this job with the rest. Kept for reference.
-- Collect finished resumes within ~5 minutes instead of waiting for the next daily cron.
-- Run once in the Supabase dashboard (SQL editor). Claude batches have no "done" webhook, so the
-- database checks every 5 minutes and calls the app only while a tailoring job is pending.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1. Store the CRON_SECRET that is already set in Vercel (same value, not a new one). Run once.
-- Add the matching value in Supabase Vault under the name cron_secret.

-- 2. The schedule. Does nothing (no HTTP call) when no job is pending.
select cron.schedule('collect-tailoring', '*/5 * * * *', $$
  select net.http_get(
    url := 'https://new-horizon-rose.vercel.app/api/cron/collect',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    timeout_milliseconds := 60000
  )
  where exists (select 1 from public.tailoring_jobs where status = 'pending');
$$);

-- Check it ran:  select * from cron.job_run_details order by start_time desc limit 5;
-- Check the app answered:  select status_code, content from net._http_response order by created desc limit 5;
-- Turn it off:  select cron.unschedule('collect-tailoring');
