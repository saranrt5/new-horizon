-- Submit sitting: the user takes an application back from Muse (Take back on /apply).
create or replace function user_take_back_from_muse(p_application uuid) returns void
language plpgsql as $$
begin
  update applications set muse_handoff_at = null
  where id = p_application and status = 'ready_for_user' and muse_handoff_at is not null;
  if not found then
    raise exception 'application % is not with Muse, or was already submitted', p_application;
  end if;
  insert into application_events (application_id, actor, from_status, to_status, note)
  values (p_application, 'user', 'ready_for_user', 'ready_for_user', 'taken back from Muse');
end $$;

revoke execute on function user_take_back_from_muse(uuid) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function user_take_back_from_muse(uuid) from anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function user_take_back_from_muse(uuid) to service_role;
  end if;
end $$;
