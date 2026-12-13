-- Global daily ceiling for the chat assistant (all users together, UTC day).
-- The per-user quota alone does not bound spend: every verified account has its own quota. chat_reserve_message now also
-- takes one unit from a shared daily counter, atomically (one conditional upsert), and refuses when the ceiling is reached.
-- chat_release_message gives both units back. The handler calls it only when no model tokens were billed.
alter table public.app_config
  add column chat_global_daily_limit integer not null default 1000 check (chat_global_daily_limit between 1 and 10000);
-- Admins edit it from the Assistant settings (column grant, see 20260120000000_app_config_column_grant.sql). The check
-- above bounds what an admin can set. Row policy app_config_update_admin still applies.
grant update (chat_global_daily_limit) on public.app_config to authenticated;
-- One row per UTC day. No grants or policies: only the security definer functions below touch it.
create table public.chat_global_quota (
  day date primary key,
  used integer not null default 0 check (used >= 0)
);
alter table public.chat_global_quota enable row level security;
-- Same contract as before; a new reason 'capacity_exceeded' (allowed = false) means the global ceiling is reached.
create or replace function public.chat_reserve_message(p_user_id text, p_conversation_id uuid, p_content text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_limit integer;
  v_global_limit integer;
  v_used integer;
  v_global_used integer;
  v_day date := (now() at time zone 'utc')::date;
  v_conv uuid := p_conversation_id;
  v_msg uuid;
begin
  if p_user_id is null or p_user_id = '' or p_content is null or p_content = '' then
    raise exception 'user and content are required' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext(p_user_id));
  select c.chat_daily_limit, c.chat_global_daily_limit into v_limit, v_global_limit from public.app_config c where c.id = 'singleton';
  v_limit := coalesce(v_limit, 30);
  v_global_limit := coalesce(v_global_limit, 1000);
  select coalesce(sum(q.used), 0) into v_used from public.chat_quota q where q.user_id = p_user_id and q.day = v_day;
  if v_conv is not null and not exists (
    select 1 from public.chat_conversations c where c.id = v_conv and c.user_id = p_user_id and c.expires_at > now()
  ) then
    return jsonb_build_object('allowed', false, 'reason', 'not_found', 'used', v_used, 'limit', v_limit);
  end if;
  if v_used >= v_limit then
    return jsonb_build_object('allowed', false, 'reason', 'quota_exceeded', 'used', v_used, 'limit', v_limit);
  end if;
  -- Atomic across all users: the update branch runs only while the counter is below the ceiling, otherwise no row comes back.
  insert into public.chat_global_quota as g (day, used) values (v_day, 1)
  on conflict (day) do update set used = g.used + 1 where g.used < v_global_limit
  returning g.used into v_global_used;
  if v_global_used is null then
    return jsonb_build_object('allowed', false, 'reason', 'capacity_exceeded', 'used', v_used, 'limit', v_limit);
  end if;
  if v_conv is null then
    insert into public.chat_conversations (user_id) values (p_user_id) returning id into v_conv;
  else
    update public.chat_conversations set updated_at = now(), expires_at = now() + interval '30 days' where id = v_conv;
  end if;
  insert into public.chat_messages (conversation_id, user_id, role, content)
  values (v_conv, p_user_id, 'user', p_content) returning id into v_msg;
  insert into public.chat_quota (user_id, day, used) values (p_user_id, v_day, 1)
  on conflict (user_id, day) do update set used = public.chat_quota.used + 1;
  return jsonb_build_object('allowed', true, 'used', v_used + 1, 'limit', v_limit, 'conversation_id', v_conv, 'message_id', v_msg);
end;
$$;
revoke execute on function public.chat_reserve_message(text, uuid, text) from public, anon, authenticated;
grant execute on function public.chat_reserve_message(text, uuid, text) to service_role;
-- Gives back the user's unit and the global unit of the day the message was reserved on.
create or replace function public.chat_release_message(p_user_id text, p_message_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_created timestamptz;
  v_day date;
begin
  perform pg_advisory_xact_lock(hashtext(p_user_id));
  delete from public.chat_messages where id = p_message_id and user_id = p_user_id and role = 'user' returning created_at into v_created;
  if v_created is not null then
    v_day := (v_created at time zone 'utc')::date;
    update public.chat_quota set used = greatest(used - 1, 0) where user_id = p_user_id and day = v_day;
    update public.chat_global_quota set used = greatest(used - 1, 0) where day = v_day;
  end if;
end;
$$;
revoke execute on function public.chat_release_message(text, uuid) from public, anon, authenticated;
grant execute on function public.chat_release_message(text, uuid) to service_role;
