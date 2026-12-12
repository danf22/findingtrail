import { describe, expect, it } from 'vitest';
import { applyFilters } from '../query/filters';
import { row } from '../ai/testRows';
import { DEFAULT_COST, falsePositiveCost, formatCost, resolveCostSettings } from './cost';

const label = (r: ReturnType<typeof row>, l: 'false_positive' | 'fixed') => ({
  ...r,
  classification: { label: l, confidence: 0.9, source: 'ai' as const, modelId: 'm', classifiedAt: null, correctedBy: null, correctedAt: null },
});
const rows = [
  label(row({ tool: 'aikido', replyH: 1 }), 'false_positive'),
  label(row({ tool: 'aikido', replyH: 1 }), 'false_positive'),
  label(row({ tool: 'aikido', replyH: 1 }), 'fixed'),
  label(row({ tool: 'snyk', replyH: 1 }), 'false_positive'),
  row({ tool: 'snyk' }),
  label(row({ tool: 'snyk', replyH: 1, findingType: 'dependency_update' }), 'false_positive'),
];

describe('falsePositiveCost', () => {
  it('counts false positives per tool, skips non-findings and prices the time', () => {
    const c = falsePositiveCost(rows, { minutesPerFalsePositive: 30, hourlyRate: 100, currency: 'USD' });
    expect(c.tools.map((t) => [t.tool, t.findings, t.classified, t.falsePositives, t.hours, t.cost])).toEqual([
      ['aikido', 3, 3, 2, 1, 100],
      ['snyk', 2, 1, 1, 0.5, 50],
    ]);
    expect(c.total).toEqual({ falsePositives: 3, hours: 1.5, cost: 150 });
  });
  it('drill-downs reproduce the false-positive counts', () => {
    for (const t of falsePositiveCost(rows).tools) expect(applyFilters(rows, t.drillDown)).toHaveLength(t.falsePositives);
  });
  it('uses the defaults for values out of range', () => {
    expect(resolveCostSettings({ minutes: 0, rate: -5, currency: 'XXX' })).toEqual(DEFAULT_COST);
    expect(resolveCostSettings({ minutes: 20, rate: 90.5, currency: 'EUR' })).toEqual({ minutesPerFalsePositive: 20, hourlyRate: 90.5, currency: 'EUR' });
  });
  it('formats money in the currency', () => {
    expect(formatCost(1250, 'USD')).toBe('$1,250');
    expect(formatCost(1250, 'EUR')).toBe('€1,250');
  });
});
