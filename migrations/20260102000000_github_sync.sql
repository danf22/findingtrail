-- GitHub App connection, repo selection and sync bookkeeping.
-- Writes to these tables come from the github-sync Lambda as service_role; the only
-- write open to authenticated users is the admin toggle repos.included.
create table public.github_installations (
  installation_id bigint primary key,
  account_login text,
  account_type text,
  repository_selection text,
  connected_by text,
  connected_at timestamptz,
  suspended_at timestamptz,
  validated_at timestamptz
);
alter table public.github_installations enable row level security;
-- Idempotency log for webhook deliveries (service_role only, no policies).
create table public.webhook_deliveries (
  delivery_id text primary key,
  received_at timestamptz,
  event text
);
alter table public.webhook_deliveries enable row level security;
alter table public.repos
  add column source text not null default 'github',
  add column github_id bigint,
  add column private boolean,
  add column last_sync_at timestamptz,
  add column last_error text,
  add column installation_id bigint;
-- Every row that exists before this migration came from the demo seed.
update public.repos set source = 'demo';
alter table public.sync_runs
  add column status text,
  add column progress jsonb;
grant select on public.github_installations to authenticated;
create policy github_installations_select on public.github_installations
  for select to authenticated using (private.can_read());
-- Admins pick which repos are ingested. Column-level grant: no other repos column is writable.
grant update (included) on public.repos to authenticated;
create policy repos_update_admin on public.repos
  for update to authenticated
  using (private.is_admin() and private.can_read())
  with check (private.is_admin() and private.can_read());
