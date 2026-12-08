-- Grants and RLS policies. Nothing is granted to anon. Writes to data tables come from seed.sql (admin)
-- and, later, from service_role ingestion; authenticated users only read.

grant select on public.repos to authenticated;
grant select on public.pull_requests to authenticated;
grant select on public.threads to authenticated;
grant select on public.comments to authenticated;
grant select on public.sync_runs to authenticated;
grant select on public.metrics_snapshots to authenticated;
grant select, update on public.app_config to authenticated;

create policy repos_select on public.repos
  for select to authenticated using (private.can_read());
create policy pull_requests_select on public.pull_requests
  for select to authenticated using (private.can_read());
create policy threads_select on public.threads
  for select to authenticated using (private.can_read());
create policy comments_select on public.comments
  for select to authenticated using (private.can_read());
create policy sync_runs_select on public.sync_runs
  for select to authenticated using (private.can_read());
create policy metrics_snapshots_select on public.metrics_snapshots
  for select to authenticated using (private.can_read());
create policy app_config_select on public.app_config
  for select to authenticated using (private.can_read());

-- Only admins change the configuration.
create policy app_config_update_admin on public.app_config
  for update to authenticated
  using (private.is_admin() and private.can_read())
  with check (private.is_admin() and private.can_read());
