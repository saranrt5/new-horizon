-- New Horizon: confirmations and weekly report (wave 2 item 8, M5).
--
-- app_record_confirmation: the extension reads the user's mailbox (read-only)
--   and the app matches an employer receipt email to a submitted application.
--   Moves submitted -> confirmed only, recorded as the app's.
-- overdue_confirmations: submitted more than 48 hours ago with no receipt matched.
-- weekly_funnel: per week, roles found -> queued -> approved -> submitted ->
--   confirmed -> interviews (the brief's metric), offers, rejections.

create or replace function app_record_confirmation(p_application uuid, p_ref text, p_at timestamptz, p_note text)
returns void
language plpgsql as $$
begin
  update applications set status = 'confirmed', confirmed_at = p_at, confirmation_ref = p_ref
  where id = p_application and status = 'submitted';
  if not found then
    raise exception 'application % is not waiting for a confirmation', p_application;
  end if;
  insert into application_events (application_id, actor, from_status, to_status, note)
  values (p_application, 'app', 'submitted', 'confirmed', p_note);
end $$;

-- One receipt email confirms one application, across checks too.
create unique index applications_confirmation_ref_unique on applications (confirmation_ref) where confirmation_ref is not null;

-- queue_date moves when a role carries over; keep the first one for the weekly count.
alter table roles add column first_queue_date date;
update roles set first_queue_date = queue_date where queue_date is not null;
create or replace function set_first_queue_date() returns trigger
language plpgsql as $$
begin
  if new.first_queue_date is null then
    new.first_queue_date := new.queue_date;
  end if;
  return new;
end $$;
create trigger roles_first_queue_date before insert or update of queue_date on roles
  for each row execute function set_first_queue_date();

create view overdue_confirmations with (security_invoker = true) as
select a.id as application_id, r.company, r.title, a.submitted_at
from applications a join roles r on r.id = a.role_id
where a.status = 'submitted' and a.confirmed_at is null and a.submitted_at < now() - interval '48 hours';

-- shortcut: weeks are Monday-start in the database time zone (UTC on Supabase); switch to Pacific if late-Sunday counts look off.
create view weekly_funnel with (security_invoker = true) as
with ev (week, stage, id) as (
  select date_trunc('week', discovered_at), 'found', id from roles
  union all select date_trunc('week', first_queue_date::timestamp), 'queued', id from roles where first_queue_date is not null
  union all select date_trunc('week', approved_at), 'approved', role_id from tailored_resumes where approved_at is not null
  union all select date_trunc('week', submitted_at), 'submitted', id from applications where submitted_at is not null
  union all select date_trunc('week', confirmed_at), 'confirmed', id from applications where confirmed_at is not null
  union all select date_trunc('week', created_at), to_status, application_id from application_events
    where to_status in ('interview', 'offer', 'rejected')
)
select week::date as week_start,
  count(distinct id) filter (where stage = 'found') as roles_found,
  count(distinct id) filter (where stage = 'queued') as queued,
  count(distinct id) filter (where stage = 'approved') as approved,
  count(distinct id) filter (where stage = 'submitted') as submitted,
  count(distinct id) filter (where stage = 'confirmed') as confirmed,
  count(distinct id) filter (where stage = 'interview') as interviews,
  count(distinct id) filter (where stage = 'offer') as offers,
  count(distinct id) filter (where stage = 'rejected') as rejections
from ev group by week order by week desc;

-- Server (service role) only.
revoke execute on function app_record_confirmation(uuid, text, timestamptz, text) from public;
revoke all on overdue_confirmations, weekly_funnel from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function app_record_confirmation(uuid, text, timestamptz, text) from anon, authenticated;
    revoke all on overdue_confirmations, weekly_funnel from anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function app_record_confirmation(uuid, text, timestamptz, text) to service_role;
    grant select on overdue_confirmations, weekly_funnel to service_role;
  end if;
end $$;
