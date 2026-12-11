-- Every account must use MFA, self sign-ups included: whoami no longer exempts addresses at an allowed sign-up domain.
-- The only exemption left is a row an admin puts in public.mfa_exempt_users, and it never applies to admins.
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
      and exists (select 1 from public.mfa_exempt_users e where e.user_id = (select auth.uid()))
  );
$$;
