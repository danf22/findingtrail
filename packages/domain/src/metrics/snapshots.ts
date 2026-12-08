import type { RowPullRequest, RowThread } from '../query/types';
import { isoWeekKey } from './weeks';
export interface MetricsSnapshot {
  repo: string;
  weekKey: string;
  countsByType: Record<string, number>;
  countsBySeverity: Record<string, number>;
  threadsTotal: number;
  threadsWithReply: number;
  threadsResolved: number;
  /** Milisegundos desde el primer comentario hasta la primera respuesta de un dev. */
  replyDurations: number[];
  /** Milisegundos desde el primer comentario hasta la resolución. */
  resolutionDurations: number[];
}
/** Un snapshot por repo y semana ISO de creación del hilo. `prs` queda para futuras métricas por PR. */
export function buildSnapshots(threads: RowThread[], _prs: RowPullRequest[] = []): MetricsSnapshot[] {
  const map = new Map<string, MetricsSnapshot>();
  for (const t of threads) {
    const weekKey = isoWeekKey(t.createdAt);
    const key = `${t.repo}|${weekKey}`;
    let s = map.get(key);
    if (!s) {
      s = {
        repo: t.repo,
        weekKey,
        countsByType: {},
        countsBySeverity: {},
        threadsTotal: 0,
        threadsWithReply: 0,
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
    if (t.firstDevReplyAt) {
      s.threadsWithReply++;
      s.replyDurations.push(Date.parse(t.firstDevReplyAt) - created);
    }
    if (t.resolved) {
      s.threadsResolved++;
      if (t.resolvedAt) s.resolutionDurations.push(Date.parse(t.resolvedAt) - created);
    }
  }
  return [...map.values()].sort((a, b) => (a.weekKey + a.repo).localeCompare(b.weekKey + b.repo));
}
