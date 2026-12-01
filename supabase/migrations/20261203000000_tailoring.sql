-- New Horizon: grounded resume tailoring (wave 2 item 4, milestone M4).
--
--   * resume_sources: which master's wording wins (precedence, already there),
--     which master's sole facts need the user's confirmation (master 1) and
--     which master never carries numbers (master 3).
--   * tailored_resumes: generic upload file name, the "Why <company>" draft,
--     the grounding report and the review flags.
--   * tailored_bullets: ALL citations of a line (not just the first), each
--     checked against the cited master's text, whitespace-insensitive (PDF text
--     wraps a bullet over several lines).
--   * tailoring_jobs: one row per role per attempt in a Message Batch.
--   * app_settings.daily_tailoring_limit.

alter table resume_sources add column flag_sole_facts boolean not null default false;
alter table resume_sources add column no_numbers boolean not null default false;

-- Same normalisation as norm() in src/lib/tailoring/sources.ts.
create or replace function nh_norm(t text) returns text
language sql immutable as $$
  select btrim(regexp_replace(
           translate(lower(coalesce(t, '')), E'‘’“”•●​­\f', $q$''""  $q$),
           '\s+', ' ', 'g'))
$$;

-- True when quote appears in source (hyphen-wrapped words tolerated).
create or replace function nh_quote_in(quote text, source text) returns boolean
language sql immutable as $$
  select length(nh_norm(quote)) >= 4 and (
    position(nh_norm(quote) in nh_norm(source)) > 0
    or position(nh_norm(quote) in replace(nh_norm(source), '- ', '-')) > 0
    or position(nh_norm(quote) in replace(nh_norm(source), '- ', '')) > 0)
$$;

alter table tailored_resumes add column prompt_version text;
alter table tailored_resumes add column file_name text not null default 'Saran_Ravindranath_Resume.pdf';
-- Uploaded files never carry the company name (user's rule, 2026-12-01): one fixed name.
alter table tailored_resumes add constraint tailored_resumes_generic_file_name
  check (file_name = 'Saran_Ravindranath_Resume.pdf');
-- Word copy of the same resume for his edits (resume-tailor skill: Word and PDF every time).
alter table tailored_resumes add column docx_path text
  check (docx_path is null or docx_path like '%/Saran_Ravindranath_Resume.docx');
alter table tailored_resumes add column markdown_tagged text;   -- each line with its {M2:50} sources, for review
alter table tailored_resumes add column output_json jsonb;      -- the model's structured reply
alter table tailored_resumes add column why_company text;       -- "Why <company>?" draft; the user edits before Submit
alter table tailored_resumes add column validation jsonb not null default '{}'::jsonb;
alter table tailored_resumes add column review_flags jsonb not null default '[]'::jsonb; -- facts to confirm (master-1-only)
alter table tailored_resumes add column font_size numeric;
alter table tailored_resumes add column cost_usd numeric(10, 5);
alter table tailored_resumes add constraint tailored_resumes_two_pages check (page_count is null or page_count <= 2);

alter table tailored_bullets add column cites jsonb not null default '[]'::jsonb; -- [{ref, quote, slot}]
-- Rows written before this migration keep their single citation as their one entry.
update tailored_bullets b
set cites = jsonb_build_array(jsonb_build_object('ref', b.master_line, 'quote', b.master_excerpt, 'slot', s.slot))
from resume_sources s
where s.id = b.master_id and jsonb_array_length(b.cites) = 0;
alter table tailored_bullets add constraint tailored_bullets_has_cites
  check (jsonb_typeof(cites) = 'array' and jsonb_array_length(cites) >= 1);

create or replace function check_bullet_master() returns trigger
language plpgsql as $$
declare
  c jsonb;
begin
  if not exists (select 1 from resume_sources where id = new.master_id and kind = 'master') then
    raise exception 'master_id must reference a resume_sources row of kind master';
  end if;
  if not exists (
    select 1 from resume_sources
    where id = new.master_id and content_text is not null and nh_quote_in(new.master_excerpt, content_text)
  ) then
    raise exception 'master_excerpt must appear in the cited master''s content_text';
  end if;
  -- Rows written with only the single-citation columns get them as their one citation.
  if jsonb_array_length(new.cites) = 0 then
    new.cites := jsonb_build_array(jsonb_build_object(
      'ref', new.master_line, 'quote', new.master_excerpt,
      'slot', (select slot from resume_sources where id = new.master_id)));
  end if;
  for c in select * from jsonb_array_elements(new.cites) loop
    if not exists (
      select 1 from resume_sources
      where kind = 'master' and slot = (c ->> 'slot')::smallint
        and content_text is not null and nh_quote_in(c ->> 'quote', content_text)
    ) then
      raise exception 'citation % quote "%" is not in master %', c ->> 'ref', c ->> 'quote', c ->> 'slot';
    end if;
  end loop;
  return new;
end $$;
drop trigger tailored_bullets_master_kind on tailored_bullets;
create trigger tailored_bullets_master_kind before insert or update of master_id, master_excerpt, cites on tailored_bullets
  for each row execute function check_bullet_master();

create table tailoring_jobs (
  id                  uuid primary key default gen_random_uuid(),
  role_id             uuid not null references roles (id) on delete cascade,
  batch_id            text not null,                 -- Anthropic Message Batch id
  model               text not null,
  attempt             smallint not null check (attempt between 1 and 2),
  status              text not null default 'pending' check (status in ('pending', 'done', 'invalid', 'failed')),
  errors              text[] not null default '{}',  -- grounding failures, fed to the retry
  tailored_resume_id  uuid references tailored_resumes (id) on delete set null,
  created_at          timestamptz not null default now(),
  finished_at         timestamptz,
  constraint tailoring_jobs_role_attempt_unique unique (role_id, attempt),
  constraint tailoring_jobs_done check ((status = 'done') = (tailored_resume_id is not null))
);
create index tailoring_jobs_pending_idx on tailoring_jobs (status, batch_id);
alter table tailoring_jobs enable row level security;

alter table app_settings add column daily_tailoring_limit smallint not null default 60
  check (daily_tailoring_limit between 0 and 100);
