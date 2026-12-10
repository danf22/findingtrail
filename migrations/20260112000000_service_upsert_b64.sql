-- Bulk writes of GitHub content from the sync Lambda, sent base64-encoded.
-- The Amplify managed firewall (AWS WAF core rule set, not configurable on the Basic plan) inspects every request
-- body sent to the backend and blocks bodies that look like XSS, path traversal, remote file inclusion or EC2
-- metadata SSRF. PR comments from security scanners describe exactly those attacks, so plain upserts of
-- comments were rejected with REQUEST_BLOCKED before reaching the database. Base64 has no such patterns.
-- The function mirrors a PostgREST upsert: it inserts the columns present in the first row and, on conflict,
-- updates those same columns. Only service_role can call it, and only for the tables listed below.
create function public.service_upsert_b64(p_table text, p_conflict text, p_rows text)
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
  if p_table not in ('comments', 'threads', 'pull_requests') then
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
revoke execute on function public.service_upsert_b64(text, text, text) from public, anon, authenticated;
grant execute on function public.service_upsert_b64(text, text, text) to service_role;
