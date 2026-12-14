import { describe, expect, it } from 'vitest';
import { syncReconcile } from '../routes/sync';
import { AFTER, BEFORE, HOOK, NOW, setup, thread } from '../testing/slackFixtures';
import { MAX_MESSAGES_PER_RUN, notifyAfterSync } from './run';
const DEADLINE = NOW + 300_000;
const many = (n: number) => Array.from({ length: n }, (_, i) => thread(`t${String(i).padStart(2, '0')}`, { created_at: new Date(Date.parse(AFTER) + i * 1000).toISOString() }));
const sentRows = (s: ReturnType<typeof setup>) => s.db.rows('slack_notifications_sent');
const NO_C = { slack_rule_no_reply: false, slack_rule_merged_open: false };
describe('notifyAfterSync', () => {
  it('sends nothing when the switch is off, no store, no webhook, or little time is left', async () => {
    const seed = { threads: [thread('t1')] };
    const off = setup({ seed, config: { slack_enabled: false } });
    await notifyAfterSync(off.ctx, DEADLINE);
    const noStore = setup({ seed });
    delete (noStore.ctx as { slackWebhook?: unknown }).slackWebhook;
    await notifyAfterSync(noStore.ctx, DEADLINE);
    const noHook = setup({ seed, store: null });
    await notifyAfterSync(noHook.ctx, DEADLINE);
    const late = setup({ seed });
    await notifyAfterSync(late.ctx, NOW + 19_000);
    for (const s of [off, noStore, noHook, late]) expect(s.slack.calls).toHaveLength(0);
    expect(late.logs).toContainEqual({ event: 'slack_notify_skipped', reason: 'time_budget' });
  });
  it('sends one message to the stored URL and never repeats it', async () => {
    const s = setup({ seed: { threads: [thread('t1')] }, config: NO_C });
    await notifyAfterSync(s.ctx, DEADLINE);
    expect(s.slack.calls).toHaveLength(1);
    expect(s.slack.calls[0].url).toBe(HOOK);
    expect(s.slack.calls[0].body.text).toContain('CRITICAL finding in acme/a #1');
    expect(sentRows(s).map((r) => `${r.rule}:${r.outcome}`).sort()).toEqual(['new_finding:sent']);
    await notifyAfterSync(s.ctx, DEADLINE);
    expect(s.slack.calls).toHaveLength(1);
  });
  it('does not notify backlog created before enabling', async () => {
    const s = setup({ seed: { threads: [thread('old', { created_at: BEFORE })] } });
    await notifyAfterSync(s.ctx, DEADLINE);
    expect(s.slack.calls).toHaveLength(0);
  });
  it('rule C sends once after the wait and one message lists several rules', async () => {
    const created = new Date(NOW - 50 * 3_600_000).toISOString();
    const s = setup({ seed: { threads: [thread('t1', { created_at: created })] } });
    await notifyAfterSync(s.ctx, DEADLINE);
    expect(s.slack.calls).toHaveLength(1);
    expect(s.slack.calls[0].body.text).toContain('New finding, No developer reply yet');
    expect(sentRows(s)).toHaveLength(2);
    await notifyAfterSync(s.ctx, DEADLINE);
    expect(s.slack.calls).toHaveLength(1);
  });
  it('caps at 10 messages plus one summary and records the overflow as summarized', async () => {
    const s = setup({ seed: { threads: many(13) }, config: NO_C });
    await notifyAfterSync(s.ctx, DEADLINE);
    expect(s.slack.calls).toHaveLength(MAX_MESSAGES_PER_RUN + 1);
    expect(s.slack.calls[10].body.text).toContain('3 more findings');
    expect(sentRows(s).filter((r) => r.outcome === 'summarized')).toHaveLength(3);
    expect(sentRows(s).filter((r) => r.outcome === 'sent')).toHaveLength(10);
    expect(s.sleeps.filter((ms) => ms === 1100)).toHaveLength(10);
    await notifyAfterSync(s.ctx, DEADLINE);
    expect(s.slack.calls).toHaveLength(11);
  });
  it('leaves the overflow unrecorded when the summary fails, and retries it next run', async () => {
    const s = setup({ seed: { threads: many(12) }, config: NO_C });
    for (let i = 0; i < 10; i++) s.slack.responses.push(() => new Response('ok'));
    s.slack.responses.push(() => new Response('no', { status: 500 }));
    await notifyAfterSync(s.ctx, DEADLINE);
    expect(sentRows(s)).toHaveLength(10);
    await notifyAfterSync(s.ctx, DEADLINE);
    expect(s.slack.calls).toHaveLength(13);
  });
  it('waits once on 429 with a short Retry-After and continues', async () => {
    const s = setup({ seed: { threads: many(2) }, config: NO_C });
    s.slack.responses.push(() => new Response('', { status: 429, headers: { 'retry-after': '4' } }));
    await notifyAfterSync(s.ctx, DEADLINE);
    expect(s.sleeps).toContain(4000);
    expect(s.slack.calls).toHaveLength(3);
    expect(sentRows(s)).toHaveLength(2);
  });
  it('stops the run on a long Retry-After, on 500 and on a thrown fetch, recording nothing', async () => {
    const cases: (() => Response | Promise<Response>)[] = [
      () => new Response('', { status: 429, headers: { 'retry-after': '60' } }),
      () => new Response('', { status: 500 }),
      () => Promise.reject(new Error(`boom ${HOOK}`)),
    ];
    for (const r of cases) {
      const s = setup({ seed: { threads: many(3) }, config: NO_C });
      s.slack.responses.push(r);
      await notifyAfterSync(s.ctx, DEADLINE);
      expect(sentRows(s)).toHaveLength(0);
      expect(s.slack.calls).toHaveLength(1);
      expect(s.logs.some((l) => l.event === 'slack_failed')).toBe(true);
      expect(JSON.stringify(s.logs)).not.toContain('hooks.slack.com');
    }
  });
  it('a stored URL that fails validation is never called', async () => {
    const s = setup({ seed: { threads: [thread('t1')] }, store: 'https://evil.io/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX' });
    await notifyAfterSync(s.ctx, DEADLINE);
    expect(s.slack.calls).toHaveLength(0);
  });
  it('a database error is swallowed and logged by code only', async () => {
    const s = setup({ seed: { threads: [thread('t1')] } });
    (s.ctx.service as { from: unknown }).from = () => {
      throw new Error('db_error secret-detail');
    };
    await expect(notifyAfterSync(s.ctx, DEADLINE)).resolves.toBeUndefined();
    expect(s.logs).toContainEqual({ event: 'slack_notify_failed', code: 'db_error' });
  });
  it('messages and logs never contain comment text or the webhook URL', async () => {
    const s = setup({ seed: { threads: [{ ...thread('t1'), body: 'SECRET COMMENT BODY', pr_title: 'SECRET TITLE' }] } });
    await notifyAfterSync(s.ctx, DEADLINE);
    const all = JSON.stringify([s.slack.calls.map((c) => c.body), s.logs]);
    expect(all).not.toContain('SECRET');
    expect(all).not.toContain('hooks.slack.com');
  });
  it('syncReconcile still returns its normal reply when Slack fails', async () => {
    const s = setup({ seed: { threads: [thread('t1')], repos: [], github_installations: [] } });
    s.slack.responses.push(() => Promise.reject(new Error('down')));
    const res = await syncReconcile(s.ctx, DEADLINE);
    expect(res.statusCode).toBe(200);
    expect(s.logs.some((l) => l.event === 'slack_failed')).toBe(true);
  });
});
