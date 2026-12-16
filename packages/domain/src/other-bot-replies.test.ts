import { describe, expect, it } from 'vitest';
import { buildDevTracking, buildToolAggregates } from './ai/aggregates';
import { buildClassifyPrompt, devReplyText } from './ai/prompt';
import { row } from './ai/testRows';
import { buildSnapshots } from './metrics/snapshots';
import { aggregateSnapshots } from './metrics/aggregate';
import { topDevs } from './metrics/lists';
import { applyFilters } from './query/filters';
// A thread whose only comments besides the scanner's are other_bot (a machine user) has no developer reply.
const onlyBots = () => row({ otherBots: ['ci-helper', 'project_42_bot_a1b2c3'], author: 'ana' });
const withDev = () => row({ replyH: 5, responders: ['bob'], otherBots: ['ci-helper'], author: 'ana' });
describe('other_bot authors are not developer replies', () => {
  it('reply rate and first reply time ignore them', () => {
    const rows = [onlyBots(), withDev()];
    const agg = aggregateSnapshots(buildSnapshots(rows.map((r) => r.thread)));
    expect(agg.total.count).toBe(2);
    expect(agg.withReply).toMatchObject({ count: 1, total: 2 });
    expect(agg.medianReply.medianMs).toBe(5 * 3_600_000);
    const lone = aggregateSnapshots(buildSnapshots([onlyBots().thread]));
    expect(lone.withReply.count).toBe(0);
    expect(lone.medianReply.medianMs).toBeNull();
  });
  it('filters: no dev reply, no developer responder, not classifiable', () => {
    const rows = [onlyBots(), withDev()];
    expect(applyFilters(rows, { hasDevReply: true })).toHaveLength(1);
    expect(applyFilters(rows, { hasDevReply: false })).toHaveLength(1);
    expect(applyFilters(rows, { devResponder: 'ci-helper' })).toHaveLength(0);
    expect(applyFilters(rows, { devResponder: 'bob' })).toHaveLength(1);
  });
  it('the developers list and the Insights aggregates do not list them', () => {
    const rows = [onlyBots(), withDev()];
    expect(topDevs(rows).map((b) => b.key)).toEqual(['bob']);
    expect(buildDevTracking(rows).map((d) => d.login).sort()).toEqual(['ana', 'bob']);
    const [tool] = buildToolAggregates(rows);
    expect(tool).toMatchObject({ threads: 2, withReplyPct: 50, medianFirstReplyMs: 5 * 3_600_000 });
  });
  it('a bot that opened the pull request is not an engineer', () => {
    const rows = [row({ author: 'ci-helper', otherBots: ['ci-helper'] }), row({ author: 'dependabot[bot]' }), row({ author: 'project_7_bot_zz9' }), row({ author: 'ana' })];
    expect(buildDevTracking(rows).map((d) => d.login)).toEqual(['ana']);
  });
  it('the classify candidate text is empty', () => {
    const r = onlyBots();
    expect(devReplyText(r)).toBe('');
    expect(buildClassifyPrompt([r]).user).not.toContain('automated reply');
  });
});
