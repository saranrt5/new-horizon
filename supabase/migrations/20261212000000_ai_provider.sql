-- Settings > AI provider for scoring and tailoring: auto (Gemini first, then Claude), gemini only, or claude only.
alter table app_settings
  add column ai_provider text not null default 'auto' check (ai_provider in ('auto', 'gemini', 'claude'));
