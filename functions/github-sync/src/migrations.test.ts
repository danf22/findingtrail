import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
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
