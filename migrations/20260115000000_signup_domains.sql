-- Sign-up domains move from code to a table, so an admin can allow another domain without a migration.
-- The table starts with @amazon.com. The read gate, the auditor role and the MFA exemption keep working through
-- private.is_amazon_email(), which now means "an address at an allowed sign-up domain".
create table private.signup_domains (
  domain text primary key check (domain ~ '^@[a-z0-9.-]+\.[a-z]{2,}$'),
  created_at timestamptz not null default now()
);
-- No grants: only the security definer functions below read it.
insert into private.signup_domains (domain) values ('@amazon.com') on conflict do nothing;

-- One "@" and an exact domain match: x@amazon.com.example.org and x@notamazon.com do not pass.
create function private.is_signup_address(p_email text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(lower(p_email), '') ~ '^[^@\s]+@[^@\s]+$'
    and exists (
      select 1 from private.signup_domains d where d.domain = '@' || split_part(lower(p_email), '@', 2)
    );
$$;

create or replace function private.is_amazon_email() returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_signup_address((select auth.email()));
$$;

-- The sign-up form asks before creating an account. It answers yes or no for one address and never lists domains.
create function public.signup_email_allowed(p_email text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select length(coalesce(p_email, '')) between 3 and 254 and private.is_signup_address(p_email);
$$;
revoke execute on function public.signup_email_allowed(text) from public;
grant execute on function public.signup_email_allowed(text) to anon, authenticated;
grant execute on function private.is_signup_address(text) to authenticated;
