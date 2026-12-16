import { applyFilters } from '../query/filters';
import type { ThreadFilters, ThreadRow } from '../query/types';
import { isResolvable } from '../query/types';
import { median } from '../metrics/aggregate';
import { classifyAuthor } from '../authors';
import { isGitlabReservedBot } from '../author-rules';
import { isPullRequestRootId } from '../threads';
import type { PrOutcomes, ToolAggregate } from './types';
/** Bot notices that a newer PR replaced this one or that it is no longer needed (Dependabot, Aikido AutoFix). */
const SUPERSEDED = /\bsuperseded by #\d+|\bis up-to-date now\b|\bno longer updatable\b|\bno longer needed\b|\bopened a newer autofix\b|\ba new autofix has been created\b/i;
function prOutcomes(list: ThreadRow[]): PrOutcomes {
  const byPr = new Map<string, { state: string; superseded: boolean }>();
  for (const r of list) {
    if (!r.pr) continue;
    const key = `${r.pr.repo}#${r.pr.number}`;
    const prev = byPr.get(key) ?? { state: r.pr.state, superseded: false };
    // The PR description of a pull_request thread is untrusted text: it must not reclassify a rejection.
    prev.superseded ||= r.comments.some((c) => c.role !== 'dev' && !c.deleted && !isPullRequestRootId(c.githubId) && SUPERSEDED.test(c.body));
    byPr.set(key, prev);
  }
  const out: PrOutcomes = { prs: byPr.size, merged: 0, closedSuperseded: 0, closedUnmerged: 0, open: 0 };
  for (const p of byPr.values()) {
    if (p.state === 'merged') out.merged++;
    else if (p.state === 'open') out.open++;
    else if (p.superseded) out.closedSuperseded++;
    else out.closedUnmerged++;
  }
  return out;
}

const ms = (from: string, to: string | null): number | null => {
  if (!to) return null;
  const d = Date.parse(to) - Date.parse(from);
  return Number.isFinite(d) && d >= 0 ? d : null;
};
const pct = (n: number, of: number): number => (of === 0 ? 0 : Math.round((n / of) * 1000) / 10);

/** Per scanner tool: volume, severity mix, reply and resolution times, who resolved, and the reply classification mix. */
export function buildToolAggregates(rows: ThreadRow[], filters: ThreadFilters = {}): ToolAggregate[] {
  const byTool = new Map<string, ThreadRow[]>();
  for (const r of applyFilters(rows, { ...filters, findingsOnly: true })) {
    const list = byTool.get(r.thread.tool) ?? [];
    list.push(r);
    byTool.set(r.thread.tool, list);
  }
  return [...byTool.entries()]
    .map(([tool, list]): ToolAggregate => {
      const bySeverity: Record<string, number> = {};
      const mix: Record<string, number> = {};
      const replies: number[] = [];
      const resolutions: number[] = [];
      let withReply = 0;
      let byBot = 0;
      let byPerson = 0;
      let merged = 0;
      let classified = 0;
      for (const r of list) {
        const t = r.thread;
        bySeverity[t.severity] = (bySeverity[t.severity] ?? 0) + 1;
        if (t.firstDevReplyAt) {
          withReply++;
          const d = ms(t.createdAt, t.firstDevReplyAt);
          if (d !== null) replies.push(d);
        }
        if (isResolvable(t) && t.resolved) {
          const d = ms(t.createdAt, t.resolvedAt);
          if (d !== null) resolutions.push(d);
          if (t.resolvedByKind === 'aikido') byBot++;
          else if (t.resolvedByKind === 'person') byPerson++;
        }
        if (r.pr?.mergedWithOpenFinding && isResolvable(t) && !t.resolved) merged++;
        if (r.classification) {
          classified++;
          mix[r.classification.label] = (mix[r.classification.label] ?? 0) + 1;
        }
      }
      return {
        tool,
        threads: list.length,
        bySeverity,
        withReplyPct: pct(withReply, list.length),
        medianFirstReplyMs: median(replies),
        medianResolutionMs: median(resolutions),
        resolvedByBot: byBot,
        resolvedByPerson: byPerson,
        mergedWithOpenFinding: merged,
        classificationMix: mix,
        classified,
        falsePositiveRate: classified === 0 ? null : (mix.false_positive ?? 0) / classified,
        prOutcomes: prOutcomes(list),
      };
    })
    .sort((a, b) => b.threads - a.threads || a.tool.localeCompare(b.tool));
}

export interface DevTrackingRow {
  login: string;
  /** Findings threads in PRs this engineer authored. */
  threads: number;
  openBySeverity: Record<string, number>;
  openTotal: number;
  /** Age of the oldest open thread at `now`; null when none is open. */
  oldestOpenAgeMs: number | null;
  medianFirstReplyMs: number | null;
  medianResolutionMs: number | null;
  /** Share of the threads in their PRs that got a dev reply, 0..100. */
  handledPct: number;
  handledCount: number;
  /** Threads the engineer commented in (any PR). */
  repliedThreads: number;
  /** Each number links to exactly the threads behind it. */
  drillDown: {
    all: ThreadFilters;
    open: ThreadFilters;
    openBySeverity: Record<string, ThreadFilters>;
    firstReply: ThreadFilters;
    resolution: ThreadFilters;
    handled: ThreadFilters;
    replied: ThreadFilters;
  };
}

/** One row per engineer: PR authors plus devs who replied. Open = inline, unresolved, findings only. */
export function buildDevTracking(rows: ThreadRow[], filters: ThreadFilters = {}, now: Date = new Date()): DevTrackingRow[] {
  const base: ThreadFilters = { ...filters, findingsOnly: true };
  const scoped = applyFilters(rows, base);
  const logins = new Set<string>();
  // Logins stored as other_bot on any comment (machine users an admin listed, GitLab reserved names) are not engineers
  // even when they open the pull request.
  const bots = new Set<string>();
  for (const r of rows) for (const c of r.comments) if (c.role === 'other_bot') bots.add(c.author);
  const isBot = (login: string) => bots.has(login) || classifyAuthor(login, 'User') !== 'dev' || isGitlabReservedBot(login);
  for (const r of scoped) {
    // The author of a pull_request thread is the tool's bot, not an engineer.
    if (r.pr?.author && r.thread.kind !== 'pull_request' && !isBot(r.pr.author)) logins.add(r.pr.author);
    for (const c of r.comments) if (c.role === 'dev' && !c.deleted) logins.add(c.author);
  }
  const out = [...logins].map((login): DevTrackingRow => {
    const own = scoped.filter((r) => r.pr?.author === login && r.thread.kind !== 'pull_request');
    const openBySeverity: Record<string, number> = {};
    const replies: number[] = [];
    const resolutions: number[] = [];
    let openTotal = 0;
    let oldest: number | null = null;
    let handled = 0;
    for (const r of own) {
      const t = r.thread;
      if (isResolvable(t) && !t.resolved) {
        openTotal++;
        openBySeverity[t.severity] = (openBySeverity[t.severity] ?? 0) + 1;
        const age = ms(t.createdAt, now.toISOString());
        if (age !== null && (oldest === null || age > oldest)) oldest = age;
      }
      if (t.firstDevReplyAt) {
        handled++;
        const d = ms(t.createdAt, t.firstDevReplyAt);
        if (d !== null) replies.push(d);
      }
      if (isResolvable(t) && t.resolved) {
        const d = ms(t.createdAt, t.resolvedAt);
        if (d !== null) resolutions.push(d);
      }
    }
    const mine: ThreadFilters = { ...base, prAuthor: login };
    const open: ThreadFilters = { ...mine, resolved: false };
    const replied: ThreadFilters = { ...base, devResponder: login };
    return {
      login,
      threads: own.length,
      openBySeverity,
      openTotal,
      oldestOpenAgeMs: oldest,
      medianFirstReplyMs: median(replies),
      medianResolutionMs: median(resolutions),
      handledPct: pct(handled, own.length),
      handledCount: handled,
      repliedThreads: applyFilters(scoped, { devResponder: login }).length,
      drillDown: {
        all: mine,
        open,
        openBySeverity: Object.fromEntries(Object.keys(openBySeverity).map((s) => [s, { ...open, severity: s as ThreadFilters['severity'] }])),
        firstReply: { ...mine, hasDevReply: true },
        resolution: { ...mine, resolved: true },
        handled: { ...mine, hasDevReply: true },
        replied,
      },
    };
  });
  return sortDevTracking(out, 'openTotal', 'desc');
}

export type DevTrackingSortKey =
  | 'login'
  | 'threads'
  | 'openTotal'
  | 'oldestOpenAgeMs'
  | 'medianFirstReplyMs'
  | 'medianResolutionMs'
  | 'handledPct';

/** Stable sort; null values always go last. */
export function sortDevTracking(rows: DevTrackingRow[], key: DevTrackingSortKey, dir: 'asc' | 'desc'): DevTrackingRow[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a[key];
    const y = b[key];
    if (x === null && y === null) return a.login.localeCompare(b.login);
    if (x === null) return 1;
    if (y === null) return -1;
    const c = typeof x === 'string' ? x.localeCompare(y as string) : (x as number) - (y as number);
    return c * sign || a.login.localeCompare(b.login);
  });
}
