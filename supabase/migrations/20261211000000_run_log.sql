-- One row per cron run, so the app shows what really happened instead of the clock.
create table run_log (
  id bigint generated always as identity primary key,
  job text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  summary jsonb,
  error text
);
create index run_log_started on run_log (started_at desc);
alter table run_log enable row level security;
