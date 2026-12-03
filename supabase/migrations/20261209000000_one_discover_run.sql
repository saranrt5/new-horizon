-- One discover run at a time (Saran, 2026-12-03). Two overlapping runs (a Vercel cron
-- retry) each sent a scoring batch for the same roles, so scoring was paid for twice.
-- The second run's insert now fails here, before it reads the feeds or sends anything.
-- A run that died without finishing is marked failed by the next run (after 10 minutes),
-- so it can't block discovery.
-- Backward compatible: code before this change runs one row at a time already.

update discovery_runs set status = 'failed', finished_at = now(), error = 'stopped before it finished'
where status = 'running' and started_at < now() - interval '10 minutes';

create unique index discovery_runs_one_running on discovery_runs ((true)) where status = 'running';
