import { describe, expect, it } from 'vitest';
import { generateDemoDataset } from '../demo/generate';
import { datasetToRows } from '../demo/rows';
import { buildBacklog, buildMergedWithOpenFinding } from '../metrics/lists';
import { aggregateSnapshots } from '../metrics/aggregate';
import { buildSnapshots } from '../metrics/snapshots';
import { applyFilters } from '../query/filters';
import { isResolvable } from '../query/types';
import { computeWidget } from './compute';
import { parseDashboardSpec } from './validate';

const rows = datasetToRows(generateDemoDataset());
const ctx = { now: new Date('2026-01-10T12:00:00Z') };
const agg = aggregateSnapshots(buildSnapshots(rows.map((r) => r.thread)));
const widget = (w: Record<string, unknown>) => {
  const r = parseDashboardSpec({ version: 1, widgets: [{ id: 'w', ...w }] });
  if (!r.ok) throw new Error(r.message);
  return r.spec.widgets[0];
};
const count = (f: Parameters<typeof applyFilters>[1]) => applyFilters(rows, f).length;

describe('computeWidget', () => {
  it('kpi threads equals the aggregate total and its drill-down reproduces it', () => {
    const r = computeWidget(widget({ type: 'kpi', metric: 'threads' }), rows, ctx);
    if (r.kind !== 'kpi') throw new Error('kind');
    expect(r.value).toBe(agg.total.count);
    expect(count(r.drillDown)).toBe(r.count);
  });
  it('other kpis match the existing metrics', () => {
    const k = (metric: string) => computeWidget(widget({ type: 'kpi', metric }), rows, ctx);
    expect(k('with_reply_pct')).toMatchObject({ value: agg.withReply.pct, count: agg.withReply.count });
    expect(k('resolved_pct')).toMatchObject({ value: agg.resolved.pct, total: agg.resolved.total });
    expect(k('median_first_reply')).toMatchObject({ value: agg.medianReply.medianMs });
    expect(k('median_resolution')).toMatchObject({ value: agg.medianResolution.medianMs });
    expect(k('merged_with_open')).toMatchObject({ value: buildMergedWithOpenFinding(rows).count });
    const open = k('open');
    if (open.kind !== 'kpi') throw new Error('kind');
    expect(count(open.drillDown)).toBe(open.value);
  });
  it('breakdown by severity equals bySeverity and drill-downs match', () => {
    const r = computeWidget(widget({ type: 'breakdown', by: 'severity', limit: 15 }), rows, ctx);
    if (r.kind !== 'buckets') throw new Error('kind');
    expect(r.buckets.map((b) => [b.key, b.count])).toEqual(agg.bySeverity.map((b) => [b.key, b.count]));
    for (const b of r.buckets) expect(count(b.drillDown)).toBe(b.count);
  });
  it('breakdown by tool, repo, type and developer respect limit and drill-downs', () => {
    for (const by of ['tool', 'repo', 'type', 'developer']) {
      const r = computeWidget(widget({ type: 'breakdown', by, limit: 3 }), rows, ctx);
      if (r.kind !== 'buckets') throw new Error('kind');
      expect(r.buckets.length).toBeLessThanOrEqual(3);
      for (const b of r.buckets) expect(count(b.drillDown)).toBe(b.count);
    }
  });
  it('widget filters scope the data', () => {
    const r = computeWidget(widget({ type: 'breakdown', by: 'severity', filters: { repo: agg.byRepo[0].key } }), rows, ctx);
    if (r.kind !== 'buckets') throw new Error('kind');
    expect(r.buckets.reduce((s, b) => s + b.count, 0)).toBe(agg.byRepo[0].count);
    for (const b of r.buckets) expect(count(b.drillDown)).toBe(b.count);
  });
  it('trend keeps the last N weeks', () => {
    const r = computeWidget(widget({ type: 'trend', weeks: 4 }), rows, ctx);
    if (r.kind !== 'trend') throw new Error('kind');
    expect(r.buckets).toEqual(agg.trend.slice(-4));
    for (const b of r.buckets) expect(count(b.drillDown)).toBe(b.count);
  });
  it('top_table lists repos and developers', () => {
    const repos = computeWidget(widget({ type: 'top_table', by: 'repo', limit: 3 }), rows, ctx);
    const devs = computeWidget(widget({ type: 'top_table', by: 'developer' }), rows, ctx);
    if (repos.kind !== 'table' || devs.kind !== 'table') throw new Error('kind');
    for (const b of [...repos.rows, ...devs.rows]) expect(count(b.drillDown)).toBe(b.count);
    expect(repos.rows.length).toBeLessThanOrEqual(3);
  });
  it('backlog_age cells sum to the open thread count and drill-downs reproduce them', () => {
    const r = computeWidget(widget({ type: 'backlog_age' }), rows, ctx);
    if (r.kind !== 'matrix') throw new Error('kind');
    const open = rows.filter((x) => isResolvable(x.thread) && !x.thread.resolved && x.thread.findingType !== 'zen_update').length;
    expect(r.total).toBe(open);
    expect(r.cells.reduce((s, c) => s + c.count, 0)).toBe(open);
    for (const c of r.cells) expect(count(c.drillDown)).toBe(c.count);
    expect(buildBacklog(rows, {}, 1).count).toBeLessThanOrEqual(open);
  });
  it('false_positive_rate rows match drill-downs', () => {
    const r = computeWidget(widget({ type: 'false_positive_rate' }), rows, ctx);
    if (r.kind !== 'rates') throw new Error('kind');
    expect(r.rows.length).toBeGreaterThan(0);
    for (const x of r.rows) expect(count(x.drillDown)).toBe(x.falsePositives);
  });
  it('response_time groups medians', () => {
    for (const metric of ['first_reply', 'resolution']) {
      const r = computeWidget(widget({ type: 'response_time', metric, group_by: 'severity' }), rows, ctx);
      if (r.kind !== 'times') throw new Error('kind');
      for (const x of r.rows) {
        expect(x.medianMs).not.toBeNull();
        expect(count(x.drillDown)).toBeGreaterThanOrEqual(x.count);
      }
    }
  });
  it('merged_open count equals buildMergedWithOpenFinding and limits PRs', () => {
    const r = computeWidget(widget({ type: 'merged_open', limit: 2 }), rows, ctx);
    if (r.kind !== 'merged') throw new Error('kind');
    const m = buildMergedWithOpenFinding(rows);
    expect(r.count).toBe(m.count);
    expect(r.prs).toEqual(m.prs.slice(0, 2));
  });
});
