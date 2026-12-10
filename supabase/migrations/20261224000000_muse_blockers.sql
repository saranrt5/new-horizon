-- Muse can stop on a handed-off application and hand it back with the reason (CAPTCHA, a question only Saran can
-- answer, a login). The application returns to Saran's Submit sitting with the reason shown; handing it off again clears it.
alter table applications
  add column blocker text check (char_length(blocker) <= 1000),
  add column blocker_at timestamptz;

create or replace function muse_flag_blocker(p_application uuid, p_reason text) returns void
language plpgsql as $$
begin
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'a reason is required';
  end if;
  update applications set muse_handoff_at = null, blocker = left(btrim(p_reason), 1000), blocker_at = now()
  where id = p_application and status = 'ready_for_user' and muse_handoff_at is not null;
  if not found then
    raise exception 'application % is not handed off to Muse and waiting to be submitted', p_application;
  end if;
  insert into application_events (application_id, actor, from_status, to_status, note)
  values (p_application, 'muse', 'ready_for_user', 'ready_for_user', 'Muse handed it back: ' || left(btrim(p_reason), 300));
end $$;

create or replace function user_handoff_to_muse(p_application uuid) returns void
language plpgsql as $$
begin
  update applications set muse_handoff_at = now(), blocker = null, blocker_at = null
  where id = p_application and status = 'ready_for_user' and muse_handoff_at is null;
  if not found then
    raise exception 'application % is not waiting for the user, or is already handed off', p_application;
  end if;
  insert into application_events (application_id, actor, from_status, to_status, note)
  values (p_application, 'user', 'ready_for_user', 'ready_for_user', 'handed off to Muse to submit');
end $$;

revoke execute on function muse_flag_blocker(uuid, text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function muse_flag_blocker(uuid, text) from anon, authenticated;
  end if;
end $$;
