import { describe, expect, it } from 'vitest';
import { evaluateRules, loadSlackConfig } from './evaluate';
import { AFTER, BEFORE, NOW, setup, thread } from '../testing/slackFixtures';
const run = async (s: ReturnType<typeof setup>) => {
  const cfg = await loadSlackConfig(s.ctx);
  return (await evaluateRules(s.ctx, cfg!)).candidates.map((c) => ({ id: c.item.threadId, rules: c.item.rules }));
};
describe('evaluateRules', () => {
  it('returns nothing when the master switch is off or enabled_at is missing', async () => {
    const seed = { threads: [thread('t1')] };
    expect(await run(setup({ seed, config: { slack_enabled: false } }))).toEqual([]);
    expect(await run(setup({ seed, config: { slack_enabled_at: null } }))).toEqual([]);
  });
  it('rule A: only threads created after enabling, by severity threshold, not resolved', async () => {
    const seed = {
      threads: [thread('new-crit'), thread('new-high', { severity: 'high' }), thread('old', { created_at: BEFORE }), thread('done', { resolved: true }), thread('med', { severity: 'medium' })],
    };
    const high = await run(setup({ seed, config: { slack_rule_no_reply: false, slack_rule_merged_open: false } }));
    expect(high.map((c) => c.id).sort()).toEqual(['new-crit', 'new-high']);
    const crit = await run(setup({ seed, config: { slack_min_severity: 'critical', slack_rule_no_reply: false, slack_rule_merged_open: false } }));
    expect(crit.map((c) => c.id)).toEqual(['new-crit']);
  });
  it('never notifies non-finding types or a null type, and treats pull_request threads like others', async () => {
    const seed = {
      threads: [thread('z', { finding_type: 'zen_update' }), thread('s', { finding_type: 'scan_passed' }), thread('n', { finding_type: null }), thread('c', { kind: 'pull_request', tool: 'continuum' })],
    };
    expect((await run(setup({ seed }))).map((c) => c.id)).toEqual(['c']);
  });
  it('rule B: an old open thread fires when its PR merged after enabling, not before', async () => {
    const seed = {
      threads: [thread('o1', { created_at: BEFORE, pr_number: 1 }), thread('o2', { created_at: BEFORE, pr_number: 2 }), thread('o3', { created_at: BEFORE, pr_number: 3, severity: 'medium' })],
      pull_requests: [
        { repo: 'acme/a', number: 1, merged_at: AFTER },
        { repo: 'acme/a', number: 2, merged_at: BEFORE },
        { repo: 'acme/a', number: 3, merged_at: AFTER },
      ],
    };
    expect(await run(setup({ seed }))).toEqual([{ id: 'o1', rules: ['merged_open'] }]);
  });
  it('rule C: critical, no reply, after N hours, until replied', async () => {
    const created = new Date(NOW - 50 * 3_600_000).toISOString();
    const base = { slack_rule_new_finding: false, slack_rule_merged_open: false };
    const seed = (o: object) => ({ threads: [thread('t', { created_at: created, ...o })] });
    expect(await run(setup({ seed: seed({}), config: base }))).toEqual([{ id: 't', rules: ['no_reply'] }]);
    expect(await run(setup({ seed: seed({}), config: { ...base, slack_no_reply_hours: 60 } }))).toEqual([]);
    expect(await run(setup({ seed: seed({ first_dev_reply_at: AFTER }), config: base }))).toEqual([]);
    expect(await run(setup({ seed: seed({ resolved: true }), config: base }))).toEqual([]);
    expect(await run(setup({ seed: seed({ severity: 'high' }), config: base }))).toEqual([]);
  });
  it('skips rules already recorded and merges several rules into one candidate, critical first then oldest', async () => {
    const seed = {
      threads: [thread('a', { created_at: '2026-02-06T00:00:00Z', severity: 'high' }), thread('b', { created_at: '2026-02-07T00:00:00Z' }), thread('c', { created_at: '2026-02-03T00:00:00Z' })],
      slack_notifications_sent: [{ thread_id: 'c', rule: 'new_finding', outcome: 'sent' }],
    };
    expect((await run(setup({ seed }))).map((c) => c.id)).toEqual(['c', 'b', 'a']);
    const s = setup({ seed });
    const cand = await run(s);
    expect(cand[0]).toEqual({ id: 'c', rules: ['no_reply'] });
  });
});
describe('evaluateRules time budget', () => {
  it('stops with the candidates found so far when the deadline is crossed during evaluation', async () => {
    const s = setup({ seed: { threads: [thread('a'), thread('b'), thread('c')] } });
    const cfg = (await loadSlackConfig(s.ctx))!;
    let calls = 0;
    s.ctx.now = () => NOW + (calls++ >= 3 ? 10_000 : 0);
    const res = await evaluateRules(s.ctx, cfg, NOW + 8000);
    expect(res.timedOut).toBe(true);
    expect(res.candidates.length).toBeLessThan(3);
  });
  it('reads merged pull requests in bulk, not one query per pull request', async () => {
    const s = setup({ seed: { threads: [thread('a', { pr_number: 1 }), thread('b', { pr_number: 2 })], pull_requests: [{ repo: 'acme/a', number: 1, merged_at: AFTER }] } });
    const cfg = (await loadSlackConfig(s.ctx))!;
    const from = s.ctx.service.from.bind(s.ctx.service);
    const tables: string[] = [];
    s.ctx.service.from = ((t: string) => (tables.push(t), from(t))) as typeof s.ctx.service.from;
    await evaluateRules(s.ctx, cfg);
    expect(tables.filter((t) => t === 'pull_requests')).toHaveLength(1);
  });
});
