-- AI models in Settings: OpenAI joins Gemini and Claude; scoring, tailoring and drafts can each pick a provider
-- (null = follow ai_provider); a credit pool per provider; standing tailoring instructions, every version kept.
alter table app_settings drop constraint if exists app_settings_ai_provider_check;
alter table app_settings add constraint app_settings_ai_provider_check check (ai_provider in ('auto', 'gemini', 'openai', 'claude'));
alter table app_settings
  add column score_provider text check (score_provider in ('auto', 'gemini', 'openai', 'claude')),
  add column tailor_provider text check (tailor_provider in ('auto', 'gemini', 'openai', 'claude')),
  add column draft_provider text check (draft_provider in ('auto', 'gemini', 'openai', 'claude')),
  add column credit_claude_usd numeric(10, 2) check (credit_claude_usd >= 0),
  add column credit_openai_usd numeric(10, 2) check (credit_openai_usd >= 0),
  add column credit_gemini_usd numeric(10, 2) check (credit_gemini_usd >= 0);

-- The newest row is in force. Style guidance only: the grounding rules and fact checks still apply to every line.
create table tailor_instructions (
  id bigint generated always as identity primary key,
  body text not null check (char_length(body) <= 4000),
  created_at timestamptz not null default now()
);
alter table tailor_instructions enable row level security;
