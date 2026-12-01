-- New Horizon: discovery and ranking (wave 2 item 3, toward M4).
--
-- Adds what the daily discover -> score -> rank runs need:
--   * roles.filter_reason / status 'filtered': roles that matched a target title
--     but failed the pay floor or sponsorship check are kept (so the user can
--     audit them) but never scored or queued.
--   * roles.queue_rank: position in that weekday's review queue.
--   * roles.dedupe_key / pay_unknown: duplicate check and 'no pay posted' flag.
--   * discovery_runs: one row per run, holding the scoring batch id between the
--     2 AM discover run and the 6 AM rank run.
--   * ai_usage: every Claude API call's tokens and cost, so the $90/month cap
--     can be checked before a batch is sent.
--   * app_settings.daily_scoring_limit: how many new roles are scored per day.

alter table roles drop constraint roles_status_check;
alter table roles add constraint roles_status_check check (status in (
  'new', 'filtered', 'queued', 'skipped', 'carried_over', 'dropped', 'closed'));
alter table roles add column filter_reason text;
alter table roles add column pay_unknown boolean not null default false;
alter table roles add column queue_rank smallint;
-- company|title|geography, normalised: spots one role posted at two URLs.
alter table roles add column dedupe_key text;
create index roles_dedupe_key_idx on roles (dedupe_key);
alter table roles add constraint roles_filtered_reason check ((status = 'filtered') = (filter_reason is not null));
alter table roles add constraint roles_queue_fields check (
  status not in ('queued', 'carried_over') or (queue_date is not null and queue_rank is not null));

create table discovery_runs (
  id              uuid primary key default gen_random_uuid(),
  started_at      timestamptz not null default now(),
  finished_at     timestamptz,
  status          text not null default 'running' check (status in ('running', 'scoring', 'done', 'failed')),
  stats           jsonb not null default '{}'::jsonb,   -- fetched, matched, filtered, inserted, per-source errors
  scoring_batch_id text,                                -- Anthropic Message Batch id while status = 'scoring'
  scoring_role_ids uuid[] not null default '{}',
  error           text
);
create index discovery_runs_status_idx on discovery_runs (status, started_at);

create table ai_usage (
  id                  bigint generated always as identity primary key,
  purpose             text not null check (purpose in ('scoring', 'tailoring', 'research', 'email', 'other')),
  model               text not null,
  batch               boolean not null default false,
  input_tokens        integer not null default 0,
  cache_write_tokens  integer not null default 0,
  cache_read_tokens   integer not null default 0,
  output_tokens       integer not null default 0,
  cost_usd            numeric(10, 5) not null check (cost_usd >= 0),
  role_id             uuid references roles (id) on delete set null,
  created_at          timestamptz not null default now()
);
create index ai_usage_created_idx on ai_usage (created_at);

alter table app_settings add column daily_scoring_limit smallint not null default 60
  check (daily_scoring_limit between 0 and 200);

alter table discovery_runs enable row level security;
alter table ai_usage       enable row level security;
