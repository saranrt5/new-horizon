-- Settings > AI models: which Claude model tailors US roles and every other region (null = app default).
alter table app_settings
  add column tailor_model_us text check (tailor_model_us in ('claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2')),
  add column tailor_model_other text check (tailor_model_other in ('claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2'));
