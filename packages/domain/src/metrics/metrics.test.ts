import { describe, expect, it } from 'vitest';
import { datasetToRows } from '../demo/rows';
import { generateDemoDataset } from '../demo/generate';
import { applyFilters } from '../query/filters';
import type { RowThread, ThreadFilters, ThreadRow } from '../query/types';
import { aggregateSnapshots, effectiveFilters, median } from './aggregate';
import { buildBacklog, buildMergedWithOpenFinding, topDevs, topRepos } from './lists';
import { buildSnapshots } from './snapshots';
import { isoWeekKey, weekRange } from './weeks';
const HOUR = 3_600_000;
const ds = generateDemoDataset();
const rows = datasetToRows(ds);
const snapshots = buildSnapshots(rows.map((r) => r.thread));
const count = (f: ThreadFilters) => applyFilters(rows, f).length;
describe('semanas ISO', () => {
  it('calcula clave y rango', () => {
    expect(isoWeekKey('2025-01-06T12:00:00Z')).toBe('2025-W02');
    expect(isoWeekKey('2024-12-30T00:00:00Z')).toBe('2025-W01');
    expect(isoWeekKey('2021-01-03T00:00:00Z')).toBe('2020-W53');
    expect(weekRange('2025-W02')).toEqual({ from: '2025-01-06', to: '2025-01-12' });
    expect(weekRange('2025-W01')).toEqual({ from: '2024-12-30', to: '2025-01-05' });
  });
});
describe('median', () => {
  it('casos conocidos', () => {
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
    path: null,
    line: null,
    findingType: 'sast',
    severity: 'alta',
    resolved: false,
    resolvedBy: null,
    resolvedByKind: null,
    outdated: false,
    firstDevReplyAt: null,
    resolvedAt: null,
    createdAt,
    ...extra,
  });
  it('agrupa por repo y semana con duraciones conocidas', () => {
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
  it('un total vacío da 0 % y mediana nula', () => {
    const agg = aggregateSnapshots([], {});
    expect(agg.total.count).toBe(0);
    expect(agg.withReply.pct).toBe(0);
    expect(agg.medianReply.medianMs).toBeNull();
  });
});
describe('el drill-down coincide con el número mostrado', () => {
  for (const range of [{}, { repo: ds.repos[0].fullName }, { from: '2024-12-02', to: '2025-01-05' }, { repo: ds.repos[1].fullName, from: '2024-12-10', to: '2025-01-02' }]) {
    it(`agregados ${JSON.stringify(range)}`, () => {
      const agg = aggregateSnapshots(snapshots, range);
      expect(agg.filters).toEqual(effectiveFilters(range));
      expect(count(agg.total.drillDown)).toBe(agg.total.count);
      for (const m of [agg.withReply, agg.resolved, agg.medianReply, agg.medianResolution]) {
        expect(count(m.drillDown)).toBe(m.count);
      }
      for (const list of [agg.byType, agg.bySeverity, agg.byRepo, agg.trend]) {
        expect(list.reduce((n, b) => n + b.count, 0)).toBe(agg.total.count);
        for (const b of list) expect(count(b.drillDown)).toBe(b.count);
      }
    });
  }
  it('backlog, mergeados con hallazgo abierto, top devs y top repos', () => {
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
describe('buildBacklog', () => {
  it('ordena por antigüedad y luego severidad, solo abiertos sin respuesta', () => {
    const backlog = buildBacklog(rows, {}, 1000);
    expect(backlog.items.every((r) => !r.thread.resolved && r.thread.firstDevReplyAt === null)).toBe(true);
    const dates = backlog.items.map((r: ThreadRow) => r.thread.createdAt);
    expect([...dates].sort()).toEqual(dates);
  });
});
