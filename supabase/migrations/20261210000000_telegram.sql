-- Telegram alerts: where to send them, which ones are off, and a log so each alert goes out once.
alter table app_settings
  add column telegram_chat_id bigint,
  add column alerts_off text[] not null default '{}';

-- One row per alert. key dedupes (e.g. 'queue:2026-12-04'); sent_at null = waiting (quiet hours or no bot yet).
create table notifications (
  key         text primary key,
  event       text not null,
  text        text not null,
  path        text,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz
);
create index notifications_unsent on notifications (created_at) where sent_at is null;
alter table notifications enable row level security;
