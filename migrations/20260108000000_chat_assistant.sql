-- Chat assistant: conversations, messages, per-user daily quota and 30-day retention.
-- Conversations and messages are written only by the chat Lambda (service_role) with the user_id taken from the verified token.
-- Users read and delete only their own rows (RLS). Prompts and tool results are never stored, only questions and answers.
alter table public.app_config
  add column chat_daily_limit integer not null default 30 check (chat_daily_limit between 1 and 500);
create table public.chat_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references auth."user" (id) on delete cascade,
  title text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days'
);
create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chat_conversations (id) on delete cascade,
  user_id text not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  model_id text,
  input_tokens integer,
  output_tokens integer,
  tool_calls integer,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days'
);
-- Daily counter per user (UTC day). Kept apart from chat_messages so deleting a conversation does not refund the quota.
create table public.chat_quota (
  user_id text not null references auth."user" (id) on delete cascade,
  day date not null,
  used integer not null default 0 check (used >= 0),
  primary key (user_id, day)
);
create index chat_conversations_user_updated_idx on public.chat_conversations (user_id, updated_at desc);
create index chat_messages_user_created_idx on public.chat_messages (user_id, created_at);
create index chat_messages_conversation_created_idx on public.chat_messages (conversation_id, created_at);
alter table public.chat_conversations enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_quota enable row level security;
-- chat_quota has no grants or policies: only the security definer functions below touch it.
-- No insert/update grants: only service_role writes.
grant select, delete on public.chat_conversations to authenticated;
grant select on public.chat_messages to authenticated;
create policy chat_conversations_select on public.chat_conversations
  for select to authenticated using (user_id = (select auth.uid()) and expires_at > now());
create policy chat_conversations_delete on public.chat_conversations
  for delete to authenticated using (user_id = (select auth.uid()));
create policy chat_messages_select on public.chat_messages
  for select to authenticated using (user_id = (select auth.uid()) and expires_at > now());
-- Reserves one message of the user's daily quota (UTC day) and stores the question, atomically per user.
-- Returns {allowed, used, limit, conversation_id, message_id}. When the conversation id is not the user's, allowed is false
-- with reason 'not_found' and nothing is written.
create function public.chat_reserve_message(p_user_id text, p_conversation_id uuid, p_content text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_limit integer;
  v_used integer;
  v_conv uuid := p_conversation_id;
  v_msg uuid;
begin
  if p_user_id is null or p_user_id = '' or p_content is null or p_content = '' then
    raise exception 'user and content are required' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext(p_user_id));
  select c.chat_daily_limit into v_limit from public.app_config c where c.id = 'singleton';
  v_limit := coalesce(v_limit, 30);
  select coalesce(sum(q.used), 0) into v_used from public.chat_quota q
    where q.user_id = p_user_id and q.day = (now() at time zone 'utc')::date;
  if v_conv is not null and not exists (
    select 1 from public.chat_conversations c where c.id = v_conv and c.user_id = p_user_id and c.expires_at > now()
  ) then
    return jsonb_build_object('allowed', false, 'reason', 'not_found', 'used', v_used, 'limit', v_limit);
  end if;
  if v_used >= v_limit then
    return jsonb_build_object('allowed', false, 'reason', 'quota_exceeded', 'used', v_used, 'limit', v_limit);
  end if;
  if v_conv is null then
    insert into public.chat_conversations (user_id) values (p_user_id) returning id into v_conv;
  else
    update public.chat_conversations set updated_at = now(), expires_at = now() + interval '30 days' where id = v_conv;
  end if;
  insert into public.chat_messages (conversation_id, user_id, role, content)
  values (v_conv, p_user_id, 'user', p_content) returning id into v_msg;
  insert into public.chat_quota (user_id, day, used) values (p_user_id, (now() at time zone 'utc')::date, 1)
  on conflict (user_id, day) do update set used = public.chat_quota.used + 1;
  return jsonb_build_object('allowed', true, 'used', v_used + 1, 'limit', v_limit, 'conversation_id', v_conv, 'message_id', v_msg);
end;
$$;
revoke execute on function public.chat_reserve_message(text, uuid, text) from public, anon, authenticated;
grant execute on function public.chat_reserve_message(text, uuid, text) to service_role;
-- Gives the quota back when a turn failed: removes the reserved question and decrements today's counter.
create function public.chat_release_message(p_user_id text, p_message_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_deleted integer;
begin
  perform pg_advisory_xact_lock(hashtext(p_user_id));
  delete from public.chat_messages where id = p_message_id and user_id = p_user_id and role = 'user';
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    update public.chat_quota set used = greatest(used - 1, 0) where user_id = p_user_id and day = (now() at time zone 'utc')::date;
  end if;
end;
$$;
revoke execute on function public.chat_release_message(text, uuid) from public, anon, authenticated;
grant execute on function public.chat_release_message(text, uuid) to service_role;
-- Deletes expired conversations (messages cascade) and any expired message left over.
create function public.chat_purge_expired() returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_conv integer;
  v_msg integer;
begin
  delete from public.chat_conversations where expires_at <= now();
  get diagnostics v_conv = row_count;
  delete from public.chat_messages where expires_at <= now();
  get diagnostics v_msg = row_count;
  delete from public.chat_quota where day < (now() at time zone 'utc')::date - 2;
  return v_conv + v_msg;
end;
$$;
revoke execute on function public.chat_purge_expired() from public, anon, authenticated;
grant execute on function public.chat_purge_expired() to service_role;
-- Today's usage of the caller.
create function public.chat_usage() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_limit integer;
  v_used integer;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in is required' using errcode = '42501';
  end if;
  select c.chat_daily_limit into v_limit from public.app_config c where c.id = 'singleton';
  select coalesce(sum(q.used), 0) into v_used from public.chat_quota q
    where q.user_id = (select auth.uid()) and q.day = (now() at time zone 'utc')::date;
  return jsonb_build_object('used', v_used, 'limit', coalesce(v_limit, 30));
end;
$$;
revoke execute on function public.chat_usage() from public, anon;
grant execute on function public.chat_usage() to authenticated;
-- Admin readout: messages and users today (UTC) and token sums of the last 30 days (of stored messages).
create function public.chat_usage_admin() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.is_admin() then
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
revoke execute on function public.chat_usage_admin() from public, anon;
grant execute on function public.chat_usage_admin() to authenticated;
