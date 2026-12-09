-- Multi-tool support (FindingTrail): each thread records the scanner tool that opened it.
-- Backfill: the column default 'aikido' fills every existing row when the column is added, so production needs no
-- UPDATE. Rows written by the github-sync Lambda from now on carry their own tool (aikido, snyk, wiz, ...).
-- app_config.tools holds the tool list as jsonb; null means "use the code defaults", and the legacy
-- bot_pattern / parser_rules columns keep configuring the aikido tool.
-- No new grant: app_config already has select/update with an admin update policy, and threads is already readable.
alter table public.threads
  add column tool text not null default 'aikido';

create index threads_tool_idx on public.threads (tool);

alter table public.app_config
  add column tools jsonb;
