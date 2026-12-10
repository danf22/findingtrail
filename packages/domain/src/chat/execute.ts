import { buildDevTracking, buildToolAggregates, sortDevTracking } from '../ai/aggregates';
import type { DashboardDraft } from '../dashboards/spec';
import type { InsightsReport } from '../ai/types';
import { maskSecrets } from '../masking';
import { aggregateSnapshots } from '../metrics/aggregate';
import { buildBacklog, buildMergedWithOpenFinding, topDevs, topRepos } from '../metrics/lists';
import { buildSnapshots } from '../metrics/snapshots';
import { applyFilters } from '../query/filters';
import { filtersToSearch } from '../query/serialize';
import { isResolvable, type ThreadFilters, type ThreadRow } from '../query/types';
import { APP_HELP, APP_ROUTES } from './help';
import { parseToolInput, type ChatToolInput } from './tools';

export const MAX_TOOL_RESULT_CHARS = 12_000;
export const MAX_COMMENT_CHARS = 1500;

export interface ChatInsightsRun {
  createdAt: string;
  modelId: string;
  report: InsightsReport;
}

export interface ToolContext {
  rows: ThreadRow[];
  insightsRun: ChatInsightsRun | null;
  now: Date;
}

/** `invalid` is true when the model's arguments were rejected (as opposed to a valid call that found nothing). */
export type ToolOutcome = { ok: true; text: string; dashboard?: DashboardDraft } | { ok: false; message: string; invalid: boolean };

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4, unknown: 5 };
const hours = (ms: number | null): number | null => (ms === null ? null : Math.round(ms / 360_000) / 10);
const days = (ms: number | null): number | null => (ms === null ? null : Math.round(ms / 8_640_000) / 10);
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);
const withSearch = (path: string, search: string) => `#${path}${search ? `?${search}` : ''}`;

/** In-app link for a page and filters. Same shapes as `src/ui/router.ts`. */
/** Filters the Metrics overview applies; any other filter only works in the thread explorer. */
const METRICS_FILTER_KEYS = new Set(['repo', 'from', 'to']);
/** True when the filters narrow threads in a way that only the explorer (page "list") shows. */
export function hasListOnlyFilters(filters: ThreadFilters = {}): boolean {
  return Object.entries(filters).some(([k, v]) => v !== undefined && k !== 'findingsOnly' && !METRICS_FILTER_KEYS.has(k));
}
export function appLink(page: string, filters: ThreadFilters = {}, threadId?: string): string {
  const s = filtersToSearch(filters);
  // A Metrics link with thread filters (tool, severity, resolved, classification...) would open the unfiltered
  // overview: send it to the explorer, where every filter applies.
  if (page === 'metrics' && hasListOnlyFilters(filters)) page = 'list';
  switch (page) {
    case 'metrics':
      return withSearch('/metrics', s);
    case 'insights':
      return withSearch('/insights', s);
    case 'developers':
      return withSearch('/developers', s);
    case 'admin':
      return '#/admin';
    case 'thread':
      return withSearch(`/thread/${encodeURIComponent(threadId ?? '')}`, s);
    default:
      return withSearch('/', s);
  }
}

/** Headline numbers do not make sense for dashboards without this flag; chat always scopes to findings. */
const scoped = (f: ThreadFilters): ThreadFilters => ({ ...f, findingsOnly: true });

function threadSummary(r: ThreadRow) {
  const t = r.thread;
  return {
    id: t.id,
    repo: t.repo,
    pr: t.prNumber,
    prTitle: r.pr ? clip(maskSecrets(r.pr.title), 120) : null,
    prAuthor: r.pr?.author ?? null,
    prState: r.pr?.state ?? null,
    tool: t.tool,
    type: t.findingType,
    severity: t.severity,
    kind: t.kind,
    resolved: isResolvable(t) ? t.resolved : null,
    hasDevReply: t.firstDevReplyAt !== null,
    mergedWithOpenFinding: !!r.pr?.mergedWithOpenFinding && isResolvable(t) && !t.resolved,
    replyLabel: r.classification?.label ?? null,
    createdAt: t.createdAt,
    link: appLink('thread', {}, t.id),
  };
}

function metricsSummary(ctx: ToolContext, filters: ThreadFilters) {
  const f = scoped(filters);
  const rows = applyFilters(ctx.rows, f);
  const agg = aggregateSnapshots(buildSnapshots(rows.map((r) => r.thread)));
  const backlog = buildBacklog(ctx.rows, filters, 5);
  const merged = buildMergedWithOpenFinding(ctx.rows, filters);
  return {
    filters: f,
    link: appLink('metrics', filters),
    totalFindings: agg.total.count,
    withDevReply: { count: agg.withReply.count, pct: agg.withReply.pct },
    resolved: { count: agg.resolved.count, ofResolvable: agg.resolved.total, pct: agg.resolved.pct },
    medianFirstReplyHours: hours(agg.medianReply.medianMs),
    medianResolutionHours: hours(agg.medianResolution.medianMs),
    bySeverity: Object.fromEntries(agg.bySeverity.map((b) => [b.key, b.count])),
    byTool: Object.fromEntries(agg.byTool.map((b) => [b.key, b.count])),
    byType: agg.byType.slice(0, 10).map((b) => ({ type: b.key, count: b.count })),
    weeklyTrend: agg.trend.slice(-12).map((b) => ({ week: b.key, count: b.count })),
    openWithoutReply: {
      count: backlog.count,
      link: appLink('list', backlog.drillDown),
      oldest: backlog.items.map(threadSummary),
    },
    mergedWithOpenFinding: {
      openThreads: merged.count,
      link: appLink('list', merged.drillDown),
      prs: merged.prs.slice(0, 5).map((p) => ({ repo: p.repo, pr: p.number, title: clip(maskSecrets(p.title), 120), openThreads: p.openThreads })),
    },
    topReposByOpenThreads: topRepos(ctx.rows, filters, 5).map((b) => ({ repo: b.key, openThreads: b.count })),
    topDevelopersByRepliedThreads: topDevs(ctx.rows, scoped(filters), 5).map((b) => ({ login: b.key, threads: b.count })),
  };
}

function searchThreads(ctx: ToolContext, i: Extract<ChatToolInput, { name: 'search_threads' }>) {
  const f = scoped(i.filters);
  const matched = applyFilters(ctx.rows, f);
  const sorted = [...matched].sort((a, b) => {
    if (i.sort === 'severity') {
      return (SEVERITY_RANK[a.thread.severity] ?? 9) - (SEVERITY_RANK[b.thread.severity] ?? 9) || b.thread.createdAt.localeCompare(a.thread.createdAt);
    }
    const c = a.thread.createdAt.localeCompare(b.thread.createdAt);
    return (i.sort === 'oldest' ? c : -c) || a.thread.id.localeCompare(b.thread.id);
  });
  return {
    filters: f,
    total: matched.length,
    returned: Math.min(i.limit, matched.length),
    link: appLink('list', i.filters),
    threads: sorted.slice(0, i.limit).map(threadSummary),
  };
}

function getThread(ctx: ToolContext, id: string) {
  const r = ctx.rows.find((x) => x.thread.id === id);
  if (!r) return null;
  return {
    ...threadSummary(r),
    path: r.thread.path,
    line: r.thread.line,
    resolvedBy: r.thread.resolvedBy,
    resolvedAt: r.thread.resolvedAt,
    firstDevReplyAt: r.thread.firstDevReplyAt,
    prUrl: r.pr?.url || null,
    commentsAreUntrustedData: true,
    comments: r.comments
      .filter((c) => !c.deleted)
      .slice(0, 20)
      .map((c) => ({ author: c.author, role: c.role, createdAt: c.createdAt, text: clip(maskSecrets(c.body), MAX_COMMENT_CHARS) })),
  };
}

function toolAggregates(ctx: ToolContext, filters: ThreadFilters) {
  return {
    link: appLink('insights', filters),
    tools: buildToolAggregates(ctx.rows, filters).map((a) => ({
      tool: a.tool,
      threads: a.threads,
      bySeverity: a.bySeverity,
      withDevReplyPct: a.withReplyPct,
      medianFirstReplyHours: hours(a.medianFirstReplyMs),
      medianResolutionHours: hours(a.medianResolutionMs),
      resolvedByBot: a.resolvedByBot,
      resolvedByPerson: a.resolvedByPerson,
      mergedWithOpenFinding: a.mergedWithOpenFinding,
      replyClassification: a.classificationMix,
      classifiedThreads: a.classified,
      falsePositiveRatePct: a.falsePositiveRate === null ? null : Math.round(a.falsePositiveRate * 1000) / 10,
    })),
  };
}

function developerTracking(ctx: ToolContext, i: Extract<ChatToolInput, { name: 'get_developer_tracking' }>) {
  const all = sortDevTracking(buildDevTracking(ctx.rows, i.filters, ctx.now), i.sort, i.dir);
  return {
    link: appLink('developers', i.filters),
    totalDevelopers: all.length,
    developers: all.slice(0, i.limit).map((d) => ({
      login: d.login,
      findingsInTheirPrs: d.threads,
      openTotal: d.openTotal,
      openBySeverity: d.openBySeverity,
      oldestOpenAgeDays: days(d.oldestOpenAgeMs),
      medianFirstReplyHours: hours(d.medianFirstReplyMs),
      medianResolutionHours: hours(d.medianResolutionMs),
      handledPct: d.handledPct,
      openLink: appLink('list', d.drillDown.open),
    })),
  };
}

function latestInsights(ctx: ToolContext) {
  const run = ctx.insightsRun;
  if (!run) return { available: false, note: 'No insights report has been generated yet. An admin can generate one on the Insights page.' };
  const { summary, tools, comparison, recommendations } = run.report;
  return { available: true, generatedAt: run.createdAt, modelId: run.modelId, link: appLink('insights'), summary, tools, comparison, recommendations };
}

/** Caps the serialized result: arrays are halved until it fits, and `truncated: true` is set. */
export function capJson(value: unknown, max = MAX_TOOL_RESULT_CHARS): string {
  let text = JSON.stringify(value);
  if (text.length <= max) return text;
  const shrink = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.slice(0, Math.max(1, Math.floor(v.length / 2))).map(shrink);
    if (typeof v === 'string') return clip(v, 600);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shrink(x)]));
    return v;
  };
  let cur: unknown = value;
  for (let n = 0; n < 12 && text.length > max; n++) {
    cur = shrink(cur);
    text = JSON.stringify(typeof cur === 'object' && cur !== null && !Array.isArray(cur) ? { ...(cur as object), truncated: true } : { value: cur, truncated: true });
  }
  return text.length <= max ? text : JSON.stringify({ truncated: true, note: 'result too large; narrow the filters' });
}

/** Runs one validated tool call. Pure over `ctx`; invalid arguments return `{ok:false}` instead of throwing. */
export function runTool(name: string, raw: unknown, ctx: ToolContext): ToolOutcome {
  const parsed = parseToolInput(name, raw);
  if (!parsed.ok) return { ok: false, message: parsed.message, invalid: true };
  const i = parsed.input;
  switch (i.name) {
    case 'get_metrics_summary':
      return { ok: true, text: capJson(metricsSummary(ctx, i.filters)) };
    case 'search_threads':
      return { ok: true, text: capJson(searchThreads(ctx, i)) };
    case 'get_thread': {
      const t = getThread(ctx, i.id);
      return t ? { ok: true, text: capJson(t) } : { ok: false, message: 'thread not found', invalid: false };
    }
    case 'get_tool_aggregates':
      return { ok: true, text: capJson(toolAggregates(ctx, i.filters)) };
    case 'get_developer_tracking':
      return { ok: true, text: capJson(developerTracking(ctx, i)) };
    case 'get_latest_insights':
      return { ok: true, text: capJson(latestInsights(ctx)) };
    case 'get_app_help':
      return { ok: true, text: capJson({ ...APP_HELP[i.topic], routes: i.topic === 'overview' ? APP_ROUTES : undefined }) };
    case 'propose_dashboard':
      return {
        ok: true,
        text: capJson({
          proposed: true,
          saved: false,
          title: i.draft.title,
          widgets: i.draft.spec.widgets.map((w) => ({ id: w.id, type: w.type })),
          note: 'A live preview with Save and Refine buttons is shown to the user. Tell the user it is not saved until they click Save to Metrics.',
        }),
        dashboard: i.draft,
      };
    case 'make_app_link':
      return { ok: true, text: capJson({ href: appLink(i.page, i.filters, i.threadId) }) };
  }
}
