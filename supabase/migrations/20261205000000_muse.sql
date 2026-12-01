-- New Horizon: Muse MCP endpoint (wave 2 item 7).
--
-- Muse can read roles, resume packages and status, add roles and update
-- tracking after the user has submitted. It can never approve a resume, open
-- an application or mark one submitted: those stay in the user_* functions,
-- which the MCP endpoint never calls, and the table checks already require
-- approved_by = 'user' and submitted_by = 'user'.
--
-- muse_update_tracking: moves a submitted application along (confirmed,
-- interview, offer, rejected) and/or adds a note, recorded as Muse's.

create or replace function muse_update_tracking(p_application uuid, p_status text, p_note text, p_confirmation_ref text)
returns text
language plpgsql as $$
declare
  prev text;
  next_status text;
begin
  if p_status is not null and p_status not in ('confirmed', 'interview', 'offer', 'rejected') then
    raise exception 'Muse cannot set status %: only confirmed, interview, offer or rejected', p_status;
  end if;
  select status into prev from applications where id = p_application for update;
  if prev is null then
    raise exception 'application % not found', p_application;
  end if;
  -- Tracking starts once the user has pressed Submit.
  if prev not in ('submitted', 'confirmed', 'interview', 'offer', 'rejected') then
    raise exception 'application % is %: Muse can track it only after the user submits', p_application, prev;
  end if;
  next_status := coalesce(p_status, prev);

  update applications
  set status = next_status,
      confirmed_at = case when next_status = 'confirmed' and confirmed_at is null then now() else confirmed_at end,
      confirmation_ref = coalesce(p_confirmation_ref, confirmation_ref),
      notes = case when p_note is null then notes else concat_ws(E'\n', notes, '[muse] ' || p_note) end
  where id = p_application;

  -- A note alone lives in applications.notes: an event to 'submitted' must be the user's.
  if p_status is not null then
    insert into application_events (application_id, actor, from_status, to_status, note)
    values (p_application, 'muse', prev, next_status, p_note);
  end if;
  return next_status;
end $$;

-- Server (service role) only, like the user_* functions.
revoke execute on function muse_update_tracking(uuid, text, text, text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function muse_update_tracking(uuid, text, text, text) from anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function muse_update_tracking(uuid, text, text, text) to service_role;
  end if;
end $$;
