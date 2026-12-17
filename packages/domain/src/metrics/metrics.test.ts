import { describe, expect, it } from 'vitest';
import { datasetToRows } from '../demo/rows';
import { generateDemoDataset } from '../demo/generate';
import { applyFilters } from '../query/filters';
import type { RowThread, ThreadFilters, ThreadRow } from '../query/types';
import { aggregateSnapshots, effectiveFilters, median } from './aggregate';
import { buildBacklog, buildMergedWithOpenFinding, dailyTrend, replyOutcomes, topDevs, topRepos } from './lists';
import { buildSnapshots } from './snapshots';
import { isoWeekKey, weekRange } from './weeks';
const HOUR = 3_600_000;
const ds = generateDemoDataset();
const rows = datasetToRows(ds);
const snapshots = buildSnapshots(rows.map((r) => r.thread));
const count = (f: ThreadFilters) => applyFilters(rows, f).length;
describe('ISO weeks', () => {
  it('computes key and range', () => {
    expect(isoWeekKey('2025-01-06T12:00:00Z')).toBe('2025-W02');
    expect(isoWeekKey('2024-12-30T00:00:00Z')).toBe('2025-W01');
    expect(isoWeekKey('2021-01-03T00:00:00Z')).toBe('2020-W53');
    expect(weekRange('2025-W02')).toEqual({ from: '2025-01-06', to: '2025-01-12' });
    expect(weekRange('2025-W01')).toEqual({ from: '2024-12-30', to: '2025-01-05' });
  });
});
describe('median', () => {
  it('known cases', () => {
    expect(median([])).toBeNull();
    expect(median([5])).toBe(5);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
});
describe('buildSnapshots', () => {
  const mk = (id: string, createdAt: string, extra: Partial<RowThread>): RowThread => ({
    id,
    repo: 'o/r',
    prNumber: 1,
    kind: 'inline',
    tool: 'aikido',
    path: null,
    line: null,
    findingType: 'sast',
    severity: 'high',
    resolved: false,
    resolvedBy: null,
    resolvedByKind: null,
    outdated: false,
    firstDevReplyAt: null,
    resolvedAt: null,
    createdAt,
    ...extra,
  });
  it('groups by repo and week with known durations', () => {
    const t0 = '2025-01-06T10:00:00.000Z';
    const s = buildSnapshots([
      mk('a', t0, { firstDevReplyAt: new Date(Date.parse(t0) + 2 * HOUR).toISOString() }),
      mk('b', t0, {
        firstDevReplyAt: new Date(Date.parse(t0) + 4 * HOUR).toISOString(),
        resolved: true,
        resolvedAt: new Date(Date.parse(t0) + 10 * HOUR).toISOString(),
        findingType: 'iac',
      }),
      mk('c', '2025-01-14T10:00:00.000Z', {}),
    ]);
    expect(s).toHaveLength(2);
    expect(s[0]).toMatchObject({
      weekKey: '2025-W02',
      threadsTotal: 2,
      threadsWithReply: 2,
      threadsResolved: 1,
      replyDurations: [2 * HOUR, 4 * HOUR],
      resolutionDurations: [10 * HOUR],
      countsByType: { sast: 1, iac: 1 },
    });
    const agg = aggregateSnapshots(s, {});
    expect(agg.medianReply.medianMs).toBe(3 * HOUR);
    expect(agg.medianResolution.medianMs).toBe(10 * HOUR);
    expect(agg.withReply.pct).toBe(66.7);
    expect(agg.resolved.pct).toBe(33.3);
  });
  it('conversation threads are excluded from the resolution metrics but counted in totals', () => {
    const t0 = '2025-01-06T10:00:00.000Z';
    const s = buildSnapshots([
      mk('a', t0, { resolved: true, resolvedAt: new Date(Date.parse(t0) + HOUR).toISOString() }),
      mk('b', t0, {}),
      mk('c', t0, { kind: 'conversation' }),
    ]);
    expect(s[0]).toMatchObject({ threadsTotal: 3, threadsResolvable: 2, threadsResolved: 1 });
    const agg = aggregateSnapshots(s, {});
    expect(agg.total.count).toBe(3);
    expect(agg.resolved).toMatchObject({ pct: 50, count: 1, total: 2 });
  });
  it('an empty total gives 0% and a null median', () => {
    const agg = aggregateSnapshots([], {});
    expect(agg.total.count).toBe(0);
    expect(agg.withReply.pct).toBe(0);
    expect(agg.medianReply.medianMs).toBeNull();
  });
});
describe('the drill-down matches the displayed number', () => {
  for (const range of [{}, { repo: ds.repos[0].fullName }, { from: '2024-12-02', to: '2025-01-05' }, { repo: ds.repos[1].fullName, from: '2024-12-10', to: '2025-01-02' }]) {
    it(`aggregates ${JSON.stringify(range)}`, () => {
      const agg = aggregateSnapshots(snapshots, range);
      expect(agg.filters).toEqual(effectiveFilters(range));
      expect(count(agg.total.drillDown)).toBe(agg.total.count);
      for (const m of [agg.withReply, agg.resolved, agg.medianReply, agg.medianResolution]) {
        expect(count(m.drillDown)).toBe(m.count);
      }
      for (const list of [agg.byType, agg.bySeverity, agg.byTool, agg.byRepo, agg.trend]) {
        expect(list.reduce((n, b) => n + b.count, 0)).toBe(agg.total.count);
        for (const b of list) expect(count(b.drillDown)).toBe(b.count);
      }
    });
  }
  it('backlog, merged with open finding, top devs and top repos', () => {
    const base = { repo: ds.repos[0].fullName };
    const backlog = buildBacklog(rows, base, 1000);
    expect(count(backlog.drillDown)).toBe(backlog.count);
    expect(backlog.items).toHaveLength(backlog.count);
    const merged = buildMergedWithOpenFinding(rows, base);
    expect(count(merged.drillDown)).toBe(merged.count);
    expect(merged.prs.reduce((n, p) => n + p.openThreads, 0)).toBe(merged.count);
    for (const p of merged.prs) expect(count(p.drillDown)).toBe(p.openThreads);
    for (const b of [...topDevs(rows, base), ...topRepos(rows, {})]) expect(count(b.drillDown)).toBe(b.count);
  });
});
describe('by tool', () => {
  it('counts threads per tool, never counts scan_passed, and drills down by tool', () => {
    const agg = aggregateSnapshots(snapshots);
    const keys = agg.byTool.map((b) => b.key).sort();
    expect(keys).toEqual(['aikido', 'continuum', 'dependabot', 'snyk', 'sonarqube', 'wiz']);
    for (const b of agg.byTool) expect(b.drillDown.tool).toBe(b.key);
    expect(agg.byTool.reduce((n, b) => n + b.count, 0)).toBe(agg.total.count);
    expect(snapshots.every((s) => s.countsByType['scan_passed'] === undefined)).toBe(true);
  });
});
describe('buildBacklog', () => {
  it('sorts by age then severity, open threads without a reply only', () => {
    const backlog = buildBacklog(rows, {}, 1000);
    expect(backlog.items.every((r) => !r.thread.resolved && r.thread.firstDevReplyAt === null)).toBe(true);
    const dates = backlog.items.map((r: ThreadRow) => r.thread.createdAt);
    expect([...dates].sort()).toEqual(dates);
  });
});

describe('zen_update threads are not security findings', () => {
  const zenRows: ThreadRow[] = rows.slice(0, 3).map((r, i) => ({
    ...r,
    thread: { ...r.thread, id: `zen-${i}`, findingType: 'zen_update', severity: 'info', resolved: false, firstDevReplyAt: null },
    pr: r.pr ? { ...r.pr, mergedWithOpenFinding: true } : r.pr,
  }));
  const all = [...rows, ...zenRows];
  const snaps = buildSnapshots(all.map((r) => r.thread));
  it('are left out of totals, breakdowns and trend, but stay filterable by type', () => {
    const before = aggregateSnapshots(snapshots);
    const agg = aggregateSnapshots(snaps);
    expect(agg.total.count).toBe(before.total.count);
    for (const list of [agg.byType, agg.bySeverity, agg.byRepo, agg.trend]) {
      expect(list.reduce((n, b) => n + b.count, 0)).toBe(agg.total.count);
    }
    expect(agg.byType.some((b) => b.key === 'zen_update')).toBe(false);
    expect(applyFilters(all, { type: 'zen_update' })).toHaveLength(3);
  });
  it('keep drill-downs consistent with the displayed numbers', () => {
    const agg = aggregateSnapshots(snaps);
    const counted = (f: ThreadFilters) => applyFilters(all, f).length;
    expect(counted(agg.total.drillDown)).toBe(agg.total.count);
    for (const b of [...agg.byType, ...agg.bySeverity, ...agg.byRepo, ...agg.trend]) expect(counted(b.drillDown)).toBe(b.count);
    const backlog = buildBacklog(all, {}, 10_000);
    expect(backlog.items.some((r) => r.thread.findingType === 'zen_update')).toBe(false);
    expect(counted(backlog.drillDown)).toBe(backlog.count);
    expect(backlog.count).toBe(buildBacklog(rows, {}, 10_000).count);
    const merged = buildMergedWithOpenFinding(all);
    expect(merged.count).toBe(buildMergedWithOpenFinding(rows).count);
    expect(counted(merged.drillDown)).toBe(merged.count);
    for (const b of topRepos(all)) expect(counted(b.drillDown)).toBe(b.count);
    expect(topRepos(all)).toEqual(topRepos(rows));
  });
});

describe('Continuum pull_request threads in snapshots', () => {
  const t = (o: Partial<RowThread>): RowThread => ({
    id: 'x', repo: 'acme/a', prNumber: 1, kind: 'pull_request', tool: 'continuum', path: null, line: null, findingType: 'sast', severity: 'high',
    resolved: false, resolvedBy: null, resolvedByKind: null, outdated: false, firstDevReplyAt: null, resolvedAt: null, createdAt: '2026-01-05T00:00:00Z', ...o,
  });
  it('counts them as resolvable and records a resolution duration only when merged', () => {
    const [s] = buildSnapshots([
      t({ id: 'a' }),
      t({ id: 'b', resolved: true, resolvedAt: '2026-01-05T10:00:00Z', resolvedBy: 'ana', resolvedByKind: 'person' }),
    ]);
    expect(s!.threadsResolvable).toBe(2);
    expect(s!.threadsResolved).toBe(1);
    expect(s!.resolutionDurations).toEqual([10 * HOUR]);
    expect(s!.countsByTool).toEqual({ continuum: 2 });
  });
  it('leaves the other tools unchanged when Continuum rows are added', () => {
    const base = rows.map((r) => r.thread);
    const sum = (list: ReturnType<typeof buildSnapshots>, tool: string) => list.reduce((n, s) => n + (s.countsByTool[tool] ?? 0), 0);
    const withC = buildSnapshots([...base, t({ id: 'z' })]);
    for (const tool of ['aikido', 'snyk', 'wiz', 'sonarqube']) expect(sum(withC, tool)).toBe(sum(snapshots, tool));
    expect(sum(withC, 'continuum')).toBe(sum(snapshots, 'continuum') + 1);
  });
});
describe('replyOutcomes', () => {
  const labelled = rows.map((r, i) => ({
    ...r,
    classification: i % 3 === 0 ? null : { label: (['fixed', 'false_positive', 'fixed', 'question'] as const)[i % 4]!, confidence: 1, source: 'ai' as const, modelId: 'm', classifiedAt: '', correctedBy: null, correctedAt: null },
  }));
  it('counts findings per reply label, in label order, and every bucket drills down to its count', () => {
    const out = replyOutcomes(labelled, {});
    expect(out.map((b) => b.key)).toEqual(['false_positive', 'fixed', 'question']);
    for (const b of out) expect(applyFilters(labelled, b.drillDown)).toHaveLength(b.count);
    expect(out.reduce((n, b) => n + b.count, 0)).toBe(applyFilters(labelled, { findingsOnly: true }).filter((r) => r.classification).length);
  });
  it('is empty when nothing is classified', () => {
    expect(replyOutcomes(rows, {})).toEqual([]);
  });
});
describe('dailyTrend', () => {
  it('has one bucket per day of the range, zero days included, and each bucket drills down to its day', () => {
    const out = dailyTrend(rows, { from: '2025-01-01', to: '2025-01-20' });
    expect(out).toHaveLength(20);
    expect(out[0]!.key).toBe('2025-01-01');
    expect(out[19]!.key).toBe('2025-01-20');
    for (const b of out) expect(count(b.drillDown)).toBe(b.count);
    expect(out.reduce((n, b) => n + b.count, 0)).toBe(count({ from: '2025-01-01', to: '2025-01-20', findingsOnly: true }));
  });
  it('defaults to the last 90 days up to the newest finding', () => {
    const out = dailyTrend(rows, {});
    expect(out).toHaveLength(90);
    const newest = rows.filter((r) => applyFilters([r], { findingsOnly: true }).length).map((r) => r.thread.createdAt.slice(0, 10)).sort().pop();
    expect(out[89]!.key).toBe(newest);
  });
  it('is empty without findings or with an inverted range', () => {
    expect(dailyTrend([], {})).toEqual([]);
    expect(dailyTrend(rows, { from: '2025-02-01', to: '2025-01-01' })).toEqual([]);
  });
});
