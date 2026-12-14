-- Slack notifications (off by default). The webhook URL itself lives in SSM, never in the database.
-- slack_enabled_at and slack_connected_at are written only by the sync Lambda (service role) and the trigger below.
alter table public.app_config
  add column slack_enabled boolean not null default false,
  add column slack_enabled_at timestamptz,
  add column slack_connected_at timestamptz,
  add column slack_rule_new_finding boolean not null default true,
  add column slack_min_severity text not null default 'high' check (slack_min_severity in ('critical', 'high')),
  add column slack_rule_merged_open boolean not null default true,
  add column slack_rule_no_reply boolean not null default true,
  add column slack_no_reply_hours integer not null default 48 check (slack_no_reply_hours between 1 and 720),
  add constraint app_config_slack_needs_webhook check (slack_enabled = false or slack_connected_at is not null);
-- Admins edit the settings from the browser (column grant, see 20260120000000_app_config_column_grant.sql).
-- slack_enabled_at and slack_connected_at are deliberately not granted. Row policy app_config_update_admin still applies.
grant update (slack_enabled, slack_rule_new_finding, slack_min_severity, slack_rule_merged_open, slack_rule_no_reply, slack_no_reply_hours)
  on public.app_config to authenticated;
-- Stamps the moment the master switch goes from off to on. Rules only look at events after this time.
create or replace function public.slack_set_enabled_at() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.slack_enabled and not old.slack_enabled then
    new.slack_enabled_at := now();
  end if;
  return new;
end;
$$;
create trigger app_config_slack_enabled_at before update on public.app_config
  for each row execute function public.slack_set_enabled_at();
-- One row per thread and rule already notified. No grants or policies: only the service role touches it.
create table public.slack_notifications_sent (
  thread_id text not null,
  rule text not null check (rule in ('new_finding', 'merged_open', 'no_reply')),
  outcome text not null default 'sent' check (outcome in ('sent', 'summarized')),
  sent_at timestamptz not null default now(),
  primary key (thread_id, rule)
);
alter table public.slack_notifications_sent enable row level security;
