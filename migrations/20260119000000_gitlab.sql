-- GitLab projects next to GitHub repositories. A GitLab project is a `repos` row with source = 'gitlab', its
-- full_name prefixed with the host ("gitlab.com/group/project") so it never collides with a GitHub "owner/repo",
-- and its numeric project id in provider_project_id. Rows are written only by the github-sync Lambda (service_role);
-- admins still change only `included` (existing column grant and policy).
-- The connection is one GitLab host with one read-only access token. The token lives in SSM Parameter Store, never
-- in the database; app_config keeps the host and the token's account name for display.
alter table public.repos
  add column provider_project_id bigint;
alter table public.app_config
  add column gitlab_host text,
  add column gitlab_account text,
  add column gitlab_connected_at timestamptz;
