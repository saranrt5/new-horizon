-- Settings > Limits: a tailored resume with more added lines than this (lines with no close counterpart in the
-- master they cite) is left out of bulk approve on Review and needs its own Approve after the person reads them.
alter table app_settings
  add column if not exists approval_added_lines_max smallint not null default 8
  check (approval_added_lines_max between 0 and 100);
