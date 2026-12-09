import { isResolvable, type RowPullRequest, type RowThread } from '../query/types';
import { NON_FINDING_TYPES } from '../parser';
import { isoWeekKey } from './weeks';
export interface MetricsSnapshot {
  repo: string;
  weekKey: string;
  countsByType: Record<string, number>;
  countsBySeverity: Record<string, number>;
  /** Threads per scanner tool id. */
  countsByTool: Record<string, number>;
  threadsTotal: number;
  threadsWithReply: number;
  /** Threads that can be resolved (inline); the denominator of the resolved percentage. */
  threadsResolvable: number;
  threadsResolved: number;
  /** Milliseconds from the first comment to the first dev reply. */
  replyDurations: number[];
  /** Milliseconds from the first comment to resolution. */
  resolutionDurations: number[];
}
/** One snapshot per repo and ISO week of thread creation. `zen_update` threads are skipped: they are not security findings. `prs` is reserved for future per-PR metrics. */
export function buildSnapshots(threads: RowThread[], _prs: RowPullRequest[] = []): MetricsSnapshot[] {
  const map = new Map<string, MetricsSnapshot>();
  for (const t of threads) {
    if (NON_FINDING_TYPES.includes(t.findingType)) continue;
    const weekKey = isoWeekKey(t.createdAt);
    const key = `${t.repo}|${weekKey}`;
    let s = map.get(key);
    if (!s) {
      s = {
        repo: t.repo,
        weekKey,
        countsByType: {},
        countsBySeverity: {},
        countsByTool: {},
        threadsTotal: 0,
        threadsWithReply: 0,
        threadsResolvable: 0,
        threadsResolved: 0,
        replyDurations: [],
        resolutionDurations: [],
      };
      map.set(key, s);
    }
    const created = Date.parse(t.createdAt);
    s.threadsTotal++;
    s.countsByType[t.findingType] = (s.countsByType[t.findingType] ?? 0) + 1;
    s.countsBySeverity[t.severity] = (s.countsBySeverity[t.severity] ?? 0) + 1;
    s.countsByTool[t.tool] = (s.countsByTool[t.tool] ?? 0) + 1;
    if (t.firstDevReplyAt) {
      s.threadsWithReply++;
      s.replyDurations.push(Date.parse(t.firstDevReplyAt) - created);
    }
    if (isResolvable(t)) s.threadsResolvable++;
    if (isResolvable(t) && t.resolved) {
      s.threadsResolved++;
      if (t.resolvedAt) s.resolutionDurations.push(Date.parse(t.resolvedAt) - created);
    }
  }
  return [...map.values()].sort((a, b) => (a.weekKey + a.repo).localeCompare(b.weekKey + b.repo));
}
