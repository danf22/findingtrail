-- Accounts that are not developers: exact usernames (GitHub logins or GitLab usernames) of machine users whose
-- comments must not count as developer replies. A JSON array of strings:
--   ["ci-helper"]
-- The sync reads the list for GitHub and GitLab. A listed account that is also a scanner stays a scanner.
create or replace function public.is_non_developer_accounts(v jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select case
    when jsonb_typeof(v) is distinct from 'array' then false
    when jsonb_array_length(v) > 50 then false
    else not exists (
      select 1 from jsonb_array_elements(v) e
      where jsonb_typeof(e) is distinct from 'string'
        or coalesce((e #>> '{}') !~ '^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$', true)
    )
    and (select count(distinct lower(e #>> '{}')) from jsonb_array_elements(v) e) = jsonb_array_length(v)
  end
$$;

alter table public.app_config
  add column non_developer_accounts jsonb not null default '[]'::jsonb
    constraint app_config_non_developer_accounts_valid check (public.is_non_developer_accounts(non_developer_accounts));

-- Admins edit the list from the browser (column grant, see 20260120000000_app_config_column_grant.sql). Row policy
-- app_config_update_admin still applies.
grant update (non_developer_accounts) on public.app_config to authenticated;

-- Changing either list sends every GitLab project back to the start of its history (cursor null) so the next sync
-- reads its merge requests again and classifies the stored comments with the new lists. The trigger created in
-- 20260123000000_gitlab_scanner_accounts.sql keeps calling this function.
create or replace function public.gitlab_accounts_reset_cursors() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.gitlab_scanner_accounts is distinct from old.gitlab_scanner_accounts
    or new.non_developer_accounts is distinct from old.non_developer_accounts then
    update public.repos set cursor = null, sync_state = 'pending' where source = 'gitlab';
  end if;
  return new;
end;
$$;
revoke all on function public.gitlab_accounts_reset_cursors() from public;
