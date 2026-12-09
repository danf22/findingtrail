-- Read-only admin ("auditor"): sees what admins see, changes nothing. Used for the hackathon judges' account.
-- Only the admin-only READS are opened to auditors. Every write policy and admin RPC keeps checking private.is_admin(),
-- whose meaning does not change, so an auditor cannot write, run actions or call admin RPCs.
create table public.auditors (
  user_id text primary key references auth."user" (id) on delete cascade,
  note text,
  created_at timestamptz not null default now()
);
alter table public.auditors enable row level security;
-- No grants to anon or authenticated: only the security definer functions below read it.
-- A real admin is never reported as an auditor, so granting both roles cannot confuse the client.
create function private.is_auditor() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.auditors a where a.user_id = (select auth.uid()))
    and not private.is_admin();
$$;
grant execute on function private.is_auditor() to authenticated;
-- Audit log: admins and auditors read, nobody writes (rows come only from public.log_export()).
drop policy audit_log_select_admin on public.audit_log;
create policy audit_log_select_staff on public.audit_log
  for select to authenticated
  using ((private.is_admin() or private.is_auditor()) and private.can_read());
-- Assistant usage readout for the Admin screen: read-only, so auditors may call it.
create or replace function public.chat_usage_admin() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (private.is_admin() or private.is_auditor()) then
    raise exception 'Admin access is required' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'messages_today', (select coalesce(sum(q.used), 0) from public.chat_quota q where q.day = (now() at time zone 'utc')::date),
      'users_today', (select count(*) from public.chat_quota q where q.day = (now() at time zone 'utc')::date and q.used > 0),
      'input_tokens_30d', coalesce(sum(m.input_tokens) filter (where m.created_at >= now() - interval '30 days'), 0),
      'output_tokens_30d', coalesce(sum(m.output_tokens) filter (where m.created_at >= now() - interval '30 days'), 0)
    )
    from public.chat_messages m
  );
end;
$$;
-- whoami also reports is_auditor. The MFA exemption stays for non-admins only (an auditor may be exempt).
create or replace function public.whoami() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'is_admin', private.is_admin(),
    'is_auditor', private.is_auditor(),
    'mfa_exempt', (not private.is_admin())
      and exists (select 1 from public.mfa_exempt_users e where e.user_id = (select auth.uid()))
  );
$$;
