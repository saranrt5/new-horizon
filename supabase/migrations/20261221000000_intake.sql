-- Inbox: every HiringCafe extract Saran or Muse uploads, with one line per row saying what happened to it.
create table intake_batches (
  id uuid primary key default gen_random_uuid(),
  uploaded_by text not null check (uploaded_by in ('user', 'muse')),
  format text not null check (format in ('csv', 'markdown')),
  file_name text check (char_length(file_name) <= 200),
  created_at timestamptz not null default now(),
  counts jsonb not null default '{}'
);
create index intake_batches_created on intake_batches (created_at desc);

create table intake_rows (
  batch_id uuid not null references intake_batches (id) on delete cascade,
  position int not null,
  url text not null default '',
  company text not null default '',
  title text not null default '',
  location text not null default '',
  outcome text not null check (outcome in ('added', 'already_had', 'filtered', 'needs_info')),
  reason text not null default '',
  primary key (batch_id, position)
);

alter table intake_batches enable row level security;
alter table intake_rows enable row level security;
