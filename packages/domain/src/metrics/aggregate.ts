import type { Severity } from '../types';
import type { ThreadFilters } from '../query/types';
import type { MetricsSnapshot } from './snapshots';
import { isoWeekKey, weekRange } from './weeks';
export interface Bucket {
  key: string;
  count: number;
  drillDown: ThreadFilters;
}
export interface RatioMetric {
  /** 0 to 100; 0 if there are no threads. `total` is the denominator (resolved: resolvable threads only). */
  pct: number;
  count: number;
  total: number;
  drillDown: ThreadFilters;
}
export interface MedianMetric {
  medianMs: number | null;
  count: number;
  drillDown: ThreadFilters;
}
export interface Aggregate {
  /** Effective filters: the range expands to whole weeks because snapshots are weekly. */
  filters: ThreadFilters;
  total: Bucket;
  withReply: RatioMetric;
  resolved: RatioMetric;
  medianReply: MedianMetric;
  medianResolution: MedianMetric;
  byType: Bucket[];
  bySeverity: Bucket[];
  byTool: Bucket[];
  byRepo: Bucket[];
  trend: Bucket[];
}
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
const sumInto = (acc: Record<string, number>, add: Record<string, number>) => {
  for (const [k, v] of Object.entries(add)) acc[k] = (acc[k] ?? 0) + v;
};
const buckets = (counts: Record<string, number>, make: (key: string) => ThreadFilters): Bucket[] =>
  Object.entries(counts)
    .map(([key, count]) => ({ key, count, drillDown: make(key) }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
export function effectiveFilters(range: { repo?: string; from?: string; to?: string }): ThreadFilters {
  const f: ThreadFilters = { findingsOnly: true };
  if (range.repo) f.repo = range.repo;
  if (range.from) f.from = weekRange(isoWeekKey(range.from)).from;
  if (range.to) f.to = weekRange(isoWeekKey(range.to)).to;
  return f;
}
export function aggregateSnapshots(
  snapshots: MetricsSnapshot[],
  range: { repo?: string; from?: string; to?: string } = {},
): Aggregate {
  const base = effectiveFilters(range);
  const used = snapshots.filter((s) => {
    if (base.repo && s.repo !== base.repo) return false;
    const w = weekRange(s.weekKey);
    return (!base.from || w.from >= base.from) && (!base.to || w.to <= base.to);
  });
  const byType: Record<string, number> = {};
  const bySeverity: Record<string, number> = {};
  const byTool: Record<string, number> = {};
  const byRepo: Record<string, number> = {};
  const byWeek: Record<string, number> = {};
  const reply: number[] = [];
  const resolution: number[] = [];
  let total = 0;
  let withReply = 0;
  let resolvable = 0;
  let resolved = 0;
  for (const s of used) {
    sumInto(byType, s.countsByType);
    sumInto(bySeverity, s.countsBySeverity);
    sumInto(byTool, s.countsByTool ?? {});
    byRepo[s.repo] = (byRepo[s.repo] ?? 0) + s.threadsTotal;
    byWeek[s.weekKey] = (byWeek[s.weekKey] ?? 0) + s.threadsTotal;
    reply.push(...s.replyDurations);
    resolution.push(...s.resolutionDurations);
    total += s.threadsTotal;
    withReply += s.threadsWithReply;
    resolvable += s.threadsResolvable;
    resolved += s.threadsResolved;
  }
  const ratio = (count: number, drill: ThreadFilters, of = total): RatioMetric => ({
    pct: of === 0 ? 0 : Math.round((count / of) * 1000) / 10,
    count,
    total: of,
    drillDown: { ...base, ...drill },
  });
  return {
    filters: base,
    total: { key: 'total', count: total, drillDown: { ...base } },
    withReply: ratio(withReply, { hasDevReply: true }),
    resolved: ratio(resolved, { resolved: true }, resolvable),
    medianReply: { medianMs: median(reply), count: reply.length, drillDown: { ...base, hasDevReply: true } },
    medianResolution: {
      medianMs: median(resolution),
      count: resolution.length,
      drillDown: { ...base, resolved: true },
    },
    byType: buckets(byType, (type) => ({ ...base, type })),
    bySeverity: buckets(bySeverity, (severity) => ({ ...base, severity: severity as Severity })),
    byTool: buckets(byTool, (tool) => ({ ...base, tool })),
    byRepo: buckets(byRepo, (repo) => ({ ...base, repo })),
    trend: Object.entries(byWeek)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, count]) => {
        const w = weekRange(key);
        return { key, count, drillDown: { ...base, from: w.from, to: w.to } };
      }),
  };
}
