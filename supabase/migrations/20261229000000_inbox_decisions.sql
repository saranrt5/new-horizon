-- Inbox: you send an uploaded role straight to today's review queue (a filtered or skipped one too),
-- or skip a new one, without waiting for its score. Recorded as yours, like the other user_* functions.
create function user_queue_role(p_role uuid, p_date date) returns void
language plpgsql as $$
declare next_rank int;
begin
  perform pg_advisory_xact_lock(hashtext('queue:' || p_date::text)); -- two presses at once get different ranks
  select coalesce(max(queue_rank), 0) + 1 into next_rank from roles where queue_date = p_date;
  update roles set status = 'queued', filter_reason = null, queue_date = p_date, queue_rank = next_rank,
                   skipped_from = null, skipped_at = null
  where id = p_role and status in ('new', 'filtered', 'skipped', 'dropped');
  if not found then
    raise exception 'role % is already in review, or closed', p_role;
  end if;
end $$;

create function user_dismiss_role(p_role uuid) returns void
language plpgsql as $$
begin
  update roles set status = 'skipped', skipped_from = null, skipped_at = now()
  where id = p_role and status = 'new';
  if not found then
    raise exception 'role % is not new', p_role;
  end if;
end $$;

revoke execute on function user_queue_role(uuid, date) from public;
revoke execute on function user_dismiss_role(uuid) from public;
do $$ begin
  -- Supabase grants new functions to anon and authenticated by default.
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function user_queue_role(uuid, date) from anon, authenticated;
    revoke execute on function user_dismiss_role(uuid) from anon, authenticated;
  end if;
end $$;

-- The collector also runs while an upload's scores are out, not only while resumes are being tailored.
do $$ begin
  -- Test databases have no pg_cron: cron.job is only read inside the inner if, where it exists.
  if to_regclass('cron.job') is not null and exists (select 1 from pg_proc where proname = 'call_app') then
    if exists (select 1 from cron.job where jobname = 'collect-tailoring') then
      perform cron.schedule('collect-tailoring', '*/5 * * * *', $job$
        select public.call_app('/api/cron/collect')
        where exists (select 1 from public.tailoring_jobs where status = 'pending')
           or exists (select 1 from public.discovery_runs where status = 'scoring')
      $job$);
    end if;
  end if;
end $$;
