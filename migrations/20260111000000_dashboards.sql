-- Saved dashboards. The assistant proposes a spec, the user saves it. Each user owns their dashboards and may share one
-- by publishing it, which only admins can do. Rules are enforced here (RLS plus triggers), not in the client.
-- Existing policies and functions are untouched.

-- Structural check for the stored spec: { "version": 1, "widgets": [1..12 objects] } and at most 32768 characters.
-- CASE keeps jsonb_array_length from running on non-arrays. Widget contents are validated by the client parser.
create function private.dashboard_spec_ok(spec jsonb) returns boolean
language sql immutable
as $$
  select case
    when jsonb_typeof(spec) <> 'object' then false
    when spec -> 'version' is distinct from '1'::jsonb then false
    when jsonb_typeof(spec -> 'widgets') <> 'array' then false
    when jsonb_array_length(spec -> 'widgets') not between 1 and 12 then false
    when exists (select 1 from jsonb_array_elements(spec -> 'widgets') w where jsonb_typeof(w) <> 'object') then false
    else octet_length(spec::text) <= 32768
  end;
$$;
grant execute on function private.dashboard_spec_ok(jsonb) to authenticated;

create table public.dashboards (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null references auth."user" (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  spec jsonb not null check (private.dashboard_spec_ok(spec)),
  published boolean not null default false,
  published_at timestamptz,
  published_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index dashboards_owner_idx on public.dashboards (owner_id, updated_at desc);
create index dashboards_published_idx on public.dashboards (published) where published;

alter table public.dashboards enable row level security;
-- Nothing for anon.
grant select, insert, update, delete on public.dashboards to authenticated;

-- Read: own dashboards and published ones.
create policy dashboards_select on public.dashboards
  for select to authenticated
  using (private.can_read() and (owner_id = (select auth.uid()) or published));
-- Create: only for yourself. The trigger forces published=false.
create policy dashboards_insert on public.dashboards
  for insert to authenticated
  with check (owner_id = (select auth.uid()) and private.can_read());
-- Update: only the owner. Moderation (unpublishing someone else's row) goes through public.unpublish_dashboard below,
-- because an UPDATE must also satisfy the select policy afterwards and an unpublished foreign row is not readable.
-- Auditors are not admins (private.is_admin() is false for them), so they only get owner rights.
create policy dashboards_update on public.dashboards
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
-- Delete: only the owner.
create policy dashboards_delete on public.dashboards
  for delete to authenticated
  using (owner_id = (select auth.uid()));

-- Insert guard: at most 20 dashboards per owner, never created published, timestamps set by the server.
create function private.dashboards_before_insert() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Serialize concurrent inserts of the same owner so the count below cannot be raced past the limit.
  perform pg_advisory_xact_lock(hashtext(new.owner_id));
  if (select count(*) from public.dashboards d where d.owner_id = new.owner_id) >= 20 then
    raise exception 'Dashboard limit reached (20)' using errcode = '54000';
  end if;
  new.published := false;
  new.published_at := null;
  new.published_by := null;
  new.created_at := now();
  new.updated_at := now();
  return new;
end;
$$;
revoke execute on function private.dashboards_before_insert() from public;
create trigger dashboards_before_insert before insert on public.dashboards
  for each row execute function private.dashboards_before_insert();

-- Update guard: owner is immutable; only admins change `published`; admins publish only their own rows;
-- on someone else's row (reached through unpublish_dashboard) only published true -> false is allowed; published_* and updated_at are server-maintained.
create function private.dashboards_before_update() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  uid text := (select auth.uid());
begin
  if new.owner_id is distinct from old.owner_id then
    raise exception 'The owner of a dashboard cannot change' using errcode = '42501';
  end if;
  if new.id is distinct from old.id or new.created_at is distinct from old.created_at then
    raise exception 'This column cannot change' using errcode = '42501';
  end if;
  if new.published is distinct from old.published then
    if not private.is_admin() then
      raise exception 'Only admins can publish or unpublish a dashboard' using errcode = '42501';
    end if;
    if new.published and old.owner_id is distinct from uid then
      raise exception 'Admins can only publish their own dashboards' using errcode = '42501';
    end if;
  end if;
  if old.owner_id is distinct from uid then
    -- Someone else's row (admin moderation): only published true -> false.
    if not (old.published and not new.published)
       or new.title is distinct from old.title
       or new.spec is distinct from old.spec then
      raise exception 'Admins can only unpublish other users'' dashboards' using errcode = '42501';
    end if;
  end if;
  if new.published is distinct from old.published then
    new.published_at := case when new.published then now() else null end;
    new.published_by := case when new.published then uid else null end;
  else
    new.published_at := old.published_at;
    new.published_by := old.published_by;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke execute on function private.dashboards_before_update() from public;
create trigger dashboards_before_update before update on public.dashboards
  for each row execute function private.dashboards_before_update();
-- Admin moderation: unpublish any published dashboard without making unpublished foreign rows readable.
-- The update guard trigger still runs and maintains published_at/published_by.
create function public.unpublish_dashboard(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.is_admin() or not private.can_read() then
    raise exception 'Admin access is required' using errcode = '42501';
  end if;
  update public.dashboards set published = false where id = p_id and published;
end;
$$;
revoke execute on function public.unpublish_dashboard(uuid) from public;
grant execute on function public.unpublish_dashboard(uuid) to authenticated;
