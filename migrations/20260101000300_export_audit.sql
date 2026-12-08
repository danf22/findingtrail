-- Export audit trail. Rows are written only through public.log_export(); comment bodies are never stored.

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default auth.uid(),
  action text not null,
  params jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_user_created_at_idx on public.audit_log (user_id, created_at);
alter table public.audit_log enable row level security;
grant select on public.audit_log to authenticated;
create policy audit_log_select_admin on public.audit_log
  for select to authenticated
  using (private.is_admin() and private.can_read());

-- Called by the client BEFORE it builds the CSV. If it raises, no file is produced.
create function public.log_export(filters jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.can_read() then
    raise exception 'Sign-in is required' using errcode = '42501';
  end if;
  if filters is null or jsonb_typeof(filters) <> 'object' then
    raise exception 'filters must be a JSON object' using errcode = '22023';
  end if;
  insert into public.audit_log (user_id, action, params)
  values ((select auth.uid()), 'export', filters);
end;
$$;
revoke execute on function public.log_export(jsonb) from public;
grant execute on function public.log_export(jsonb) to authenticated;

-- Lets the client decide what to render.
create function public.whoami() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('is_admin', private.is_admin());
$$;
revoke execute on function public.whoami() from public;
grant execute on function public.whoami() to authenticated;
