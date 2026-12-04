-- Fact check tolerance from Settings: % of a resume line's words its cited master lines must back.
alter table app_settings
  add column if not exists fact_check_min_support int not null default 60
  check (fact_check_min_support between 40 and 90);
