-- Firewall-safe writes for the chat assistant and AI runs (follows 20260112000000_service_upsert_b64.sql).
-- Chat questions, assistant answers, conversation titles and insights reports can quote attacks such as
-- <script> or ../../, which the Amplify managed firewall blocks in request bodies. These writes now travel
-- base64-encoded too. All functions are service_role only.

-- 1. Bulk upsert: also allow chat_messages (assistant answers).
create or replace function public.service_upsert_b64(p_table text, p_conflict text, p_rows text)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_rows jsonb;
  v_cols text[];
  v_conflict text[];
  v_updates text;
  v_sql text;
  v_count integer;
begin
  if p_table not in ('comments', 'threads', 'pull_requests', 'chat_messages') then
    raise exception 'service_upsert_b64: table % is not allowed', p_table using errcode = '42501';
  end if;
  v_rows := convert_from(decode(p_rows, 'base64'), 'UTF8')::jsonb;
  if jsonb_typeof(v_rows) <> 'array' or jsonb_array_length(v_rows) = 0 then
    return 0;
  end if;
  select array_agg(k order by k) into v_cols
  from jsonb_object_keys(v_rows -> 0) as k
  where exists (
    select 1 from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = p_table and c.column_name = k
  );
  v_conflict := string_to_array(replace(p_conflict, ' ', ''), ',');
  if v_cols is null or not (v_conflict <@ v_cols) then
    raise exception 'service_upsert_b64: conflict columns must be present in the rows' using errcode = '22023';
  end if;
  select string_agg(format('%I = excluded.%I', c, c), ', ') into v_updates
  from unnest(v_cols) as c
  where c <> all (v_conflict);
  v_sql := format(
    'insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1) on conflict (%s) do %s',
    p_table,
    (select string_agg(format('%I', c), ', ') from unnest(v_cols) as c),
    (select string_agg(format('%I', c), ', ') from unnest(v_cols) as c),
    p_table,
    (select string_agg(format('%I', c), ', ') from unnest(v_conflict) as c),
    case when v_updates is null then 'nothing' else 'update set ' || v_updates end
  );
  execute v_sql using v_rows;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 2. Update of one row by id, with base64 JSON values (conversation title, AI run report).
create function public.service_update_b64(p_table text, p_id uuid, p_values text)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_values jsonb;
  v_cols text[];
  v_count integer;
begin
  if p_table not in ('chat_conversations', 'ai_runs') then
    raise exception 'service_update_b64: table % is not allowed', p_table using errcode = '42501';
  end if;
  v_values := convert_from(decode(p_values, 'base64'), 'UTF8')::jsonb;
  if jsonb_typeof(v_values) <> 'object' then
    raise exception 'service_update_b64: values must be a JSON object' using errcode = '22023';
  end if;
  select array_agg(k order by k) into v_cols
  from jsonb_object_keys(v_values) as k
  where k <> 'id' and exists (
    select 1 from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = p_table and c.column_name = k
  );
  if v_cols is null then
    return 0;
  end if;
  execute format(
    'update public.%I set (%s) = (select %s from jsonb_populate_record(null::public.%I, $1)) where id = $2',
    p_table,
    (select string_agg(format('%I', c), ', ') from unnest(v_cols) as c),
    (select string_agg(format('%I', c), ', ') from unnest(v_cols) as c),
    p_table
  ) using v_values, p_id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function public.service_update_b64(text, uuid, text) from public, anon, authenticated;
grant execute on function public.service_update_b64(text, uuid, text) to service_role;

-- 3. Chat quota reservation with the question base64-encoded; same result as chat_reserve_message.
create function public.chat_reserve_message_b64(p_user_id text, p_conversation_id uuid, p_content_b64 text)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select public.chat_reserve_message(p_user_id, p_conversation_id, convert_from(decode(p_content_b64, 'base64'), 'UTF8'));
$$;
revoke execute on function public.chat_reserve_message_b64(text, uuid, text) from public, anon, authenticated;
grant execute on function public.chat_reserve_message_b64(text, uuid, text) to service_role;
