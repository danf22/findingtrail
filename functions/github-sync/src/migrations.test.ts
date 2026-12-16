import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_TOOLS } from '@findingtrail/domain';
import { describe, expect, it } from 'vitest';
const dir = join(__dirname, '..', '..', '..', 'migrations');
const sql = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
describe('app_config update grant', () => {
  const grant = /grant update \(([^)]*)\) on public\.app_config to authenticated/i.exec(sql);
  it('is a column list that leaves the GitLab connection to the service role', () => {
    expect(grant).not.toBeNull();
    const cols = grant![1]!.split(',').map((c) => c.trim());
    for (const c of ['gitlab_host', 'gitlab_account', 'gitlab_connected_at', 'id']) expect(cols).not.toContain(c);
    for (const c of ['tools', 'demo_mode', 'cost_minutes_per_fp', 'cost_hourly_rate', 'cost_currency', 'chat_daily_limit', 'ai_model_id', 'ai_max_tokens', 'ai_schedule_enabled']) expect(cols).toContain(c);
  });
  it('revokes the table-wide update before the column grant', () => {
    expect(sql.indexOf('revoke update on public.app_config from authenticated')).toBeGreaterThan(sql.indexOf('grant select, update on public.app_config'));
    expect(sql.indexOf('revoke update on public.app_config from authenticated')).toBeLessThan(grant!.index);
  });
});
describe('chat global daily cap', () => {
  const cap = readFileSync(join(dir, '20260121000000_chat_global_cap.sql'), 'utf8');
  it('bounds the setting, grants only that column to admins and keeps the counter table closed', () => {
    expect(cap).toMatch(/chat_global_daily_limit integer not null default 1000 check \(chat_global_daily_limit between 1 and 10000\)/);
    expect(cap).toMatch(/grant update \(chat_global_daily_limit\) on public\.app_config to authenticated/);
    expect(cap).toMatch(/alter table public\.chat_global_quota enable row level security/);
    expect(cap).not.toMatch(/grant [^;]* on public\.chat_global_quota/);
  });
  it('takes the global unit atomically inside the reservation, before any write', () => {
    const reserve = cap.slice(cap.indexOf('function public.chat_reserve_message'), cap.indexOf('function public.chat_release_message'));
    expect(reserve).toMatch(/on conflict \(day\) do update set used = g\.used \+ 1 where g\.used < v_global_limit/);
    expect(reserve.indexOf('chat_global_quota')).toBeLessThan(reserve.indexOf('insert into public.chat_conversations'));
    expect(reserve).toContain("'capacity_exceeded'");
  });
  it('gives the global unit back with the user unit', () => {
    expect(cap.slice(cap.indexOf('function public.chat_release_message'))).toContain('update public.chat_global_quota set used = greatest(used - 1, 0)');
  });
});
describe('slack notifications', () => {
  const slack = readFileSync(join(dir, '20260122000000_slack_notifications.sql'), 'utf8');
  it('adds the settings with safe defaults and bounds', () => {
    expect(slack).toMatch(/add column slack_enabled boolean not null default false/);
    expect(slack).toMatch(/add column slack_enabled_at timestamptz,/);
    expect(slack).toMatch(/add column slack_connected_at timestamptz,/);
    expect(slack).toMatch(/slack_min_severity text not null default 'high' check \(slack_min_severity in \('critical', 'high'\)\)/);
    expect(slack).toMatch(/slack_no_reply_hours integer not null default 48 check \(slack_no_reply_hours between 1 and 720\)/);
    for (const c of ['slack_rule_new_finding', 'slack_rule_merged_open', 'slack_rule_no_reply']) expect(slack).toMatch(new RegExp(`add column ${c} boolean not null default true`));
  });
  it('cannot be switched on without a stored webhook', () => {
    expect(slack).toMatch(/check \(slack_enabled = false or slack_connected_at is not null\)/);
  });
  it('grants admins exactly the six settings and never the Lambda-owned columns', () => {
    const grants = [...slack.matchAll(/grant update \(([^)]*)\)\s+on public\.app_config to authenticated/g)];
    expect(grants).toHaveLength(1);
    expect(grants[0]![1]!.split(',').map((c) => c.trim()).sort()).toEqual(
      ['slack_enabled', 'slack_min_severity', 'slack_no_reply_hours', 'slack_rule_merged_open', 'slack_rule_new_finding', 'slack_rule_no_reply'],
    );
    expect(slack).not.toMatch(/grant [^;]*slack_enabled_at/);
    expect(slack).not.toMatch(/grant [^;]*slack_connected_at/);
    expect(slack).not.toMatch(/grant (all|update|select|insert|delete)\s+on (table )?public\.app_config/i);
  });
  it('stamps enabled_at only when the switch goes from false to true', () => {
    expect(slack).toMatch(/function public\.slack_set_enabled_at\(\) returns trigger\s+language plpgsql set search_path = ''/);
    expect(slack).toMatch(/if new\.slack_enabled and not old\.slack_enabled then\s+new\.slack_enabled_at := now\(\);/);
    expect(slack).toMatch(/create trigger app_config_slack_enabled_at before update on public\.app_config\s+for each row execute function public\.slack_set_enabled_at\(\)/);
  });
  it('keeps the dedupe table closed to browser roles', () => {
    expect(slack).toMatch(/primary key \(thread_id, rule\)/);
    expect(slack).toMatch(/rule text not null check \(rule in \('new_finding', 'merged_open', 'no_reply'\)\)/);
    expect(slack).toMatch(/outcome text not null default 'sent' check \(outcome in \('sent', 'summarized'\)\)/);
    expect(slack).toMatch(/alter table public\.slack_notifications_sent enable row level security/);
    expect(slack).not.toMatch(/grant [^;]* on public\.slack_notifications_sent/);
    expect(slack).not.toMatch(/create policy [^;]* on public\.slack_notifications_sent/);
  });
});
describe('gitlab scanner accounts', () => {
  const m = readFileSync(join(dir, '20260123000000_gitlab_scanner_accounts.sql'), 'utf8');
  it('adds a jsonb column that defaults to an empty list and is checked by the shape function', () => {
    expect(m).toMatch(/add column gitlab_scanner_accounts jsonb not null default '\[\]'::jsonb\s+constraint app_config_gitlab_scanner_accounts_valid check \(public\.is_gitlab_scanner_accounts\(gitlab_scanner_accounts\)\)/);
  });
  it('limits the size, the username alphabet and the tool ids', () => {
    expect(m).toMatch(/jsonb_array_length\(v\) > 50 then false/);
    expect(m).toContain("'^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$'");
    expect(m).toMatch(/not in \('aikido', 'snyk', 'wiz', 'sonarqube', 'dependabot', 'continuum'\)/);
  });
  it('allows exactly the keys username and tool, and no duplicate usernames', () => {
    expect(m).toMatch(/jsonb_object_keys\(e\)\) else 0 end\) <> 2/);
    expect(m).toMatch(/count\(distinct lower\(e ->> 'username'\)\) from jsonb_array_elements\(v\) e\) = jsonb_array_length\(v\)/);
  });
  it('lists the same tool ids as the domain', () => {
    const ids = [...(/not in \(([^)]*)\)/.exec(m)![1]!.matchAll(/'(\w+)'/g))].map((x) => x[1]);
    expect(ids).toEqual(DEFAULT_TOOLS.map((t) => t.id));
  });
  it('grants admins only this column and keeps the function pinned to an empty search path', () => {
    const grants = [...m.matchAll(/grant update \(([^)]*)\)\s+on public\.app_config to authenticated/g)];
    expect(grants.map((g) => g[1])).toEqual(['gitlab_scanner_accounts']);
    expect(m).not.toMatch(/grant (all|update|select|insert|delete)\s+on (table )?public\.app_config/i);
    expect(m).toMatch(/function public\.is_gitlab_scanner_accounts\(v jsonb\) returns boolean\s+language sql immutable set search_path = ''/);
  });
  it('sends only GitLab projects back to the start of their history, only when the list changes', () => {
    expect(m).toMatch(/security definer set search_path = ''/);
    expect(m).toMatch(/if new\.gitlab_scanner_accounts is distinct from old\.gitlab_scanner_accounts then\s+update public\.repos set cursor = null, sync_state = 'pending' where source = 'gitlab';/);
    expect(m).toMatch(/revoke all on function public\.gitlab_accounts_reset_cursors\(\) from public/);
    expect(m).toMatch(/create trigger app_config_gitlab_accounts_reset after update on public\.app_config\s+for each row/);
  });
});
describe('non developer accounts', () => {
  const m = readFileSync(join(dir, '20260124000000_non_developer_accounts.sql'), 'utf8');
  it('adds a jsonb column that defaults to an empty list and is checked by the shape function', () => {
    expect(m).toMatch(/add column non_developer_accounts jsonb not null default '\[\]'::jsonb\s+constraint app_config_non_developer_accounts_valid check \(public\.is_non_developer_accounts\(non_developer_accounts\)\)/);
  });
  it('limits the size and the username alphabet, and refuses duplicates and non-strings', () => {
    expect(m).toMatch(/jsonb_array_length\(v\) > 50 then false/);
    expect(m).toContain("'^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$'");
    expect(m).toMatch(/jsonb_typeof\(e\) is distinct from 'string'/);
    expect(m).toMatch(/count\(distinct lower\(e #>> '\{\}'\)\) from jsonb_array_elements\(v\) e\) = jsonb_array_length\(v\)/);
  });
  it('grants admins only this column and keeps the function pinned to an empty search path', () => {
    const grants = [...m.matchAll(/grant update \(([^)]*)\)\s+on public\.app_config to authenticated/g)];
    expect(grants.map((g) => g[1])).toEqual(['non_developer_accounts']);
    expect(m).not.toMatch(/grant (all|update|select|insert|delete)\s+on (table )?public\.app_config/i);
    expect(m).toMatch(/function public\.is_non_developer_accounts\(v jsonb\) returns boolean\s+language sql immutable set search_path = ''/);
  });
  it('resets GitLab cursors when either list changes, and keeps the function private', () => {
    expect(m).toMatch(/security definer set search_path = ''/);
    expect(m).toMatch(/new\.gitlab_scanner_accounts is distinct from old\.gitlab_scanner_accounts\s+or new\.non_developer_accounts is distinct from old\.non_developer_accounts then\s+update public\.repos set cursor = null, sync_state = 'pending' where source = 'gitlab';/);
    expect(m).toMatch(/revoke all on function public\.gitlab_accounts_reset_cursors\(\) from public/);
    expect(m).not.toMatch(/create trigger/);
  });
});
describe('gitlab cursor reset only for scanner accounts', () => {
  const file = '20260126000000_gitlab_reset_only_scanner_accounts.sql';
  const m = readFileSync(join(dir, file), 'utf8');
  const body = m.replace(/--[^\n]*/g, '');
  it('resets cursors only when the scanner accounts list changes', () => {
    expect(body).toMatch(/security definer set search_path = ''/);
    expect(body).toMatch(/if new\.gitlab_scanner_accounts is distinct from old\.gitlab_scanner_accounts then\s+update public\.repos set cursor = null, sync_state = 'pending' where source = 'gitlab';/);
    expect(body).not.toContain('non_developer_accounts');
  });
  it('keeps the function private and reuses the existing trigger', () => {
    expect(body).toMatch(/revoke all on function public\.gitlab_accounts_reset_cursors\(\) from public/);
    expect(body).not.toMatch(/create trigger/i);
    expect(body).not.toMatch(/\bgrant\b/i);
  });
  it('sorts after the migration it replaces, so its definition is the last one applied', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    expect(files.indexOf(file)).toBeGreaterThan(files.indexOf('20260125000000_grant_list_validators.sql'));
    expect(files.indexOf(file)).toBeGreaterThan(files.indexOf('20260124000000_non_developer_accounts.sql'));
    const defs = [...sql.matchAll(/create or replace function public\.gitlab_accounts_reset_cursors\(\)[\s\S]*?\$\$;/g)];
    expect(defs.at(-1)![0]).not.toContain('non_developer_accounts');
  });
});
describe('functions used by CHECK constraints', () => {
  // A CHECK runs with the privileges of the writing role. New functions are executable by service_role only, so a
  // function called from a CHECK on a table that `authenticated` writes needs an explicit grant to authenticated.
  const stripped = sql.replace(/--[^\n]*/g, '');
  const used = new Set<string>();
  for (const m of stripped.matchAll(/(?<!with\s+)\bcheck\s*\(([^;]*)/gi)) {
    for (const f of m[1].matchAll(/\b((?:public|private)\.[a-z_][a-z0-9_]*)\s*\(/gi)) used.add(f[1].toLowerCase());
  }
  it('finds the known validators', () => {
    expect([...used].sort()).toEqual(['private.dashboard_spec_ok', 'public.is_gitlab_scanner_accounts', 'public.is_non_developer_accounts']);
  });
  for (const fn of used) {
    it(`grants execute on ${fn} to authenticated`, () => {
      const re = new RegExp(`grant execute on function ${fn.replace('.', '\\.')}\\([^)]*\\)\\s+to\\s+[^;]*\\bauthenticated\\b`, 'i');
      expect(stripped).toMatch(re);
    });
  }
});
