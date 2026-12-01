-- New Horizon: initial data model (milestone M3).
--
-- Rules this schema enforces at the database level:
--   * One resume template slot and up to three master resume slots.
--   * Every tailored-resume bullet points back to a line in a MASTER resume
--     (extract-only tailoring: no new facts).
--   * Only the user can mark an application submitted or approve a tailored
--     resume. The app and Muse can prepare and fill, never approve or submit.
--
-- Single user in v1: row level security is on with no policies, so only the
-- server (service role key) can read or write. Nothing is exposed to anon.

create extension if not exists pgcrypto;

create or replace function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Resume sources: 1 template + up to 3 masters. Slots are seeded empty.
-- ---------------------------------------------------------------------------
create table resume_sources (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null check (kind in ('template', 'master')),
  slot            smallint not null,
  label           text,                       -- e.g. 'Product Management'
  storage_path    text,                       -- Supabase Storage object in bucket 'resume-sources'
  content_text    text,                       -- extracted plain text, numbered lines are the source of truth
  content_sha256  text,
  -- Conflict rule: when masters disagree, the lower precedence number wins.
  precedence      smallint,
  is_empty        boolean generated always as (storage_path is null and content_text is null) stored,
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint resume_sources_slot_range check (
    (kind = 'template' and slot = 1) or (kind = 'master' and slot between 1 and 3)
  ),
  constraint resume_sources_kind_slot_unique unique (kind, slot)
);
create trigger resume_sources_updated_at before update on resume_sources
  for each row execute function set_updated_at();

insert into resume_sources (kind, slot, label, notes) values
  ('template', 1, 'Resume template', 'Layout only: fonts, section order, margins, 2-page length.'),
  ('master',   1, 'Master 1', 'Empty slot. Suggested: Product Management.'),
  ('master',   2, 'Master 2', 'Empty slot. Suggested: Program Management.'),
  ('master',   3, 'Master 3', 'Empty slot. Optional.');

-- ---------------------------------------------------------------------------
-- Roles discovered from job feeds or added by hand / by Muse.
-- ---------------------------------------------------------------------------
create table roles (
  id              uuid primary key default gen_random_uuid(),
  source          text not null,              -- greenhouse | lever | ashby | job_bank | hiringcafe | yc | manual | muse ...
  added_by        text not null default 'app' check (added_by in ('app', 'user', 'muse')),
  external_id     text,
  company         text not null,
  title           text not null,
  role_family     text check (role_family in (
                    'senior_pm', 'staff_pm', 'lead_pm', 'principal_pm',
                    'senior_program_manager', 'technical_program_manager', 'lead_program_manager')),
  geography       text check (geography in (
                    'bay_area', 'silicon_valley', 'usa', 'canada', 'bengaluru',
                    'chennai', 'hyderabad', 'singapore', 'dubai', 'abu_dhabi')),
  location_text   text,
  remote          boolean,
  ats             text,                       -- greenhouse | lever | ashby | workday | other
  jd_url          text not null unique,
  apply_url       text,
  jd_text         text,
  pay_min         numeric,
  pay_max         numeric,
  pay_currency    text,
  pay_period      text check (pay_period in ('year', 'month', 'hour')),
  pay_source_url  text,
  sponsorship_note text,
  status          text not null default 'new' check (status in (
                    'new', 'queued', 'skipped', 'carried_over', 'dropped', 'closed')),
  queue_date      date,                       -- weekday it is shown in the review queue
  discovered_at   timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint roles_pay_range check (pay_min is null or pay_max is null or pay_min <= pay_max)
);
create index roles_status_queue_idx on roles (status, queue_date);
create index roles_geography_idx on roles (geography);
create trigger roles_updated_at before update on roles
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- Tailored resumes: an extract of the masters poured into the template.
-- ---------------------------------------------------------------------------
create table tailored_resumes (
  id              uuid primary key default gen_random_uuid(),
  role_id         uuid not null references roles (id) on delete cascade,
  version         integer not null default 1,
  template_id     uuid not null references resume_sources (id),
  model           text not null,              -- e.g. claude-sonnet-5-5
  markdown        text not null,
  pdf_path        text,                       -- Supabase Storage object in bucket 'tailored'
  pdf_sha256      text,
  page_count      smallint,
  gaps            text[] not null default '{}', -- job asks not found in any master (never written in)
  status          text not null default 'draft' check (status in ('draft', 'approved', 'rejected')),
  approved_by     text check (approved_by = 'user'),
  approved_at     timestamptz,
  approved_pdf_sha256 text,                   -- approval is bound to the exact PDF
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint tailored_resumes_role_version_unique unique (role_id, version),
  constraint tailored_resumes_approval check (
    (status = 'approved') = (approved_by is not null and approved_at is not null and approved_pdf_sha256 is not null)
  ),
  constraint tailored_resumes_approval_hash check (
    approved_pdf_sha256 is null or (pdf_sha256 is not null and approved_pdf_sha256 = pdf_sha256)
  )
);
create trigger tailored_resumes_updated_at before update on tailored_resumes
  for each row execute function set_updated_at();

-- The template slot must be a template.
create or replace function check_tailored_template() returns trigger
language plpgsql as $$
begin
  if not exists (select 1 from resume_sources where id = new.template_id and kind = 'template') then
    raise exception 'template_id must reference a resume_sources row of kind template';
  end if;
  return new;
end $$;
create trigger tailored_resumes_template_kind before insert or update of template_id on tailored_resumes
  for each row execute function check_tailored_template();

-- Every bullet is an extract of one master line.
create table tailored_bullets (
  id                  uuid primary key default gen_random_uuid(),
  tailored_resume_id  uuid not null references tailored_resumes (id) on delete cascade,
  section             text not null,          -- summary | experience | skills | ...
  position            integer not null,
  text                text not null,
  master_id           uuid not null references resume_sources (id),
  master_line         text not null,          -- line number or anchor in the master's content_text
  master_excerpt      text not null,          -- the master wording it was drawn from
  needs_confirmation  boolean not null default false, -- e.g. a fact found in only one master
  constraint tailored_bullets_position_unique unique (tailored_resume_id, section, position)
);

create or replace function check_bullet_master() returns trigger
language plpgsql as $$
begin
  if not exists (select 1 from resume_sources where id = new.master_id and kind = 'master') then
    raise exception 'master_id must reference a resume_sources row of kind master';
  end if;
  -- The cited excerpt must appear verbatim in that master's stored text.
  if not exists (
    select 1 from resume_sources
    where id = new.master_id
      and content_text is not null
      and length(btrim(new.master_excerpt)) > 0
      and position(new.master_excerpt in content_text) > 0
  ) then
    raise exception 'master_excerpt must appear in the cited master''s content_text';
  end if;
  return new;
end $$;
create trigger tailored_bullets_master_kind before insert or update of master_id, master_excerpt on tailored_bullets
  for each row execute function check_bullet_master();

-- ---------------------------------------------------------------------------
-- Fit scores (0-100). Before tailoring (against masters) and after.
-- ---------------------------------------------------------------------------
create table scores (
  id                  uuid primary key default gen_random_uuid(),
  role_id             uuid not null references roles (id) on delete cascade,
  tailored_resume_id  uuid references tailored_resumes (id) on delete cascade,
  stage               text not null check (stage in ('pre_tailor', 'post_tailor')),
  score               smallint not null check (score between 0 and 100),
  breakdown           jsonb not null default '{}'::jsonb, -- required, responsibilities, domain, level
  top_misses          text[] not null default '{}',
  model               text not null,
  prompt_version      text,
  created_at          timestamptz not null default now(),
  constraint scores_stage_resume check ((stage = 'post_tailor') = (tailored_resume_id is not null))
);
create index scores_role_idx on scores (role_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Applications. The app prepares; only the user submits.
-- ---------------------------------------------------------------------------
create table applications (
  id                  uuid primary key default gen_random_uuid(),
  role_id             uuid not null unique references roles (id) on delete cascade,
  tailored_resume_id  uuid references tailored_resumes (id),
  status              text not null default 'preparing' check (status in (
                        'preparing', 'ready_for_user', 'submitted', 'confirmed',
                        'interview', 'offer', 'rejected', 'withdrawn')),
  submitted_by        text check (submitted_by = 'user'),
  submitted_at        timestamptz,
  confirmation_ref    text,                   -- e.g. Gmail message id of the ATS receipt
  confirmed_at        timestamptz,
  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint applications_submitted_by_user check (
    status in ('preparing', 'ready_for_user', 'withdrawn')
    or (submitted_by is not null and submitted_by = 'user' and submitted_at is not null)
  ),
  constraint applications_confirmed check (status <> 'confirmed' or confirmed_at is not null)
);
create trigger applications_updated_at before update on applications
  for each row execute function set_updated_at();

-- An application can only become ready/submitted with an approved resume.
create or replace function check_application_resume() returns trigger
language plpgsql as $$
begin
  if new.status not in ('preparing', 'withdrawn') then
    if new.tailored_resume_id is null or not exists (
      select 1 from tailored_resumes
      where id = new.tailored_resume_id and role_id = new.role_id and status = 'approved'
    ) then
      raise exception 'application % needs an approved tailored resume for the same role', new.id;
    end if;
  end if;
  return new;
end $$;
create trigger applications_resume_check before insert or update on applications
  for each row execute function check_application_resume();

-- Audit trail of status changes, with who made them.
create table application_events (
  id              bigint generated always as identity primary key,
  application_id  uuid not null references applications (id) on delete cascade,
  actor           text not null check (actor in ('user', 'app', 'muse')),
  from_status     text,
  to_status       text not null,
  note            text,
  created_at      timestamptz not null default now(),
  constraint application_events_user_only check (
    to_status not in ('submitted') or actor = 'user'
  )
);

-- ---------------------------------------------------------------------------
-- Answer bank: confirmed facts for forms and for master 3.
-- ---------------------------------------------------------------------------
create table answer_bank (
  id              uuid primary key default gen_random_uuid(),
  question_key    text not null unique,       -- stable key, e.g. 'work_auth.us.sponsorship'
  topic           text not null,
  question        text not null,
  answer          text,
  detail          text,
  status          text not null default 'open' check (status in (
                    'open', 'confirmed', 'confirmed_no_numbers', 'partial')),
  use_in          text not null default 'both' check (use_in in ('resume', 'form', 'both')),
  confirmed_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint answer_bank_confirmed check (status = 'open' or answer is not null)
);
create trigger answer_bank_updated_at before update on answer_bank
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- Settings (single row): review limit and AI spend cap from the approved plan.
-- ---------------------------------------------------------------------------
create table app_settings (
  id                      boolean primary key default true check (id),
  daily_review_limit      smallint not null default 40 check (daily_review_limit between 1 and 40),
  monthly_spend_cap_usd   numeric not null default 90 check (monthly_spend_cap_usd <= 90),
  tailoring_throttle_usd  numeric not null default 75,
  non_us_min_fit_score    smallint not null default 65 check (non_us_min_fit_score between 0 and 100),
  us_daily_roles          smallint not null default 20,
  non_us_daily_roles_per_geo smallint not null default 15,
  updated_at              timestamptz not null default now(),
  constraint app_settings_throttle check (tailoring_throttle_usd <= monthly_spend_cap_usd)
);
insert into app_settings default values;
create trigger app_settings_updated_at before update on app_settings
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- Row level security: on everywhere, no policies (service role only).
-- ---------------------------------------------------------------------------
alter table resume_sources     enable row level security;
alter table roles              enable row level security;
alter table tailored_resumes   enable row level security;
alter table tailored_bullets   enable row level security;
alter table scores             enable row level security;
alter table applications       enable row level security;
alter table application_events enable row level security;
alter table answer_bank        enable row level security;
alter table app_settings       enable row level security;

-- Private storage buckets (only on Supabase, where the storage schema exists).
do $$
begin
  if exists (select 1 from information_schema.tables
             where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public)
    values ('resume-sources', 'resume-sources', false), ('tailored', 'tailored', false)
    on conflict (id) do nothing;
  end if;
end $$;
