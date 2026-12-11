-- Self sign-up for AWS employees (hackathon judges): anyone can create an account, but only these users read data:
--   * members: every account that existed before sign-up opened (the admin and the old demo account), plus any
--     account an admin adds later;
--   * an @amazon.com address that the user verified through the emailed link (the JWT's email_verified claim).
-- The platform has no setting that limits sign-up to a domain, so the limit lives here, in the read gate that every
-- data policy calls. An account at another domain, or an unverified @amazon.com one, signs in but reads nothing.
create table public.members (
  user_id text primary key references auth."user" (id) on delete cascade,
  note text,
  created_at timestamptz not null default now()
);
alter table public.members enable row level security;
-- No grants to anon or authenticated: only the security definer functions below read it.
insert into public.members (user_id, note)
select u.id, 'existing account when self sign-up opened' from auth."user" u
on conflict (user_id) do nothing;

-- Exact domain match on a verified address: "@amazon.com" must be the end of the address, so
-- x@amazon.com.example.org and x@notamazon.com do not pass. Sign-up accepts unconfirmed addresses, so the email is
-- trusted only together with email_verified.
create function private.is_amazon_email() returns boolean
language sql stable security definer set search_path = ''
as $$
  select right(lower(coalesce((select auth.email()), '')), 11) = '@amazon.com'
    and position('@' in lower(coalesce((select auth.email()), ''))) = length(coalesce((select auth.email()), '')) - 10;
$$;
create function private.is_amazon_verified() returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_amazon_email() and coalesce(((select auth.jwt()) ->> 'email_verified')::boolean, false);
$$;
grant execute on function private.is_amazon_email() to authenticated;
grant execute on function private.is_amazon_verified() to authenticated;

-- The read gate: members, or a verified @amazon.com address.
create or replace function private.can_read() returns boolean
language sql stable security definer set search_path = ''
as $$
  select (select auth.uid()) is not null
    and (exists (select 1 from public.members m where m.user_id = (select auth.uid())) or private.is_amazon_verified());
$$;

-- Verified @amazon.com users are read-only admins (auditors), like the judges' account was. Writes and admin RPCs
-- keep checking private.is_admin(), so they cannot change settings or start syncs or AI runs.
create or replace function private.is_auditor() returns boolean
language sql stable security definer set search_path = ''
as $$
  select (exists (select 1 from public.auditors a where a.user_id = (select auth.uid())) or private.is_amazon_verified())
    and not private.is_admin();
$$;

-- whoami tells the client what to show. The MFA exemption now also covers @amazon.com addresses (verified or not, so
-- a new user is not sent to TOTP enrollment before the verification screen); it never applies to admins and grants no
-- data by itself: reads still need can_read.
create or replace function public.whoami() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'is_admin', private.is_admin(),
    'is_auditor', private.is_auditor(),
    'can_read', private.can_read(),
    'amazon_email', private.is_amazon_email(),
    'email_verified', coalesce(((select auth.jwt()) ->> 'email_verified')::boolean, false),
    'mfa_exempt', (not private.is_admin())
      and (exists (select 1 from public.mfa_exempt_users e where e.user_id = (select auth.uid())) or private.is_amazon_email())
  );
$$;

-- The assistant spends Bedrock tokens: the chat Lambda calls whoami with the caller's own token and refuses a caller
-- whose can_read is false, before any quota is reserved or any model is called.
