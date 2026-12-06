alter table app_settings add column weekly_interview_target integer not null default 3 check (weekly_interview_target between 1 and 50);
alter table applications add column filing_claim uuid,
  add constraint extension_submission_requires_claim check (submitted_by is distinct from 'extension' or filing_claim is not null),
  add constraint filing_one_owner check (filing_claim is null or muse_handoff_at is null);
alter table applications drop constraint applications_submitted_by_check;
alter table applications add constraint applications_submitted_by_check check (submitted_by in ('user','muse','extension'));
alter table application_events drop constraint application_events_user_only;
alter table application_events add constraint application_events_user_only check (to_status <> 'submitted' or actor in ('user','muse') or (actor = 'app' and note is not null and note = 'Approved extension filing acknowledged by employer form'));

-- A lost response keeps the claim. An operator can reconcile it using a real employer receipt.
create function claim_extension_filing(p_application uuid, p_resume uuid, p_hash text, p_url text)
returns uuid language plpgsql set search_path = public as $$
declare claim uuid := gen_random_uuid();
begin
  update applications a set filing_claim = claim
    from tailored_resumes t, roles r
    where a.id = p_application and a.role_id = r.id and t.role_id = r.id
      and a.tailored_resume_id = p_resume and t.id = p_resume
      and t.status = 'approved' and t.approved_pdf_sha256 = p_hash and t.pdf_sha256 = p_hash
      and coalesce(r.apply_url,r.jd_url) = p_url and a.status = 'ready_for_user'
      and a.muse_handoff_at is null and a.filing_claim is null;
  if not found then raise exception 'Filing is unavailable or already attempted'; end if;
  insert into application_events(application_id,actor,from_status,to_status,note)
    values(p_application,'user','ready_for_user','ready_for_user','Authorized one extension filing for resume ' || p_resume || ' SHA-256 ' || p_hash);
  return claim;
end $$;

create function finish_extension_filing(p_application uuid, p_claim uuid)
returns void language plpgsql set search_path = public as $$
begin
  update applications set status='submitted', submitted_by='extension', submitted_at=now()
    where id=p_application and filing_claim=p_claim and status='ready_for_user';
  if not found then raise exception 'No pending filing with that claim'; end if;
  insert into application_events(application_id,actor,from_status,to_status,note)
    values(p_application,'app','ready_for_user','submitted','Approved extension filing acknowledged by employer form');
end $$;
revoke all on function claim_extension_filing(uuid,uuid,text,text), finish_extension_filing(uuid,uuid) from public;
do $$ begin
  if exists(select 1 from pg_roles where rolname='anon') then
    revoke all on function claim_extension_filing(uuid,uuid,text,text), finish_extension_filing(uuid,uuid) from anon,authenticated;
    grant execute on function claim_extension_filing(uuid,uuid,text,text), finish_extension_filing(uuid,uuid) to service_role;
  end if;
end $$;

-- An on-demand first draft uses one unfiled, recently scored role and the usual tailoring limits.
create function queue_first_v2_role() returns uuid language plpgsql set search_path=public as $$
declare picked uuid; cfg app_settings%rowtype;
begin
  select * into strict cfg from app_settings where id for update;
  if cfg.daily_tailoring_limit <= 0 or exists(select 1 from tailored_resumes where prompt_version='tailor-v5.1-prompt-v2')
    or exists(select 1 from roles r where status in ('queued','carried_over') and not exists(select 1 from applications a where a.role_id=r.id))
  then raise exception 'Use the existing review queue or check the tailoring limit'; end if;
  select r.id into picked from roles r
  join lateral (select score from scores where role_id=r.id and stage='pre_tailor' order by created_at desc limit 1) s on true
  where r.status='new' and r.discovered_at >= now()-interval '14 days' and length(trim(r.jd_text))>0
    and ((r.geography in ('bay_area','silicon_valley','usa') and cfg.us_daily_roles>0) or
         (r.geography not in ('bay_area','silicon_valley','usa') and s.score>cfg.non_us_min_fit_score and cfg.non_us_daily_roles_per_geo>0))
    and not exists(select 1 from applications a where a.role_id=r.id)
    and not exists(select 1 from tailored_resumes t where t.role_id=r.id)
  order by (r.added_by='user') desc, (r.geography in ('bay_area','silicon_valley','usa')) desc, s.score desc, r.id limit 1 for update of r;
  if picked is null then raise exception 'No eligible scored role available'; end if;
  update roles set status='queued', queue_rank=1, queue_date=(now() at time zone 'America/Los_Angeles')::date where id=picked;
  return picked;
end $$;
revoke all on function queue_first_v2_role() from public;
do $$ begin
  if exists(select 1 from pg_roles where rolname='anon') then
    revoke all on function queue_first_v2_role() from anon,authenticated;
    grant execute on function queue_first_v2_role() to service_role;
  end if;
end $$;

-- Use the existing collector's Vault integration for timely handoff nudges.
-- The daily Vercel watchdog also checks the final tailoring slot independently.
do $$ begin
  if exists (select 1 from pg_extension where extname='pg_cron')
     and exists (select 1 from pg_extension where extname='pg_net')
     and to_regclass('vault.decrypted_secrets') is not null then
    perform cron.schedule('new-horizon-handoff-watch','15 * * * *',$job$
      select net.http_get(
        url := 'https://new-horizon-rose.vercel.app/api/cron/watch',
        headers := jsonb_build_object('Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='cron_secret')),
        timeout_milliseconds := 60000)
      where exists(select 1 from public.applications where status='ready_for_user' and muse_handoff_at <= now()-interval '4 hours');
    $job$);
  end if;
end $$;

create function protect_filing_claim() returns trigger language plpgsql as $$
begin
  if old.filing_claim is not null and
    (new.filing_claim is distinct from old.filing_claim or new.role_id <> old.role_id or
     new.tailored_resume_id is distinct from old.tailored_resume_id) then
    raise exception 'Reconcile the existing filing before changing the approved package';
  end if;
  return new;
end $$;
create trigger protect_filing_claim before update on applications for each row execute function protect_filing_claim();
