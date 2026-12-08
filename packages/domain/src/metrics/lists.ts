import { applyFilters } from '../query/filters';
import type { ThreadFilters, ThreadRow } from '../query/types';
import type { Bucket } from './aggregate';
const SEVERITY_RANK: Record<string, number> = { critica: 0, alta: 1, media: 2, baja: 3, desconocido: 4 };
export interface BacklogList {
  count: number;
  drillDown: ThreadFilters;
  /** Más antiguos primero; a igual antigüedad, más severos primero. */
  items: ThreadRow[];
}
/** Hilos abiertos sin respuesta de un dev. */
export function buildBacklog(rows: ThreadRow[], base: ThreadFilters = {}, limit = 10): BacklogList {
  const drillDown: ThreadFilters = { ...base, resolved: false, hasDevReply: false };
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
  /** Hilos abiertos en PRs mergeados con hallazgo abierto. */
  count: number;
  drillDown: ThreadFilters;
  prs: MergedOpenPr[];
}
export function buildMergedWithOpenFinding(rows: ThreadRow[], base: ThreadFilters = {}): MergedOpenList {
  const drillDown: ThreadFilters = { ...base, mergedWithOpenFinding: true };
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
/** Devs con más hilos en los que respondieron. */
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
/** Repos con más hilos abiertos. */
export function topRepos(rows: ThreadRow[], base: ThreadFilters = {}, limit = 5): Bucket[] {
  const counts = new Map<string, number>();
  for (const r of applyFilters(rows, { ...base, resolved: false })) {
    counts.set(r.thread.repo, (counts.get(r.thread.repo) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count, drillDown: { ...base, repo: key, resolved: false } }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, limit);
}
