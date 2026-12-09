-- Public repositories outside the GitHub App installation, added by an admin and read with an installation token.
-- Rows are created and deleted only by the github-sync Lambda (service_role, after an admin check).
-- Authenticated users keep the column-level grant on repos.included only, so they cannot set or clear this flag.
alter table public.repos
  add column external boolean not null default false;
