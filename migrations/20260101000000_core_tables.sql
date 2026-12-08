-- Core tables mirroring the former Gen 2 data model. Domain values are English (see packages/domain).
-- RLS is enabled here; grants and policies live in 20260101000200_rls_policies.sql.

create table public.repos (
  full_name text primary key,
  archived boolean not null default false,
  included boolean not null default true,
  access_state text,
  last_sync_ok_at timestamptz,
  sync_state text,
  cursor text
);

create table public.pull_requests (
  repo text not null,
  number integer not null,
  title text,
  author text,
  state text,
  base_ref text,
  created_at timestamptz,
  merged_at timestamptz,
  closed_at timestamptz,
  url text,
  merged_with_open_finding boolean not null default false,
  primary key (repo, number)
);

create table public.threads (
  id text primary key,
  repo text not null,
  pr_number integer not null,
  kind text not null,
  path text,
  line integer,
  finding_type text,
  severity text,
  resolved boolean not null default false,
  -- 'open' | 'resolved'
  resolved_state text,
  resolved_by text,
  resolved_by_kind text,
  outdated boolean not null default false,
  first_dev_reply_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz,
  classification text
);
create index threads_repo_created_at_idx on public.threads (repo, created_at);
create index threads_resolved_severity_idx on public.threads (resolved, severity);
create index threads_repo_pr_number_idx on public.threads (repo, pr_number);

create table public.comments (
  github_id bigint primary key,
  thread_id text not null,
  author text,
  role text,
  body text,
  created_at timestamptz,
  updated_at timestamptz,
  deleted boolean not null default false,
  url text
);
create index comments_thread_id_created_at_idx on public.comments (thread_id, created_at);

create table public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  type text,
  repo text not null,
  started_at timestamptz not null,
  finished_at timestamptz,
  result text,
  errors jsonb,
  correlation_id text
);
create index sync_runs_repo_started_at_idx on public.sync_runs (repo, started_at);

create table public.app_config (
  id text primary key default 'singleton' check (id = 'singleton'),
  bot_pattern text,
  repos jsonb,
  history_start timestamptz,
  reconcile_hours integer,
  parser_rules jsonb,
  retention_months integer,
  demo_mode boolean not null default false
);

create table public.metrics_snapshots (
  repo text not null,
  week_key text not null,
  counts_by_type jsonb,
  counts_by_severity jsonb,
  threads_with_reply integer,
  threads_resolved integer,
  reply_durations jsonb,
  resolution_durations jsonb,
  primary key (repo, week_key)
);

alter table public.repos enable row level security;
alter table public.pull_requests enable row level security;
alter table public.threads enable row level security;
alter table public.comments enable row level security;
alter table public.sync_runs enable row level security;
alter table public.app_config enable row level security;
alter table public.metrics_snapshots enable row level security;
