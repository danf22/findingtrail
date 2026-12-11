import { describe, expect, it } from 'vitest';
import { datasetToRows } from '../demo/rows';
import { generateDemoDataset } from '../demo/generate';
import { buildDevTracking, buildToolAggregates } from './aggregates';
import { buildDemoReport, demoClassify, demoRuns, withClassifications } from './demo';
import { REPLY_LABELS } from './types';
import { parseInsightsOutput } from './validate';

const rows = datasetToRows(generateDemoDataset());

describe('demo AI', () => {
  it('classifies deterministically, only threads with a dev reply', () => {
    const a = demoClassify(rows);
    const b = demoClassify(rows);
    expect([...a.entries()]).toEqual([...b.entries()]);
    const replied = rows.filter((r) => r.comments.some((c) => c.role === 'dev' && !c.deleted));
    expect(a.size).toBe(replied.length);
    expect(a.size).toBeGreaterThan(0);
    for (const c of a.values()) {
      expect(REPLY_LABELS).toContain(c.label);
      expect(c.confidence).toBeGreaterThanOrEqual(0.55);
      expect(c.confidence).toBeLessThanOrEqual(0.98);
      expect(c.source).toBe('ai');
      expect(c.modelId).toBe('demo-sample');
    }
    expect(new Set([...a.values()].map((c) => c.label)).size).toBeGreaterThan(2);
  });
  it('builds a report that passes the validator and carries real metrics', () => {
    const classified = withClassifications(rows, demoClassify(rows));
    const aggs = buildToolAggregates(classified);
    const dev = buildDevTracking(classified);
    const report = buildDemoReport(aggs, dev);
    expect(report.metrics).toBe(aggs);
    const parsed = parseInsightsOutput(JSON.stringify(report), { tools: aggs.map((a) => a.tool), logins: dev.map((d) => d.login) });
    expect(parsed).not.toBeNull();
    expect(parsed!.tools).toHaveLength(aggs.length);
  });
  it('rates a tool with few replies from its pull request outcomes', () => {
    const agg = (classified: number, fp: number | null, o: { prs: number; merged: number; closedSuperseded: number; closedUnmerged: number; open: number }) => ({
      tool: 't', threads: 10, bySeverity: {}, withReplyPct: 0, medianFirstReplyMs: null, medianResolutionMs: null, resolvedByBot: 0, resolvedByPerson: 0,
      mergedWithOpenFinding: 0, classificationMix: {}, classified, falsePositiveRate: fp, prOutcomes: o,
    });
    const eff = (a: ReturnType<typeof agg>) => buildDemoReport([a], []).tools[0]!.effectiveness;
    expect(eff(agg(10, 0.1, { prs: 0, merged: 0, closedSuperseded: 0, closedUnmerged: 0, open: 0 }))).toBe('high');
    expect(eff(agg(2, 0, { prs: 20, merged: 15, closedSuperseded: 3, closedUnmerged: 2, open: 0 }))).toBe('high');
    expect(eff(agg(2, 0, { prs: 20, merged: 1, closedSuperseded: 10, closedUnmerged: 9, open: 0 }))).toBe('low');
    expect(eff(agg(2, 0, { prs: 4, merged: 4, closedSuperseded: 0, closedUnmerged: 0, open: 0 }))).toBe('insufficient_data');
    expect(eff(agg(0, null, { prs: 8, merged: 0, closedSuperseded: 8, closedUnmerged: 0, open: 0 }))).toBe('insufficient_data');
  });
  it('returns two sample runs', () => {
    const runs = demoRuns(rows);
    expect(runs).toHaveLength(2);
    expect(runs.every((r) => r.status === 'succeeded' && r.report)).toBe(true);
    expect(runs[0].createdAt > runs[1].createdAt).toBe(true);
  });
});
