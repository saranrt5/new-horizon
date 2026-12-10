-- Settings > Tailoring prompt: Saran's edited prompt, one row per save. The compiled text, outline and hash are
-- written on save, so tailoring reads them and never re-parses. No row means the built-in prompt.
create table tailor_prompts (
  id bigint generated always as identity primary key,
  body text not null check (char_length(body) between 200 and 60000),
  excluded text[] not null default '{}' check (cardinality(excluded) <= 100),
  compiled text not null check (char_length(compiled) between 100 and 60000),
  outline jsonb not null default '[]'::jsonb,
  version text not null check (version ~ '^tailor-[a-z0-9.-]{3,60}$'),
  raw_tokens integer not null check (raw_tokens >= 0),
  tokens integer not null check (tokens >= 0),
  created_at timestamptz not null default now()
);
alter table tailor_prompts enable row level security;

-- Which prompt wrote a batch: a resume is labelled with the prompt that made it, even if the prompt changed since.
alter table tailoring_jobs add column prompt_version text;
