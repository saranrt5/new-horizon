-- Review follow-ups (Codex on the accidental PR #10):
--   * estimated_cost_usd on scoring runs and tailoring jobs: a batch's cost is
--     recorded in ai_usage only when it is collected, so until then its estimate
--     counts against the $90/month cap (src/lib/spend.ts). Collection moves the
--     row out of 'scoring'/'pending', which drops the estimate.
--   * unscored_new_roles: 'new' roles with no pre-tailor score, so the scoring
--     query excludes scored roles before its LIMIT (scored roles below the fit
--     line stay 'new' and would otherwise fill the window).

alter table discovery_runs add column estimated_cost_usd numeric(10, 5) not null default 0 check (estimated_cost_usd >= 0);
alter table tailoring_jobs add column estimated_cost_usd numeric(10, 5) not null default 0 check (estimated_cost_usd >= 0);

create view unscored_new_roles with (security_invoker = true) as
select r.*
from roles r
where r.status = 'new'
  and not exists (select 1 from scores s where s.role_id = r.id and s.stage = 'pre_tailor');
