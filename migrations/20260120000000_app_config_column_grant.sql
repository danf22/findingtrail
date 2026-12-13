-- app_config was writable by admins on every column (table-wide grant). That let an admin point gitlab_host at an
-- arbitrary host and receive the stored GitLab token on the next sync. Admins now update only the columns the
-- settings screens edit (tools, demo mode, AI, chat limit, false-positive cost). gitlab_host, gitlab_account and
-- gitlab_connected_at are written only by the github-sync Lambda (service_role, which this grant does not affect).
-- The row-level policy app_config_update_admin is unchanged.
revoke update on public.app_config from authenticated;
grant update (
  tools,
  demo_mode,
  cost_minutes_per_fp,
  cost_hourly_rate,
  cost_currency,
  chat_daily_limit,
  ai_model_id,
  ai_max_tokens,
  ai_schedule_enabled
) on public.app_config to authenticated;
