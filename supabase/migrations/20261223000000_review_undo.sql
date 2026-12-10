-- Review: a skip can be undone for an hour, and a draft can be thrown out to tailor the role again.
alter table roles add column skipped_from text check (skipped_from in ('queued', 'carried_over')),
  add column skipped_at timestamptz;

create or replace function user_skip_role(p_role uuid) returns void
language plpgsql as $$
begin
  update roles set skipped_from = status, skipped_at = now(), status = 'skipped'
  where id = p_role and status in ('queued', 'carried_over');
  if not found then
    raise exception 'role % is not in the review queue', p_role;
  end if;
end $$;

-- Back to where it was, only within an hour and only while nothing else has happened to it.
create or replace function user_unskip_role(p_role uuid) returns void
language plpgsql as $$
begin
  update roles set status = skipped_from, skipped_from = null, skipped_at = null
  where id = p_role and status = 'skipped' and skipped_from is not null and skipped_at > now() - interval '1 hour';
  if not found then
    raise exception 'role % was not skipped in the last hour', p_role;
  end if;
end $$;

-- Rejects the role's draft resumes and retires its failed tries, so the next tailoring batch starts it fresh.
-- Refused once a resume is approved: the approved PDF is what Apply and Muse work from.
create or replace function user_retailor_role(p_role uuid) returns void
language plpgsql as $$
begin
  if not exists (select 1 from roles where id = p_role and status in ('queued', 'carried_over')) then
    raise exception 'role % is not in the review queue', p_role;
  end if;
  if exists (select 1 from tailored_resumes where role_id = p_role and status = 'approved') then
    raise exception 'role % already has an approved resume', p_role;
  end if;
  if exists (select 1 from tailoring_jobs where role_id = p_role and status = 'pending') then
    raise exception 'role % is already being tailored', p_role;
  end if;
  update tailored_resumes set status = 'rejected' where role_id = p_role and status = 'draft';
  -- A done try keeps its link to the rejected draft; the app stops counting it once that draft is rejected.
  update tailoring_jobs set status = 'retired' where role_id = p_role and status in ('invalid', 'failed');
end $$;

revoke execute on function user_unskip_role(uuid), user_retailor_role(uuid) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function user_unskip_role(uuid), user_retailor_role(uuid) from anon, authenticated;
  end if;
end $$;
