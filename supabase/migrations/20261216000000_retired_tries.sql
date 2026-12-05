-- Retry / Tailor now keeps failed tries (status 'retired') instead of deleting them,
-- so attempt numbers keep counting past 2.
alter table tailoring_jobs drop constraint tailoring_jobs_attempt_check;
alter table tailoring_jobs add constraint tailoring_jobs_attempt_check check (attempt >= 1);
alter table tailoring_jobs drop constraint tailoring_jobs_status_check;
alter table tailoring_jobs add constraint tailoring_jobs_status_check check (status in ('pending', 'done', 'invalid', 'failed', 'retired'));
