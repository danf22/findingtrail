import { buildToolAggregates } from '../ai/aggregates';
import { aggregateSnapshots, median, type Bucket } from '../metrics/aggregate';
import { buildMergedWithOpenFinding, topDevs, topRepos, type MergedOpenPr } from '../metrics/lists';
import { buildSnapshots } from '../metrics/snapshots';
import { DEFAULT_COST, falsePositiveCost, type CostSettings, type CostSummary } from '../metrics/cost';
import { applyFilters } from '../query/filters';
import { isResolvable, type ThreadFilters, type ThreadRow } from '../query/types';
import type { Severity } from '../types';
import type { BreakdownBy, DashboardWidget, KpiMetric, ResponseGroupBy, ResponseMetric, TopTableBy } from './spec';

export interface ComputeContext {
  now: Date;
  /** Cost assumptions for `false_positive_cost`; the defaults when absent. */
  cost?: CostSettings;
}

export const BACKLOG_AGE_BUCKETS = [
  { key: '0-7', min: 0, max: 7 },
  { key: '8-30', min: 8, max: 30 },
  { key: '31-90', min: 31, max: 90 },
  { key: '90+', min: 91, max: null },
] as const;
export const BACKLOG_SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info', 'unknown'];

export interface BacklogCell {
  age: string;
  severity: Severity;
  count: number;
  drillDown: ThreadFilters;
}
export interface RateRow {
  tool: string;
  threads: number;
  classified: number;
  falsePositives: number;
  /** 0..1; null when nothing is classified. */
  rate: number | null;
  /** Threads classified as false positive. */
  drillDown: ThreadFilters;
}
export interface TimeRow {
  key: string;
  medianMs: number | null;
  count: number;
  drillDown: ThreadFilters;
}

export type WidgetResult =
  | { kind: 'kpi'; metric: KpiMetric; unit: 'count' | 'pct' | 'ms'; value: number | null; count: number; total: number | null; drillDown: ThreadFilters }
  | { kind: 'buckets'; by: BreakdownBy; buckets: Bucket[] }
  | { kind: 'trend'; buckets: Bucket[] }
  | { kind: 'table'; by: TopTableBy; rows: Bucket[] }
  | { kind: 'matrix'; ages: string[]; severities: Severity[]; cells: BacklogCell[]; total: number; drillDown: ThreadFilters }
  | { kind: 'rates'; rows: RateRow[] }
  | { kind: 'times'; metric: ResponseMetric; groupBy: ResponseGroupBy; rows: TimeRow[] }
  | { kind: 'merged'; count: number; drillDown: ThreadFilters; prs: MergedOpenPr[] }
  | { kind: 'cost'; summary: CostSummary };

const DAY = 86_400_000;
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / DAY);

/** Widget filters first, then the bucket's own filters (which win). */
const scoped = (filters: ThreadFilters, drill: ThreadFilters): ThreadFilters => ({ ...filters, ...drill });
const withBase = (filters: ThreadFilters, buckets: Bucket[]): Bucket[] => buckets.map((b) => ({ ...b, drillDown: scoped(filters, b.drillDown) }));

function aggregateOf(rows: ThreadRow[], filters: ThreadFilters) {
  return aggregateSnapshots(buildSnapshots(applyFilters(rows, { ...filters, findingsOnly: true }).map((r) => r.thread)));
}

function kpi(widget: Extract<DashboardWidget, { type: 'kpi' }>, rows: ThreadRow[]): WidgetResult {
  const f = widget.filters;
  const agg = aggregateOf(rows, f);
  const { metric } = widget;
  switch (metric) {
    case 'threads':
      return { kind: 'kpi', metric, unit: 'count', value: agg.total.count, count: agg.total.count, total: null, drillDown: scoped(f, agg.total.drillDown) };
    case 'open': {
      const drillDown: ThreadFilters = { ...f, findingsOnly: true, resolved: false };
      const count = applyFilters(rows, drillDown).length;
      return { kind: 'kpi', metric, unit: 'count', value: count, count, total: null, drillDown };
    }
    case 'with_reply_pct':
      return { kind: 'kpi', metric, unit: 'pct', value: agg.withReply.pct, count: agg.withReply.count, total: agg.withReply.total, drillDown: scoped(f, agg.withReply.drillDown) };
    case 'resolved_pct':
      return { kind: 'kpi', metric, unit: 'pct', value: agg.resolved.pct, count: agg.resolved.count, total: agg.resolved.total, drillDown: scoped(f, agg.resolved.drillDown) };
    case 'median_first_reply':
      return { kind: 'kpi', metric, unit: 'ms', value: agg.medianReply.medianMs, count: agg.medianReply.count, total: null, drillDown: scoped(f, agg.medianReply.drillDown) };
    case 'median_resolution':
      return { kind: 'kpi', metric, unit: 'ms', value: agg.medianResolution.medianMs, count: agg.medianResolution.count, total: null, drillDown: scoped(f, agg.medianResolution.drillDown) };
    case 'merged_with_open': {
      const m = buildMergedWithOpenFinding(rows, f);
      return { kind: 'kpi', metric, unit: 'count', value: m.count, count: m.count, total: null, drillDown: m.drillDown };
    }
  }
}

function breakdown(widget: Extract<DashboardWidget, { type: 'breakdown' }>, rows: ThreadRow[]): WidgetResult {
  const f = widget.filters;
  const { by, limit } = widget;
  if (by === 'developer') return { kind: 'buckets', by, buckets: topDevs(rows, { ...f, findingsOnly: true }, limit) };
  const agg = aggregateOf(rows, f);
  const list = { severity: agg.bySeverity, tool: agg.byTool, type: agg.byType, repo: agg.byRepo }[by];
  return { kind: 'buckets', by, buckets: withBase(f, list).slice(0, limit) };
}

function backlogAge(widget: Extract<DashboardWidget, { type: 'backlog_age' }>, rows: ThreadRow[], ctx: ComputeContext): WidgetResult {
  const f = widget.filters;
  const base: ThreadFilters = { ...f, findingsOnly: true, resolved: false };
  const open = applyFilters(rows, base);
  const today = ymd(ctx.now.getTime());
  const todayN = dayNumber(today);
  const counts = new Map<string, number>();
  for (const r of open) {
    const age = Math.max(0, todayN - dayNumber(r.thread.createdAt.slice(0, 10)));
    const bucket = BACKLOG_AGE_BUCKETS.find((b) => age >= b.min && (b.max === null || age <= b.max)) ?? BACKLOG_AGE_BUCKETS[0];
    const key = `${bucket.key}|${r.thread.severity}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const cells: BacklogCell[] = [];
  for (const b of BACKLOG_AGE_BUCKETS) {
    // Creation dates of the bucket: age counts UTC calendar days, so the day range is exact. Bucket 0 also holds future-dated threads.
    const from = b.max === null ? undefined : ymd((todayN - b.max) * DAY);
    const to = b.min === 0 ? undefined : ymd((todayN - b.min) * DAY);
    for (const severity of BACKLOG_SEVERITIES) {
      const drillDown: ThreadFilters = { ...base, severity };
      const lo = [f.from, from].filter((x): x is string => !!x).sort().pop();
      const hi = [f.to, to].filter((x): x is string => !!x).sort()[0];
      if (lo) drillDown.from = lo;
      else delete drillDown.from;
      if (hi) drillDown.to = hi;
      else delete drillDown.to;
      cells.push({ age: b.key, severity, count: counts.get(`${b.key}|${severity}`) ?? 0, drillDown });
    }
  }
  return { kind: 'matrix', ages: BACKLOG_AGE_BUCKETS.map((b) => b.key), severities: BACKLOG_SEVERITIES, cells, total: open.length, drillDown: base };
}

function falsePositiveRate(widget: Extract<DashboardWidget, { type: 'false_positive_rate' }>, rows: ThreadRow[]): WidgetResult {
  const f = widget.filters;
  return {
    kind: 'rates',
    rows: buildToolAggregates(rows, f).map((a) => ({
      tool: a.tool,
      threads: a.threads,
      classified: a.classified,
      falsePositives: a.classificationMix.false_positive ?? 0,
      rate: a.falsePositiveRate,
      drillDown: { ...f, findingsOnly: true, tool: a.tool, classification: 'false_positive' },
    })),
  };
}

const duration = (from: string, to: string | null): number | null => {
  if (!to) return null;
  const d = Date.parse(to) - Date.parse(from);
  return Number.isFinite(d) && d >= 0 ? d : null;
};

function responseTime(widget: Extract<DashboardWidget, { type: 'response_time' }>, rows: ThreadRow[]): WidgetResult {
  const f = widget.filters;
  const { metric, group_by: groupBy } = widget;
  const groups = new Map<string, number[]>();
  for (const r of applyFilters(rows, { ...f, findingsOnly: true })) {
    const t = r.thread;
    const d = metric === 'first_reply' ? duration(t.createdAt, t.firstDevReplyAt) : isResolvable(t) && t.resolved ? duration(t.createdAt, t.resolvedAt) : null;
    if (d === null) continue;
    const key = t[groupBy];
    const list = groups.get(key) ?? [];
    list.push(d);
    groups.set(key, list);
  }
  const extra: ThreadFilters = metric === 'first_reply' ? { hasDevReply: true } : { resolved: true };
  const out = [...groups.entries()]
    .map(([key, values]): TimeRow => ({ key, medianMs: median(values), count: values.length, drillDown: { ...f, findingsOnly: true, ...extra, [groupBy]: key } }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  return { kind: 'times', metric, groupBy, rows: out };
}

/**
 * Computes one widget over the rows the viewer can read. Pure and deterministic for a given `ctx.now`.
 * Every value, bucket, cell and row carries a `drillDown` that reproduces its count with `applyFilters`.
 */
export function computeWidget(widget: DashboardWidget, rows: ThreadRow[], ctx: ComputeContext): WidgetResult {
  switch (widget.type) {
    case 'kpi':
      return kpi(widget, rows);
    case 'breakdown':
      return breakdown(widget, rows);
    case 'trend':
      return { kind: 'trend', buckets: withBase(widget.filters, aggregateOf(rows, widget.filters).trend).slice(-widget.weeks) };
    case 'top_table': {
      const f = widget.filters;
      return { kind: 'table', by: widget.by, rows: widget.by === 'repo' ? topRepos(rows, f, widget.limit) : topDevs(rows, { ...f, findingsOnly: true }, widget.limit) };
    }
    case 'backlog_age':
      return backlogAge(widget, rows, ctx);
    case 'false_positive_rate':
      return falsePositiveRate(widget, rows);
    case 'response_time':
      return responseTime(widget, rows);
    case 'false_positive_cost':
      return { kind: 'cost', summary: falsePositiveCost(rows, ctx.cost ?? DEFAULT_COST, widget.filters) };
    case 'merged_open': {
      const m = buildMergedWithOpenFinding(rows, widget.filters);
      return { kind: 'merged', count: m.count, drillDown: m.drillDown, prs: m.prs.slice(0, widget.limit) };
    }
  }
}
