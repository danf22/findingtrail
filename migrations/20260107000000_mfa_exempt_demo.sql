-- Judge access (hackathon): a read-only demo account that signs in without MFA.
-- The exemption lives only in the database: an admin inserts the account's user id, no client can write it.
-- It never applies to admins, so an exempt account cannot change settings or start syncs or AI runs.
create table public.mfa_exempt_users (
  user_id text primary key,
  note text,
  created_at timestamptz not null default now()
);
alter table public.mfa_exempt_users enable row level security;
-- No grants to anon or authenticated: only whoami (security definer) reads it.

-- whoami now also tells the client whether the caller may skip MFA enrollment.
create or replace function public.whoami() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'is_admin', private.is_admin(),
    'mfa_exempt', (not private.is_admin())
      and exists (select 1 from public.mfa_exempt_users e where e.user_id = (select auth.uid()))
  );
$$;
revoke execute on function public.whoami() from public;
grant execute on function public.whoami() to authenticated;
