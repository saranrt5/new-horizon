-- Today's widget layout from Settings: keys first to last, and the ones switched off. Empty = default layout.
alter table app_settings
  add column if not exists dashboard_order text[] not null default '{}',
  add column if not exists dashboard_hidden text[] not null default '{}';
