-- Performance: evaluate the read gate once per query instead of once per row.
-- A bare `private.can_read()` in a policy runs for every row the query touches (SECURITY DEFINER functions are not
-- inlined): with thousands of threads and comments that is thousands of members lookups per page. Wrapped in
-- `(select ...)` Postgres plans it as an InitPlan and runs it once. Who can read what does not change.
alter policy ai_runs_select on public.ai_runs using ((select private.can_read()));
alter policy app_config_select on public.app_config using ((select private.can_read()));
alter policy app_config_update_admin on public.app_config
  using ((select private.is_admin()) and (select private.can_read()))
  with check ((select private.is_admin()) and (select private.can_read()));
alter policy audit_log_select_staff on public.audit_log
  using (((select private.is_admin()) or (select private.is_auditor())) and (select private.can_read()));
alter policy comments_select on public.comments using ((select private.can_read()));
alter policy dashboards_insert on public.dashboards
  with check ((owner_id = (select auth.uid())) and (select private.can_read()));
alter policy dashboards_select on public.dashboards
  using ((select private.can_read()) and ((owner_id = (select auth.uid())) or published));
alter policy github_installations_select on public.github_installations using ((select private.can_read()));
alter policy metrics_snapshots_select on public.metrics_snapshots using ((select private.can_read()));
alter policy pull_requests_select on public.pull_requests using ((select private.can_read()));
alter policy reply_classifications_select on public.reply_classifications using ((select private.can_read()));
alter policy repos_select on public.repos using ((select private.can_read()));
alter policy repos_update_admin on public.repos
  using ((select private.is_admin()) and (select private.can_read()))
  with check ((select private.is_admin()) and (select private.can_read()));
alter policy sync_runs_select on public.sync_runs using ((select private.can_read()));
alter policy threads_select on public.threads using ((select private.can_read()));
