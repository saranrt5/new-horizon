-- Two collectors at once (the 5-minute job and Collect now, or the open Review page) must not save the same
-- resume twice: each takes a role's result by setting collecting_at first. A claim older than 10 minutes
-- (a run that timed out) can be taken again.
alter table tailoring_jobs add column collecting_at timestamptz;
