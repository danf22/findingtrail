-- GitLab scanner accounts: usernames that post a scanner's comments without being flagged as bots by GitLab
-- (the Snyk integration comments as the ordinary user `snyk`). Each entry maps one exact username to one tool id:
--   [{"username": "snyk", "tool": "snyk"}]
-- The sync reads the list for GitLab projects only. It never relaxes the bot requirement for GitHub or for users
-- that are not listed.
create or replace function public.is_gitlab_scanner_accounts(v jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select case
    when jsonb_typeof(v) is distinct from 'array' then false
    when jsonb_array_length(v) > 50 then false
    else not exists (
      select 1 from jsonb_array_elements(v) e
      where jsonb_typeof(e) is distinct from 'object'
        or (case when jsonb_typeof(e) = 'object' then (select count(*) from jsonb_object_keys(e)) else 0 end) <> 2
        or jsonb_typeof(e -> 'username') is distinct from 'string'
        or jsonb_typeof(e -> 'tool') is distinct from 'string'
        or coalesce((e ->> 'username') !~ '^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$', true)
        or coalesce((e ->> 'tool') not in ('aikido', 'snyk', 'wiz', 'sonarqube', 'dependabot', 'continuum'), true)
    )
    and (select count(distinct lower(e ->> 'username')) from jsonb_array_elements(v) e) = jsonb_array_length(v)
  end
$$;
alter table public.app_config
  add column gitlab_scanner_accounts jsonb not null default '[]'::jsonb
    constraint app_config_gitlab_scanner_accounts_valid check (public.is_gitlab_scanner_accounts(gitlab_scanner_accounts));
-- Admins edit the list from the browser (column grant, see 20260120000000_app_config_column_grant.sql). Row policy
-- app_config_update_admin still applies.
grant update (gitlab_scanner_accounts) on public.app_config to authenticated;
-- Comments of a listed user were stored as developer comments before the user was listed. Changing the list sends
-- every GitLab project back to the start of its history (cursor null) so the next sync reads its merge requests again
-- and the stored comments are classified with the new list. Rows are upserted, so nothing is duplicated or deleted.
create or replace function public.gitlab_accounts_reset_cursors() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.gitlab_scanner_accounts is distinct from old.gitlab_scanner_accounts then
    update public.repos set cursor = null, sync_state = 'pending' where source = 'gitlab';
  end if;
  return new;
end;
$$;
revoke all on function public.gitlab_accounts_reset_cursors() from public;
create trigger app_config_gitlab_accounts_reset after update on public.app_config
  for each row execute function public.gitlab_accounts_reset_cursors();
