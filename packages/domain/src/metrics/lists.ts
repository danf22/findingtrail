import { applyFilters } from '../query/filters';
import type { ThreadFilters, ThreadRow } from '../query/types';
import { REPLY_LABELS } from '../ai/types';
import type { Bucket } from './aggregate';
const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4, unknown: 5 };
export interface BacklogList {
  count: number;
  drillDown: ThreadFilters;
  /** Oldest first; for equal age, most severe first. */
  items: ThreadRow[];
}
/** Open threads without a dev reply. */
export function buildBacklog(rows: ThreadRow[], base: ThreadFilters = {}, limit = 10): BacklogList {
  const drillDown: ThreadFilters = { ...base, findingsOnly: true, resolved: false, hasDevReply: false };
  const all = applyFilters(rows, drillDown).sort(
    (a, b) =>
      a.thread.createdAt.localeCompare(b.thread.createdAt) ||
      (SEVERITY_RANK[a.thread.severity] ?? 9) - (SEVERITY_RANK[b.thread.severity] ?? 9),
  );
  return { count: all.length, drillDown, items: all.slice(0, limit) };
}
export interface MergedOpenPr {
  repo: string;
  number: number;
  title: string;
  url: string;
  openThreads: number;
  drillDown: ThreadFilters;
}
export interface MergedOpenList {
  /** Open threads in merged PRs with an open finding. */
  count: number;
  drillDown: ThreadFilters;
  prs: MergedOpenPr[];
}
export function buildMergedWithOpenFinding(rows: ThreadRow[], base: ThreadFilters = {}): MergedOpenList {
  const drillDown: ThreadFilters = { ...base, findingsOnly: true, mergedWithOpenFinding: true };
  const matched = applyFilters(rows, drillDown);
  const byPr = new Map<string, MergedOpenPr>();
  for (const r of matched) {
    const key = `${r.thread.repo}#${r.thread.prNumber}`;
    const cur = byPr.get(key);
    if (cur) cur.openThreads++;
    else {
      byPr.set(key, {
        repo: r.thread.repo,
        number: r.thread.prNumber,
        title: r.pr?.title ?? key,
        url: r.pr?.url ?? '',
        openThreads: 1,
        drillDown: { ...drillDown, repo: r.thread.repo, pr: r.thread.prNumber },
      });
    }
  }
  const prs = [...byPr.values()].sort((a, b) => b.openThreads - a.openThreads || a.number - b.number);
  return { count: matched.length, drillDown, prs };
}
/** Devs with the most threads they replied in. */
export function topDevs(rows: ThreadRow[], base: ThreadFilters = {}, limit = 5): Bucket[] {
  const counts = new Map<string, number>();
  for (const r of applyFilters(rows, base)) {
    const devs = new Set(r.comments.filter((c) => c.role === 'dev' && !c.deleted).map((c) => c.author));
    for (const d of devs) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count, drillDown: { ...base, devResponder: key } }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, limit);
}
/** Repos with the most open threads. */
export function topRepos(rows: ThreadRow[], base: ThreadFilters = {}, limit = 5): Bucket[] {
  const counts = new Map<string, number>();
  for (const r of applyFilters(rows, { ...base, findingsOnly: true, resolved: false })) {
    counts.set(r.thread.repo, (counts.get(r.thread.repo) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count, drillDown: { ...base, findingsOnly: true, repo: key, resolved: false } }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, limit);
}
/**
 * What developers answered: findings whose reply has a label (AI or admin), counted per label in the fixed label
 * order. Labels without threads are left out; each bucket drills down to the threads behind it.
 */
export function replyOutcomes(rows: ThreadRow[], base: ThreadFilters = {}): Bucket[] {
  const counts = new Map<string, number>();
  for (const r of applyFilters(rows, { ...base, findingsOnly: true })) {
    const label = r.classification?.label;
    if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return REPLY_LABELS.filter((l) => counts.has(l)).map((l) => ({
    key: l,
    count: counts.get(l)!,
    drillDown: { ...base, findingsOnly: true, classification: l },
  }));
}
