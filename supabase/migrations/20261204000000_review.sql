-- New Horizon: review and apply screen (wave 2 item 5).
--
-- The user's three actions, each one atomic and recorded as the user's:
--   * user_approve_resume: approves the tailored resume the user looked at
--     (bound to that PDF's hash) and opens the application as ready_for_user.
--     An application row is what marks a queued role as reviewed, so it is
--     neither carried over nor dropped by the next rank run.
--   * user_skip_role: takes a role out of the queue.
--   * user_mark_submitted: records that the user pressed Submit on the
--     employer's site. Nothing in the app submits.
--
-- Only the review screen (behind the app password) calls these. Muse and the
-- autofill extension must never be given a path to them.

create or replace function user_approve_resume(p_role uuid, p_resume uuid, p_pdf_sha256 text) returns uuid
language plpgsql as $$
declare
  app_id uuid;
  prev   text;
begin
  update tailored_resumes
  set status = 'approved', approved_by = 'user', approved_at = now(), approved_pdf_sha256 = p_pdf_sha256
  where id = p_resume and role_id = p_role and status = 'draft';
  if not found then
    raise exception 'resume % is not a draft of role %', p_resume, p_role;
  end if;

  select status into prev from applications where role_id = p_role;
  if prev is not null and prev not in ('preparing', 'ready_for_user') then
    raise exception 'role % already has an application in status %', p_role, prev;
  end if;
  insert into applications (role_id, tailored_resume_id, status)
  values (p_role, p_resume, 'ready_for_user')
  on conflict (role_id) do update set tailored_resume_id = excluded.tailored_resume_id, status = 'ready_for_user'
  returning id into app_id;
  insert into application_events (application_id, actor, from_status, to_status, note)
  values (app_id, 'user', prev, 'ready_for_user', 'resume approved on review screen');
  return app_id;
end $$;

create or replace function user_skip_role(p_role uuid) returns void
language plpgsql as $$
begin
  update roles set status = 'skipped' where id = p_role and status in ('queued', 'carried_over');
  if not found then
    raise exception 'role % is not in the review queue', p_role;
  end if;
end $$;

create or replace function user_mark_submitted(p_application uuid) returns void
language plpgsql as $$
begin
  update applications set status = 'submitted', submitted_by = 'user', submitted_at = now()
  where id = p_application and status = 'ready_for_user';
  if not found then
    raise exception 'application % is not ready for the user', p_application;
  end if;
  insert into application_events (application_id, actor, from_status, to_status, note)
  values (p_application, 'user', 'ready_for_user', 'submitted', 'user pressed Submit on the employer site');
end $$;

-- Server (service role) only: never callable through the public API keys.
revoke execute on function user_approve_resume(uuid, uuid, text) from public;
revoke execute on function user_skip_role(uuid) from public;
revoke execute on function user_mark_submitted(uuid) from public;
do $$
begin
  -- Supabase grants new functions to anon and authenticated by default.
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function user_approve_resume(uuid, uuid, text) from anon, authenticated;
    revoke execute on function user_skip_role(uuid) from anon, authenticated;
    revoke execute on function user_mark_submitted(uuid) from anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function user_approve_resume(uuid, uuid, text) to service_role;
    grant execute on function user_skip_role(uuid) to service_role;
    grant execute on function user_mark_submitted(uuid) to service_role;
  end if;
end $$;
