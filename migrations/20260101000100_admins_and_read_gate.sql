-- Admins table and the helper functions used by every RLS policy.
-- The platform has no groups or claims, so the viewer/admin split lives in this table.

create table public.admins (
  user_id text primary key references auth."user" (id) on delete cascade
);
alter table public.admins enable row level security;
grant select on public.admins to authenticated;
create policy admins_select_own on public.admins
  for select to authenticated
  using (user_id = (select auth.uid()));

create schema if not exists private;
grant usage on schema private to authenticated;

create function private.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()));
$$;

-- Read gate used by every data policy: any signed-in user (sign-up is disabled, so only admin-created users exist).
-- MFA is NOT enforced here: SQL cannot read auth."user"."twoFactorEnabled" (permission denied, verified on
-- `aws amplifygen3 local run`) and the session JWT has no MFA claim. The client enforces enrollment and the
-- TOTP step at every sign-in. Known limitation: a signed-in user without MFA can still call the data API directly.
-- To change who can read (e.g. the pending judge-access decision) replace this function in a NEW migration.
create function private.can_read() returns boolean
language sql stable security definer set search_path = ''
as $$
  select (select auth.uid()) is not null;
$$;

grant execute on function private.is_admin() to authenticated;
grant execute on function private.can_read() to authenticated;
