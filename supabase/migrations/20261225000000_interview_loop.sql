-- Track: Saran can move an application after Submit (Muse already could), plan interview rounds, record offers,
-- send follow-ups, and confirm what the mailbox suggests. Nothing here changes a status on its own.

create or replace function user_update_tracking(p_application uuid, p_status text, p_note text) returns text
language plpgsql as $$
declare
  prev text;
begin
  if p_status not in ('confirmed', 'interview', 'offer', 'rejected', 'withdrawn') then
    raise exception 'status % cannot be set here', p_status;
  end if;
  select status into prev from applications where id = p_application for update;
  if prev is null then
    raise exception 'application % not found', p_application;
  end if;
  if prev not in ('submitted', 'confirmed', 'interview', 'offer', 'rejected') then
    raise exception 'application % is %: tracking starts after Submit', p_application, prev;
  end if;
  update applications
  set status = p_status,
      confirmed_at = case when p_status = 'confirmed' and confirmed_at is null then now() else confirmed_at end,
      notes = case when p_note is null then notes else concat_ws(E'\n', notes, '[user] ' || p_note) end
  where id = p_application;
  insert into application_events (application_id, actor, from_status, to_status, note)
  values (p_application, 'user', prev, p_status, p_note);
  return p_status;
end $$;

create table interview_rounds (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references applications (id) on delete cascade,
  stage text not null check (stage in ('recruiter', 'hiring_manager', 'technical', 'case', 'panel', 'onsite', 'final', 'other')),
  scheduled_at timestamptz,
  interviewer text check (char_length(interviewer) <= 200),
  status text not null default 'scheduled' check (status in ('scheduled', 'done', 'cancelled')),
  star_refs text[] not null default '{}' check (cardinality(star_refs) <= 12),
  debrief text check (char_length(debrief) <= 4000),
  prep_brief text check (char_length(prep_brief) <= 12000),
  thank_you text check (char_length(thank_you) <= 4000),
  created_at timestamptz not null default now()
);
create index interview_rounds_app on interview_rounds (application_id, scheduled_at);

create table offers (
  application_id uuid primary key references applications (id) on delete cascade,
  currency text not null default 'USD' check (currency in ('USD', 'CAD', 'INR', 'SGD', 'AED')),
  base numeric(12, 2) not null check (base >= 0),
  bonus_pct numeric(5, 2) not null default 0 check (bonus_pct between 0 and 200),
  equity_total numeric(14, 2) not null default 0 check (equity_total >= 0),
  vest_years numeric(4, 2) not null default 4 check (vest_years > 0 and vest_years <= 10),
  sign_on numeric(12, 2) not null default 0 check (sign_on >= 0),
  deadline date,
  notes text check (char_length(notes) <= 2000),
  updated_at timestamptz not null default now()
);

create table follow_ups (
  id bigint generated always as identity primary key,
  application_id uuid not null references applications (id) on delete cascade,
  draft text not null check (char_length(draft) <= 4000),
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index follow_ups_app on follow_ups (application_id, created_at desc);

create table email_suggestions (
  id bigint generated always as identity primary key,
  application_id uuid not null references applications (id) on delete cascade,
  mail_id text not null unique check (char_length(mail_id) <= 100),
  kind text not null check (kind in ('interview', 'offer', 'rejection')),
  subject text not null default '' check (char_length(subject) <= 300),
  snippet text not null default '' check (char_length(snippet) <= 500),
  received_at timestamptz not null,
  status text not null default 'open' check (status in ('open', 'accepted', 'dismissed')),
  created_at timestamptz not null default now()
);

alter table interview_rounds enable row level security;
alter table offers enable row level security;
alter table follow_ups enable row level security;
alter table email_suggestions enable row level security;

revoke execute on function user_update_tracking(uuid, text, text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function user_update_tracking(uuid, text, text) from anon, authenticated;
  end if;
end $$;
