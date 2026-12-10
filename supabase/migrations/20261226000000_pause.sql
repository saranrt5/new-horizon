-- Settings > Schedule: one switch that stops every scheduled run (discover, rank, tailor, collect, watch, digest).
alter table app_settings add column paused boolean not null default false;
