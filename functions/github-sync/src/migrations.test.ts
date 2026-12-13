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
