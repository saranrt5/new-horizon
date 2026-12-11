-- Checks that the data model enforces the project rules.
-- Run with: npm run db:test  (needs DATABASE_URL, or a local Postgres 15+ install)
\set ON_ERROR_STOP on

create or replace function pg_temp.expect_error(sql text, label text) returns void
language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    raise notice 'ok   - rejects: %', label;
    return;
  end;
  raise exception 'FAIL - should have rejected: %', label;
end $$;

do $$
declare
  n int;
begin
  select count(*) into n from resume_sources where kind = 'template' and is_empty;
  assert n = 1, 'expected 1 empty template slot';
  select count(*) into n from resume_sources where kind = 'master' and is_empty;
  assert n = 3, 'expected 3 empty master slots';
  raise notice 'ok   - 1 template slot and 3 master slots seeded empty';
end $$;

select pg_temp.expect_error($$insert into resume_sources (kind, slot) values ('master', 4)$$, 'a 4th master slot');
select pg_temp.expect_error($$insert into resume_sources (kind, slot) values ('template', 2)$$, 'a 2nd template slot');
select pg_temp.expect_error($$insert into resume_sources (kind, slot) values ('master', 1)$$, 'a duplicate master slot');

-- Fill the template and master 1, add a role.
update resume_sources set content_text = 'layout', storage_path = 'template.pdf' where kind = 'template';
update resume_sources set content_text = 'L1: Led fraud platform', precedence = 2 where kind = 'master' and slot = 1;

insert into roles (id, source, company, title, role_family, geography, jd_url)
values ('00000000-0000-0000-0000-000000000001', 'greenhouse', 'Acme', 'Senior PM, Risk',
        'senior_pm', 'usa', 'https://example.com/jobs/1');

select pg_temp.expect_error($$insert into roles (source, company, title, geography, jd_url)
  values ('manual', 'X', 'PM', 'london', 'https://example.com/jobs/2')$$, 'a geography outside the 10');
select pg_temp.expect_error($$insert into roles (source, company, title, role_family, jd_url)
  values ('manual', 'X', 'PM', 'junior_pm', 'https://example.com/jobs/3')$$, 'a role family outside the 7');
select pg_temp.expect_error($$insert into scores (role_id, stage, score, model)
  values ('00000000-0000-0000-0000-000000000001', 'pre_tailor', 101, 'm')$$, 'a score above 100');

insert into scores (role_id, stage, score, model)
values ('00000000-0000-0000-0000-000000000001', 'pre_tailor', 72, 'claude-sonnet-5-5');

insert into tailored_resumes (id, role_id, template_id, model, markdown, pdf_sha256)
select '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000001', id,
       'claude-sonnet-5-5', '# Resume', 'abc123'
from resume_sources where kind = 'template';

select pg_temp.expect_error($$insert into tailored_resumes (role_id, version, template_id, model, markdown)
  select '00000000-0000-0000-0000-000000000001', 2, id, 'm', 'x' from resume_sources where kind = 'master' and slot = 1$$,
  'a master used as the template');

insert into tailored_bullets (tailored_resume_id, section, position, text, master_id, master_line, master_excerpt)
select '00000000-0000-0000-0000-0000000000a1', 'experience', 1, 'Led the fraud platform', id, 'L1', 'Led fraud platform'
from resume_sources where kind = 'master' and slot = 1;

select pg_temp.expect_error($$insert into tailored_bullets (tailored_resume_id, section, position, text, master_id, master_line, master_excerpt)
  select '00000000-0000-0000-0000-0000000000a1', 'experience', 2, 'x', id, 'L1', 'x' from resume_sources where kind = 'template'$$,
  'a bullet sourced from the template instead of a master');
select pg_temp.expect_error($$insert into tailored_bullets (tailored_resume_id, section, position, text, master_line, master_excerpt)
  values ('00000000-0000-0000-0000-0000000000a1', 'experience', 3, 'invented fact', 'L9', 'x')$$,
  'a bullet with no master source');

select pg_temp.expect_error($$insert into tailored_bullets (tailored_resume_id, section, position, text, master_id, master_line, master_excerpt)
  select '00000000-0000-0000-0000-0000000000a1', 'experience', 4, 'x', id, 'L1', 'Led fraud platform' from resume_sources where kind = 'master' and slot = 2$$,
  'a bullet citing an empty master slot');
select pg_temp.expect_error($$insert into tailored_bullets (tailored_resume_id, section, position, text, master_id, master_line, master_excerpt)
  select '00000000-0000-0000-0000-0000000000a1', 'experience', 5, 'x', id, 'L7', 'Ran a 500-person org' from resume_sources where kind = 'master' and slot = 1$$,
  'a bullet whose excerpt is not in the master');

-- Approval must be by the user or Muse and bound to the current PDF hash.
select pg_temp.expect_error($$update tailored_resumes set status = 'approved' where id = '00000000-0000-0000-0000-0000000000a1'$$,
  'approval without approver');
select pg_temp.expect_error($$update tailored_resumes set status = 'approved', approved_by = 'app', approved_at = now(), approved_pdf_sha256 = 'abc123'
  where id = '00000000-0000-0000-0000-0000000000a1'$$, 'approval by the app');
select pg_temp.expect_error($$update tailored_resumes set status = 'approved', approved_by = 'user', approved_at = now(), approved_pdf_sha256 = 'stale'
  where id = '00000000-0000-0000-0000-0000000000a1'$$, 'approval of a different PDF');

insert into tailored_resumes (id, role_id, version, template_id, model, markdown)
select '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-000000000001', 2, id, 'm', 'x'
from resume_sources where kind = 'template';
select pg_temp.expect_error($$update tailored_resumes set status = 'approved', approved_by = 'user', approved_at = now(), approved_pdf_sha256 = 'abc123'
  where id = '00000000-0000-0000-0000-0000000000a2'$$, 'approval of a resume with no PDF');

insert into applications (id, role_id) values ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-000000000001');

select pg_temp.expect_error($$update applications set status = 'ready_for_user', tailored_resume_id = '00000000-0000-0000-0000-0000000000a1'
  where id = '00000000-0000-0000-0000-0000000000b1'$$, 'ready_for_user with an unapproved resume');

update tailored_resumes set status = 'approved', approved_by = 'user', approved_at = now(), approved_pdf_sha256 = 'abc123'
where id = '00000000-0000-0000-0000-0000000000a1';
update applications set status = 'ready_for_user', tailored_resume_id = '00000000-0000-0000-0000-0000000000a1'
where id = '00000000-0000-0000-0000-0000000000b1';

select pg_temp.expect_error($$update applications set status = 'submitted' where id = '00000000-0000-0000-0000-0000000000b1'$$,
  'submitted without the user');
select pg_temp.expect_error($$update applications set status = 'submitted', submitted_at = now()
  where id = '00000000-0000-0000-0000-0000000000b1'$$, 'submitted with a time but no submitter');
select pg_temp.expect_error($$update applications set status = 'submitted', submitted_by = 'app', submitted_at = now()
  where id = '00000000-0000-0000-0000-0000000000b1'$$, 'submitted by the app');
select pg_temp.expect_error($$insert into application_events (application_id, actor, from_status, to_status)
  values ('00000000-0000-0000-0000-0000000000b1', 'app', 'ready_for_user', 'submitted')$$, 'a submit event by the app');

update applications set status = 'submitted', submitted_by = 'user', submitted_at = now()
where id = '00000000-0000-0000-0000-0000000000b1';
insert into application_events (application_id, actor, from_status, to_status)
values ('00000000-0000-0000-0000-0000000000b1', 'user', 'ready_for_user', 'submitted');

select pg_temp.expect_error($$update app_settings set monthly_spend_cap_usd = 150$$, 'a spend cap above $90');
select pg_temp.expect_error($$update app_settings set daily_review_limit = 60$$, 'a review limit above 40');
select pg_temp.expect_error($$insert into answer_bank (question_key, topic, question, status)
  values ('x', 't', 'q', 'confirmed')$$, 'a confirmed answer with no answer text');

-- ---------------------------------------------------------------------------
-- Discovery and ranking (20261202000000_discovery.sql)
-- ---------------------------------------------------------------------------
select pg_temp.expect_error($$insert into roles (source, company, title, jd_url, status)
  values ('greenhouse', 'Acme', 'Senior PM', 'https://example.com/jobs/f1', 'filtered')$$,
  'a filtered role without a reason');
insert into roles (source, company, title, jd_url, status, filter_reason)
  values ('greenhouse', 'Acme', 'Senior PM', 'https://example.com/jobs/f2', 'filtered', 'pay_below_floor');
select pg_temp.expect_error($$insert into roles (source, company, title, jd_url, status)
  values ('greenhouse', 'Acme', 'Senior PM', 'https://example.com/jobs/q1', 'queued')$$,
  'a queued role without a queue date and rank');
select pg_temp.expect_error($$update app_settings set daily_scoring_limit = 500$$, 'a scoring limit above 200');
select pg_temp.expect_error($$insert into ai_usage (purpose, model, cost_usd) values ('scoring', 'x', -1)$$,
  'negative AI spend');
do $$ begin raise notice 'ok   - discovery tables and role statuses'; end $$;

-- ---------------------------------------------------------------------------
-- Tailoring (20261203000000_tailoring.sql)
-- ---------------------------------------------------------------------------
-- PDF text wraps one bullet over two lines; quotes match across the wrap.
update resume_sources set content_text = E'  • Found transactions that bypassed 3-D Secure and blocked those orders, cutting\n    chargebacks 55%', no_numbers = false
  where kind = 'master' and slot = 2;
update resume_sources set content_text = E'3.4 Set and tuned fraud rule thresholds (score cut-offs, velocity rules) with data science.', no_numbers = true
  where kind = 'master' and slot = 3;

insert into tailored_bullets (tailored_resume_id, section, position, text, master_id, master_line, master_excerpt, cites)
select '00000000-0000-0000-0000-0000000000a1', 'experience', 10, 'Blocked orders that bypassed 3-D Secure, cutting chargebacks 55%; tuned fraud rule thresholds',
       id, '50-51', 'blocked those orders, cutting chargebacks 55%',
       '[{"ref": "M2:50-51", "quote": "blocked those orders, cutting chargebacks 55%", "slot": 2},
         {"ref": "M3:3.4", "quote": "tuned fraud rule thresholds", "slot": 3}]'::jsonb
from resume_sources where kind = 'master' and slot = 2;

do $$
begin
  assert (select jsonb_array_length(cites) from tailored_bullets where position = 1 and section = 'experience') = 1,
    'a line written with one citation gets it copied into cites';
  raise notice 'ok   - quotes match across wrapped lines; single-citation rows fill cites';
end $$;

select pg_temp.expect_error($$insert into tailored_bullets (tailored_resume_id, section, position, text, master_id, master_line, master_excerpt, cites)
  select '00000000-0000-0000-0000-0000000000a1', 'experience', 11, 'x', id, '50', 'blocked those orders',
         '[{"ref": "M3:3.4", "quote": "led a team of 40", "slot": 3}]'::jsonb
  from resume_sources where kind = 'master' and slot = 2$$, 'a second citation whose quote is not in its master');
select pg_temp.expect_error($$update tailored_resumes set file_name = 'Acme_Resume.pdf' where id = '00000000-0000-0000-0000-0000000000a1'$$,
  'a resume file name other than the generic one');
select pg_temp.expect_error($$update tailored_resumes set docx_path = 'r/v1/Acme_Resume.docx' where id = '00000000-0000-0000-0000-0000000000a1'$$,
  'a Word file name other than the generic one');
select pg_temp.expect_error($$update tailored_resumes set page_count = 3 where id = '00000000-0000-0000-0000-0000000000a1'$$,
  'a resume longer than 2 pages');
-- Attempts may pass 2 (Tailor now retires failed tries), but never 0, and status must be a known one.
select pg_temp.expect_error($$insert into tailoring_jobs (role_id, batch_id, model, attempt)
  values ('00000000-0000-0000-0000-000000000001', 'b', 'm', 0)$$, 'a tailoring attempt numbered 0');
select pg_temp.expect_error($$insert into tailoring_jobs (role_id, batch_id, model, attempt, status)
  values ('00000000-0000-0000-0000-000000000001', 'b', 'm', 3, 'abandoned')$$, 'an unknown tailoring job status');
select pg_temp.expect_error($$insert into tailoring_jobs (role_id, batch_id, model, attempt, status)
  values ('00000000-0000-0000-0000-000000000001', 'b', 'm', 1, 'done')$$, 'a done job without its resume');
select pg_temp.expect_error($$update app_settings set daily_tailoring_limit = 500$$, 'a tailoring limit above 100');
select pg_temp.expect_error($$update app_settings set approval_added_lines_max = 500$$, 'an approval threshold above 100 added lines');

-- ---------------------------------------------------------------------------
-- Review and apply screen (20261204000000_review.sql)
-- ---------------------------------------------------------------------------
insert into roles (id, source, company, title, geography, jd_url, status, queue_date, queue_rank)
values ('00000000-0000-0000-0000-000000000002', 'lever', 'Beta', 'Staff PM', 'usa', 'https://example.com/jobs/r2', 'queued', '2026-12-02', 1),
       ('00000000-0000-0000-0000-000000000003', 'lever', 'Gamma', 'Staff PM', 'usa', 'https://example.com/jobs/r3', 'queued', '2026-12-02', 2);
insert into tailored_resumes (id, role_id, template_id, model, markdown, pdf_sha256)
select '00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-000000000002', id, 'm', '# R', 'sha-c2'
from resume_sources where kind = 'template';

select pg_temp.expect_error($$select user_approve_resume('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c2', 'other-pdf')$$,
  'approving a PDF other than the one on the screen');
select pg_temp.expect_error($$select user_approve_resume('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000c2', 'sha-c2')$$,
  'approving another role''s resume');
select user_approve_resume('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c2', 'sha-c2');
do $$
begin
  assert (select status from applications where role_id = '00000000-0000-0000-0000-000000000002') = 'ready_for_user';
  assert (select approved_by from tailored_resumes where id = '00000000-0000-0000-0000-0000000000c2') = 'user';
  assert (select actor from application_events e join applications a on a.id = e.application_id
          where a.role_id = '00000000-0000-0000-0000-000000000002') = 'user';
  raise notice 'ok   - approve: resume approved by the user and application ready, in one step';
end $$;
select pg_temp.expect_error($$select user_approve_resume('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c2', 'sha-c2')$$,
  'approving the same resume twice');

select user_skip_role('00000000-0000-0000-0000-000000000003');
select pg_temp.expect_error($$select user_skip_role('00000000-0000-0000-0000-000000000003')$$, 'skipping a role not in the queue');

-- Exercise an approved extension filing, then restore this fixture for the manual flow below.
begin;
do $$
declare a applications%rowtype; u text; ticket uuid;
begin
  select * into strict a from applications where role_id='00000000-0000-0000-0000-000000000002';
  select coalesce(apply_url,jd_url) into u from roles where id=a.role_id;
  perform pg_temp.expect_error(format('select claim_extension_filing(%L,%L,%L,%L)',a.id,a.tailored_resume_id,'wrong',u),'changed PDF');
  ticket := claim_extension_filing(a.id,a.tailored_resume_id,'sha-c2',u);
  perform pg_temp.expect_error(format('select claim_extension_filing(%L,%L,%L,%L)',a.id,a.tailored_resume_id,'sha-c2',u),'repeat filing');
  perform pg_temp.expect_error(format('select user_handoff_to_muse(%L)',a.id),'Muse handoff during filing');
  perform finish_extension_filing(a.id,ticket);
  assert (select submitted_by='extension' and status='submitted' from applications where id=a.id);
end $$;
rollback;

select user_mark_submitted(id) from applications where role_id = '00000000-0000-0000-0000-000000000002';
do $$
begin
  assert (select submitted_by from applications where role_id = '00000000-0000-0000-0000-000000000002') = 'user';
  raise notice 'ok   - mark submitted records the user as submitter';
end $$;
select pg_temp.expect_error($$select user_mark_submitted(id) from applications where role_id = '00000000-0000-0000-0000-000000000002'$$,
  'marking an application submitted twice');

-- ---------------------------------------------------------------------------
-- Muse tracking (20261205000000_muse.sql)
-- ---------------------------------------------------------------------------
insert into roles (id, source, company, title, geography, jd_url, status, queue_date, queue_rank)
values ('00000000-0000-0000-0000-000000000004', 'muse', 'Delta', 'Staff PM', 'usa', 'https://example.com/jobs/r4', 'queued', '2026-12-02', 3);
insert into tailored_resumes (id, role_id, template_id, model, markdown, pdf_sha256)
select '00000000-0000-0000-0000-0000000000c4', '00000000-0000-0000-0000-000000000004', id, 'm', '# R', 'sha-c4'
from resume_sources where kind = 'template';

select user_approve_resume('00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000c4', 'sha-c4');
select pg_temp.expect_error($$select muse_update_tracking(id, 'interview', 'x', null) from applications where role_id = '00000000-0000-0000-0000-000000000004'$$,
  'Muse tracking an application the user has not submitted');
select pg_temp.expect_error($$select muse_update_tracking(id, null, 'note', null) from applications where role_id = '00000000-0000-0000-0000-000000000004'$$,
  'Muse adding a note before the user submits');
select pg_temp.expect_error($$select muse_update_tracking(id, 'submitted', null, null) from applications where role_id = '00000000-0000-0000-0000-000000000002'$$,
  'Muse setting status submitted');
select pg_temp.expect_error($$select muse_update_tracking(id, 'ready_for_user', null, null) from applications where role_id = '00000000-0000-0000-0000-000000000002'$$,
  'Muse setting status ready_for_user');

select muse_update_tracking(id, null, 'Recruiter emailed', null) from applications where role_id = '00000000-0000-0000-0000-000000000002';
do $$
begin
  assert (select status = 'submitted' and notes like '%[muse] Recruiter emailed%' from applications where role_id = '00000000-0000-0000-0000-000000000002');
  raise notice 'ok   - Muse adds a note to a submitted application without a Muse submit event';
end $$;
select muse_update_tracking(id, 'confirmed', 'ATS receipt email', 'gmail:abc') from applications where role_id = '00000000-0000-0000-0000-000000000002';
do $$
begin
  assert (select status from applications where role_id = '00000000-0000-0000-0000-000000000002') = 'confirmed';
  assert (select confirmed_at is not null and confirmation_ref = 'gmail:abc' and submitted_by = 'user'
          from applications where role_id = '00000000-0000-0000-0000-000000000002');
  assert (select actor from application_events e join applications a on a.id = e.application_id
          where a.role_id = '00000000-0000-0000-0000-000000000002' order by e.id desc limit 1) = 'muse';
  raise notice 'ok   - Muse tracks a submitted application, recorded as Muse, submitter stays the user';
end $$;

-- ---------------------------------------------------------------------------
-- Confirmations and weekly report (20261206000000_tracking.sql)
-- ---------------------------------------------------------------------------
select pg_temp.expect_error($$select app_record_confirmation(id, 'gmail:x', now(), null) from applications where role_id = '00000000-0000-0000-0000-000000000004'$$,
  'confirming an application the user has not submitted');
select user_mark_submitted(id) from applications where role_id = '00000000-0000-0000-0000-000000000004';
update applications set submitted_at = now() - interval '3 days' where role_id = '00000000-0000-0000-0000-000000000004';
do $$
begin
  assert (select count(*) from overdue_confirmations where company is not null) = 1;
  raise notice 'ok   - a submission with no receipt after 48 hours is flagged';
end $$;
select app_record_confirmation(id, 'gmail:r1', now() - interval '2 days', 'receipt: Thanks for applying') from applications where role_id = '00000000-0000-0000-0000-000000000004';
select pg_temp.expect_error($$select app_record_confirmation(id, 'gmail:r2', now(), null) from applications where role_id = '00000000-0000-0000-0000-000000000004'$$,
  'confirming twice');
select pg_temp.expect_error($$update applications set confirmation_ref = 'gmail:r1' where role_id = '00000000-0000-0000-0000-000000000002'$$,
  'one receipt email confirming two applications');
update roles set queue_date = queue_date + 7 where id = '00000000-0000-0000-0000-000000000004';
do $$
begin
  assert (select first_queue_date = queue_date - 7 from roles where id = '00000000-0000-0000-0000-000000000004');
  raise notice 'ok   - a carried-over role keeps its first queue date for the weekly count';
end $$;
select muse_update_tracking(id, 'interview', 'Recruiter screen booked', null) from applications where role_id = '00000000-0000-0000-0000-000000000002';
do $$
begin
  assert (select count(*) from overdue_confirmations) = 0;
  assert (select actor from application_events e join applications a on a.id = e.application_id
          where a.role_id = '00000000-0000-0000-0000-000000000004' order by e.id desc limit 1) = 'app';
  assert (select sum(submitted) = 3 and sum(confirmed) = 2 and sum(interviews) = 1 and sum(roles_found) >= 2 from weekly_funnel);
  raise notice 'ok   - matched receipt confirms as the app; weekly funnel counts submitted, confirmed, interviews';
end $$;

-- ---------------------------------------------------------------------------
-- Muse approves and submits pending work (20261207000000_muse_submit.sql)
-- ---------------------------------------------------------------------------
insert into roles (id, source, company, title, geography, jd_url, status, queue_date, queue_rank) values
  ('00000000-0000-0000-0000-000000000005', 'greenhouse', 'Echo', 'Senior PM', 'usa', 'https://example.com/jobs/r5', 'queued', '2026-12-03', 1),
  ('00000000-0000-0000-0000-000000000006', 'greenhouse', 'Fox', 'Senior PM', 'usa', 'https://example.com/jobs/r6', 'new', null, null);
insert into tailored_resumes (id, role_id, version, template_id, model, markdown, pdf_sha256)
select v.id::uuid, v.role_id::uuid, v.version, t.id, 'm', '# R', v.sha
from resume_sources t,
  (values ('00000000-0000-0000-0000-0000000000c5', '00000000-0000-0000-0000-000000000005', 1, 'sha-c5'),
          ('00000000-0000-0000-0000-0000000000d5', '00000000-0000-0000-0000-000000000005', 2, 'sha-d5'),
          ('00000000-0000-0000-0000-0000000000c6', '00000000-0000-0000-0000-000000000006', 1, 'sha-c6')) as v(id, role_id, version, sha)
where t.kind = 'template';

select pg_temp.expect_error($$select muse_approve_resume('00000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000000c6', 'sha-c6')$$,
  'Muse approving a role that is not in the review queue');
select pg_temp.expect_error($$select muse_approve_resume('00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000c5', 'sha-c5')$$,
  'Muse approving an older resume version');
select pg_temp.expect_error($$select muse_approve_resume('00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d5', 'sha-stale')$$,
  'Muse approving a different PDF than it saw');
select pg_temp.expect_error($$select muse_approve_resume('00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000c4', 'sha-c4')$$,
  'Muse approving a role that is already submitted');
select muse_approve_resume('00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d5', 'sha-d5');
select pg_temp.expect_error($$select muse_approve_resume('00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d5', 'sha-d5')$$,
  'Muse approving the same role twice');
select pg_temp.expect_error($$select muse_mark_submitted(id, null) from applications where role_id = '00000000-0000-0000-0000-000000000005'$$,
  'Muse submitting before the user hands off');
select pg_temp.expect_error($$select muse_post_code(id, 'bad code!') from applications where role_id = '00000000-0000-0000-0000-000000000005'$$,
  'a malformed email code');
select app_request_code(id) from applications where role_id = '00000000-0000-0000-0000-000000000005';
select muse_post_code(id, '482913') from applications where role_id = '00000000-0000-0000-0000-000000000005';
select user_handoff_to_muse(id) from applications where role_id = '00000000-0000-0000-0000-000000000005';
select pg_temp.expect_error($$select user_handoff_to_muse(id) from applications where role_id = '00000000-0000-0000-0000-000000000005'$$,
  'handing off twice');
select muse_mark_submitted(id, null) from applications where role_id = '00000000-0000-0000-0000-000000000005';
select pg_temp.expect_error($$select muse_post_code(id, '123456') from applications where role_id = '00000000-0000-0000-0000-000000000005'$$,
  'Muse posting a code after submit');
select pg_temp.expect_error($$select muse_mark_submitted(id, null) from applications where role_id = '00000000-0000-0000-0000-000000000005'$$,
  'Muse submitting an application twice');
select pg_temp.expect_error($$select muse_mark_submitted(id, null) from applications where role_id = '00000000-0000-0000-0000-000000000004'$$,
  'Muse submitting an application the user already submitted');
do $$
begin
  assert (select approved_by = 'muse' from tailored_resumes where id = '00000000-0000-0000-0000-0000000000d5');
  assert (select submitted_by = 'muse' and submitted_at is not null and status = 'submitted' and email_code is null and code_requested_at is not null from applications where role_id = '00000000-0000-0000-0000-000000000005');
  assert (select array_agg(actor || ':' || to_status order by e.id) = array['muse:ready_for_user', 'user:ready_for_user', 'muse:submitted']
          from application_events e join applications a on a.id = e.application_id where a.role_id = '00000000-0000-0000-0000-000000000005');
  assert (select submitted_by = 'user' from applications where role_id = '00000000-0000-0000-0000-000000000004');
  raise notice 'ok   - Muse approves a queued role and submits it, after the user''s hand-off, recorded as Muse; the user''s submissions stay the user''s';
end $$;

-- Scoring picks only unscored 'new' roles, so scored ones below the fit line can't fill its window.
insert into roles (id, source, company, title, geography, jd_url, status)
values ('00000000-0000-0000-0000-0000000000f1', 'manual', 'Old', 'PM', 'usa', 'https://example.com/jobs/unscored-1', 'new'),
       ('00000000-0000-0000-0000-0000000000f2', 'manual', 'Fresh', 'PM', 'usa', 'https://example.com/jobs/unscored-2', 'new');
insert into scores (role_id, stage, score, model) values ('00000000-0000-0000-0000-0000000000f1', 'pre_tailor', 40, 'm');
do $$
begin
  assert not exists (select 1 from unscored_new_roles where id = '00000000-0000-0000-0000-0000000000f1');
  assert exists (select 1 from unscored_new_roles where id = '00000000-0000-0000-0000-0000000000f2');
  assert not exists (select 1 from unscored_new_roles where status <> 'new');
  raise notice 'ok   - unscored_new_roles leaves out scored roles and roles that are not new';
end $$;
select pg_temp.expect_error($$insert into tailoring_jobs (role_id, batch_id, model, attempt, estimated_cost_usd)
  values ('00000000-0000-0000-0000-0000000000f2', 'b', 'm', 1, -1)$$, 'a negative batch estimate');
select pg_temp.expect_error($$insert into discovery_runs (estimated_cost_usd) values (-1)$$, 'a negative scoring estimate');

-- ---------------------------------------------------------------------------
-- Public API keys (anon, authenticated): no data, no writes, no server-only functions.
-- supabase_roles.sql gives these roles Supabase's default grants before the migrations.
-- ---------------------------------------------------------------------------
do $$
declare
  rel text;
  who text;
  n bigint;
  rels text[] := array(select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
                       where s.nspname = 'public' and c.relkind in ('r', 'v') order by 1);
  fns text[] := array(select p.oid::regprocedure::text from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                      where s.nspname = 'public' and p.proname ~ '^(user|muse|app)_');
begin
  assert (select count(*) from roles) > 0, 'expected rows to hide';
  assert array_length(fns, 1) >= 10, 'expected the server-only functions';
  foreach who in array array['anon', 'authenticated'] loop
    foreach rel in array rels loop
      execute format('set local role %I', who);
      begin
        execute format('select count(*) from %I', rel) into n;
      exception when insufficient_privilege then n := 0;
      end;
      reset role;
      assert n = 0, format('%s can read %s rows from %s', who, n, rel);
    end loop;
    foreach rel in array fns loop
      assert not has_function_privilege(who, rel, 'execute'), format('%s can call %s', who, rel);
    end loop;
    assert has_function_privilege('service_role', 'user_mark_submitted(uuid)', 'execute'), 'the server lost user_mark_submitted';
  end loop;
  raise notice 'ok   - anon and authenticated read 0 rows from % tables and views, and call none of % server-only functions', array_length(rels, 1), array_length(fns, 1);
end $$;
set role anon;
select pg_temp.expect_error($$insert into roles (source, company, title, geography, jd_url) values ('manual', 'X', 'PM', 'usa', 'https://example.com/anon')$$, 'a role written with the public key');
do $$
declare n bigint;
begin
  update applications set status = 'submitted';
  get diagnostics n = row_count;
  assert n = 0, 'the public key changed applications';
  raise notice 'ok   - the public key changes no application';
end $$;
reset role;

select pg_temp.expect_error($$insert into intake_batches (uploaded_by, format) values ('friday', 'csv')$$, 'an upload by someone other than the user or Muse');
select pg_temp.expect_error($$insert into intake_rows (batch_id, position, outcome) values (gen_random_uuid(), 1, 'added')$$, 'an upload row without its upload');

update app_settings set ai_provider = 'openai', draft_provider = 'openai';
select pg_temp.expect_error($$update app_settings set tailor_provider = 'mistral'$$, 'an AI provider the app does not know');
select pg_temp.expect_error($$update app_settings set credit_openai_usd = -1$$, 'a negative credit pool');
update app_settings set ai_provider = 'auto', draft_provider = null;

select pg_temp.expect_error($$select user_unskip_role(gen_random_uuid())$$, 'undoing a skip that never happened');
select pg_temp.expect_error($$select user_retailor_role(gen_random_uuid())$$, 'tailoring again a role that is not in the queue');

select pg_temp.expect_error($$select muse_flag_blocker(gen_random_uuid(), 'CAPTCHA')$$, 'a blocker on an application not handed to Muse');
select pg_temp.expect_error($$select muse_flag_blocker(gen_random_uuid(), '  ')$$, 'a blocker with no reason');

select pg_temp.expect_error($$select user_update_tracking(gen_random_uuid(), 'submitted', null)$$, 'the user setting submitted through tracking');
select pg_temp.expect_error($$insert into offers (application_id, base, vest_years) values (gen_random_uuid(), 100, 0)$$, 'an offer that vests over zero years');
select pg_temp.expect_error($$insert into email_suggestions (application_id, mail_id, kind, received_at) values (gen_random_uuid(), 'm1', 'promotion', now())$$, 'a suggestion of an unknown kind');

select pg_temp.expect_error($$insert into tailor_prompts (body, compiled, version, raw_tokens, tokens) values ('short', 'short', 'tailor-x1', 1, 1)$$, 'a tailoring prompt too short to be real');

select pg_temp.expect_error($$update app_settings set tailor_model_us = 'gpt-5' where id$$, 'a tailoring model that is not on the Claude list');
do $$ begin raise notice 'ALL SCHEMA CHECKS PASSED'; end $$;
