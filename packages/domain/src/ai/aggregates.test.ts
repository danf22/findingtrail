import { describe, expect, it } from 'vitest';
import { applyFilters } from '../query/filters';
import { buildDevTracking, buildToolAggregates, sortDevTracking } from './aggregates';
import { row } from './testRows';

const H = 3_600_000;
const withLabel = (r: ReturnType<typeof row>, label: 'false_positive' | 'fixed') => ({
  ...r,
  classification: { label, confidence: 0.9, source: 'ai' as const, modelId: 'm', classifiedAt: null, correctedBy: null, correctedAt: null },
});

describe('buildToolAggregates', () => {
  const rows = [
    withLabel(row({ tool: 'aikido', replyH: 2, resolved: true, resolvedH: 10 }), 'false_positive'),
    withLabel(row({ tool: 'aikido', replyH: 4, resolved: true, resolvedH: 20 }), 'fixed'),
    row({ tool: 'aikido', severity: 'low' }),
    row({ tool: 'snyk', replyH: 6, resolved: true, resolvedH: 8 }),
    row({ tool: 'aikido', findingType: 'zen_update' }),
  ];
  it('computes numbers per tool and skips non-findings', () => {
    const [a, s] = buildToolAggregates(rows);
    expect(a.tool).toBe('aikido');
    expect(a.threads).toBe(3);
    expect(a.bySeverity).toEqual({ high: 2, low: 1 });
    expect(a.withReplyPct).toBe(66.7);
    expect(a.medianFirstReplyMs).toBe(3 * H);
    expect(a.medianResolutionMs).toBe(15 * H);
    expect(a.resolvedByBot).toBe(2);
    expect(a.classified).toBe(2);
    expect(a.falsePositiveRate).toBe(0.5);
    expect(a.classificationMix).toEqual({ false_positive: 1, fixed: 1 });
    expect(s.tool).toBe('snyk');
    expect(s.resolvedByPerson).toBe(1);
    expect(s.falsePositiveRate).toBeNull();
  });
  it('counts pull request outcomes once per PR and tells superseded PRs apart', () => {
    const pr = (r: ReturnType<typeof row>, state: 'open' | 'merged' | 'closed', number?: number) => ({ ...r, pr: { ...r.pr!, state, number: number ?? r.pr!.number } });
    const dep = (state: 'open' | 'merged' | 'closed', scanner = 'Bumps x', number?: number) => pr(row({ tool: 'dependabot', scanner }), state, number);
    const [d] = buildToolAggregates([
      dep('merged', 'Bumps x', 900),
      dep('merged', 'Bumps x', 900),
      dep('closed', 'Superseded by #12.'),
      dep('closed', 'Looks like nanoid is up-to-date now, so this is no longer needed.'),
      dep('closed'),
      dep('open'),
    ]);
    expect(d.prOutcomes).toEqual({ prs: 5, merged: 1, closedSuperseded: 2, closedUnmerged: 1, open: 1 });
  });
  it('applies filters', () => {
    expect(buildToolAggregates(rows, { tool: 'snyk' })).toHaveLength(1);
  });
});

describe('buildDevTracking', () => {
  const rows = [
    row({ author: 'ana', severity: 'critical', replyH: 2, responders: ['bob'] }),
    row({ author: 'ana', severity: 'high' }),
    row({ author: 'ana', severity: 'high', resolved: true, resolvedH: 12, replyH: 4, responders: ['bob', 'cy'] }),
    row({ author: 'bob', severity: 'low' }),
    row({ author: 'ana', findingType: 'zen_update' }),
  ];
  const now = new Date(Date.UTC(2026, 0, 3));
  const dev = buildDevTracking(rows, {}, now);
  const ana = dev.find((d) => d.login === 'ana')!;

  it('lists authors and responders, sorted by open count', () => {
    expect(dev.map((d) => d.login)).toEqual(['ana', 'bob', 'cy']);
    expect(ana.threads).toBe(3);
    expect(ana.openTotal).toBe(2);
    expect(ana.openBySeverity).toEqual({ critical: 1, high: 1 });
    expect(ana.oldestOpenAgeMs).toBe(48 * H);
    expect(ana.medianFirstReplyMs).toBe(3 * H);
    expect(ana.medianResolutionMs).toBe(12 * H);
    expect(ana.handledPct).toBe(66.7);
    expect(ana.repliedThreads).toBe(0);
    expect(dev.find((d) => d.login === 'bob')!.repliedThreads).toBe(2);
  });
  it('each drill-down returns exactly the counted threads', () => {
    const n = (f: Parameters<typeof applyFilters>[1]) => applyFilters(rows, f).length;
    expect(n(ana.drillDown.all)).toBe(ana.threads);
    expect(n(ana.drillDown.open)).toBe(ana.openTotal);
    for (const [sev, count] of Object.entries(ana.openBySeverity)) expect(n(ana.drillDown.openBySeverity[sev])).toBe(count);
    expect(n(ana.drillDown.handled)).toBe(ana.handledCount);
    expect(n(ana.drillDown.firstReply)).toBe(2);
    expect(n(ana.drillDown.resolution)).toBe(1);
    const bob = dev.find((d) => d.login === 'bob')!;
    expect(n(bob.drillDown.replied)).toBe(bob.repliedThreads);
  });
  it('sorts with nulls last', () => {
    const asc = sortDevTracking(dev, 'medianFirstReplyMs', 'asc').map((d) => d.login);
    expect(asc[0]).toBe('ana');
    expect(sortDevTracking(dev, 'medianFirstReplyMs', 'desc').map((d) => d.login)[0]).toBe('ana');
    expect(sortDevTracking(dev, 'login', 'desc').map((d) => d.login)).toEqual(['cy', 'bob', 'ana']);
  });
});

describe('AWS Continuum pull_request threads', () => {
  const cont = (o: Parameters<typeof row>[0] = {}) => row({ tool: 'continuum', author: 'aws-continuum[bot]', kind: 'pull_request', findingType: 'sast', ...o });
  it('counts merged, open and closed unmerged PRs', () => {
    const rows = [cont({ prState: 'merged', resolved: true }), cont({ prState: 'open' }), cont({ prState: 'closed' })];
    const [a] = buildToolAggregates(rows);
    expect(a!.tool).toBe('continuum');
    expect(a!.prOutcomes).toEqual({ prs: 3, merged: 1, closedSuperseded: 0, closedUnmerged: 1, open: 1 });
    expect(a!.mergedWithOpenFinding).toBe(0);
  });
  it('the PR description cannot make a closed PR superseded, a later bot comment can', () => {
    const description = cont({ prState: 'closed', scanner: 'This is no longer needed', rootId: -1.5e13 });
    expect(buildToolAggregates([description])[0]!.prOutcomes.closedSuperseded).toBe(0);
    expect(buildToolAggregates([description])[0]!.prOutcomes.closedUnmerged).toBe(1);
    const later = cont({ prState: 'closed' });
    later.comments.push({ githubId: 7, author: 'aws-continuum[bot]', role: 'aikido', body: 'This is no longer needed', createdAt: '', deleted: false, url: '' });
    expect(buildToolAggregates([later])[0]!.prOutcomes.closedSuperseded).toBe(1);
  });
  it('does not list the bot as an engineer', () => {
    const dev = buildDevTracking([cont({ replyH: 2, responders: ['bob'] }), cont()], {}, new Date(Date.UTC(2026, 0, 3)));
    expect(dev.map((d) => d.login)).toEqual(['bob']);
  });
});
