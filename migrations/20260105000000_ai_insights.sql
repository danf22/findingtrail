-- Bedrock AI analysis: reply classification, insight reports and the admin-chosen model.
-- app_config gets the model settings; no new grant is needed because app_config already has select/update
-- for authenticated with an admin-only update policy.
-- ai_runs and reply_classifications are written only by the github-sync Lambda (service_role, after an admin check),
-- except for admin corrections, which go through public.correct_classification(). Comment bodies and prompts are never stored.
alter table public.app_config
  add column ai_model_id text,
  add column ai_max_tokens integer check (ai_max_tokens between 256 and 16000),
  add column ai_schedule_enabled boolean not null default false;
create table public.ai_runs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('insights', 'classify', 'test')),
  trigger text not null default 'manual' check (trigger in ('manual', 'schedule')),
  model_id text not null,
  status text not null default 'running' check (status in ('running', 'succeeded', 'partial', 'failed')),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  requested_by text,
  filters jsonb,
  input_tokens integer,
  output_tokens integer,
  latency_ms integer,
  error_code text,
  report jsonb,
  stats jsonb
);
create index ai_runs_kind_created_at_idx on public.ai_runs (kind, created_at desc);
alter table public.ai_runs enable row level security;
grant select on public.ai_runs to authenticated;
create policy ai_runs_select on public.ai_runs
  for select to authenticated using (private.can_read());
-- One label per thread, covering all of its non-deleted developer replies.
-- input_hash is the sha256 of the masked replies, so the AI only re-labels a thread when they change.
create table public.reply_classifications (
  thread_id text primary key,
  label text not null check (label in ('false_positive', 'fixed', 'risk_accepted', 'question', 'other')),
  confidence numeric not null default 0 check (confidence between 0 and 1),
  source text not null default 'ai' check (source in ('ai', 'admin')),
  ai_label text,
  model_id text,
  input_hash text,
  classified_at timestamptz,
  corrected_by text,
  corrected_at timestamptz
);
alter table public.reply_classifications enable row level security;
grant select on public.reply_classifications to authenticated;
create policy reply_classifications_select on public.reply_classifications
  for select to authenticated using (private.can_read());
-- Admin correction. The original AI label stays in ai_label; the AI never overwrites source = 'admin'.
create function public.correct_classification(p_thread_id text, p_label text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.is_admin() or not private.can_read() then
    raise exception 'Admin access is required' using errcode = '42501';
  end if;
  if p_thread_id is null or p_thread_id = '' then
    raise exception 'thread id is required' using errcode = '22023';
  end if;
  if p_label is null or p_label not in ('false_positive', 'fixed', 'risk_accepted', 'question', 'other') then
    raise exception 'invalid label' using errcode = '22023';
  end if;
  insert into public.reply_classifications (thread_id, label, confidence, source, corrected_by, corrected_at)
  values (p_thread_id, p_label, 1, 'admin', (select auth.uid()), now())
  on conflict (thread_id) do update
    set label = excluded.label,
        confidence = 1,
        source = 'admin',
        corrected_by = excluded.corrected_by,
        corrected_at = excluded.corrected_at;
end;
$$;
revoke execute on function public.correct_classification(text, text) from public;
grant execute on function public.correct_classification(text, text) to authenticated;
