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

-- Approval must be by the user and bound to the current PDF hash.
select pg_temp.expect_error($$update tailored_resumes set status = 'approved' where id = '00000000-0000-0000-0000-0000000000a1'$$,
  'approval without approver');
select pg_temp.expect_error($$update tailored_resumes set status = 'approved', approved_by = 'muse', approved_at = now(), approved_pdf_sha256 = 'abc123'
  where id = '00000000-0000-0000-0000-0000000000a1'$$, 'approval by Muse');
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
  values ('00000000-0000-0000-0000-0000000000b1', 'muse', 'ready_for_user', 'submitted')$$, 'a submit event by Muse');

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

do $$ begin raise notice 'ALL SCHEMA CHECKS PASSED'; end $$;
