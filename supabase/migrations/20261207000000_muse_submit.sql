-- New Horizon: Muse can approve and submit (Saran, 2026-12-02).
--
-- Reverses the earlier "only the user approves and submits" rule for Muse.
-- Muse acts only on work that is pending:
--   * muse_approve_resume: the newest draft resume of a role still in the
--     review queue (queued or carried_over), bound to the PDF hash Muse saw.
--   * muse_mark_submitted: an application in ready_for_user, after Muse itself
--     pressed Submit on the employer site. Nothing in the app submits; if a
--     CAPTCHA or code stops Muse, it leaves the application for the user.
-- Who did it is kept in approved_by / submitted_by and application_events.
-- The app ('app') still can never approve or submit.

alter table tailored_resumes drop constraint tailored_resumes_approved_by_check;
alter table tailored_resumes add constraint tailored_resumes_approved_by_check check (approved_by in ('user', 'muse'));

alter table applications drop constraint applications_submitted_by_check;
alter table applications drop constraint applications_submitted_by_user;
alter table applications add constraint applications_submitted_by_check check (submitted_by in ('user', 'muse'));
alter table applications add constraint applications_submitted_by_user check (
  status in ('preparing', 'ready_for_user', 'withdrawn') or (submitted_by is not null and submitted_at is not null)
);

alter table application_events drop constraint application_events_user_only;
alter table application_events add constraint application_events_user_only check (
  to_status not in ('submitted') or actor in ('user', 'muse')
);

create or replace function muse_approve_resume(p_role uuid, p_resume uuid, p_pdf_sha256 text) returns uuid
language plpgsql as $$
declare
  app_id uuid;
  prev   text;
begin
  perform 1 from roles where id = p_role and status in ('queued', 'carried_over') for update;
  if not found then
    raise exception 'role % is not in the review queue', p_role;
  end if;
  -- An application row means the user (or Muse) already reviewed this role.
  select status into prev from applications where role_id = p_role;
  if prev is not null and prev <> 'preparing' then
    raise exception 'role % already has an application in status %', p_role, prev;
  end if;
  update tailored_resumes
  set status = 'approved', approved_by = 'muse', approved_at = now(), approved_pdf_sha256 = p_pdf_sha256
  where id = p_resume and role_id = p_role and status = 'draft'
    and version = (select max(version) from tailored_resumes where role_id = p_role);
  if not found then
    raise exception 'resume % is not the newest draft of role %', p_resume, p_role;
  end if;
  insert into applications (role_id, tailored_resume_id, status)
  values (p_role, p_resume, 'ready_for_user')
  on conflict (role_id) do update set tailored_resume_id = excluded.tailored_resume_id, status = 'ready_for_user'
  returning id into app_id;
  insert into application_events (application_id, actor, from_status, to_status, note)
  values (app_id, 'muse', prev, 'ready_for_user', 'resume approved by Muse');
  return app_id;
end $$;

create or replace function muse_mark_submitted(p_application uuid, p_note text) returns void
language plpgsql as $$
begin
  update applications set status = 'submitted', submitted_by = 'muse', submitted_at = now()
  where id = p_application and status = 'ready_for_user';
  if not found then
    raise exception 'application % is not waiting to be submitted', p_application;
  end if;
  insert into application_events (application_id, actor, from_status, to_status, note)
  values (p_application, 'muse', 'ready_for_user', 'submitted', coalesce(p_note, 'Muse pressed Submit on the employer site'));
end $$;

-- Server (service role) only, like the user_* functions.
revoke execute on function muse_approve_resume(uuid, uuid, text) from public;
revoke execute on function muse_mark_submitted(uuid, text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function muse_approve_resume(uuid, uuid, text) from anon, authenticated;
    revoke execute on function muse_mark_submitted(uuid, text) from anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function muse_approve_resume(uuid, uuid, text) to service_role;
    grant execute on function muse_mark_submitted(uuid, text) to service_role;
  end if;
end $$;
