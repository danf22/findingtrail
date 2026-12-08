import type { MetricsSnapshot, RowComment, RowPullRequest, RowThread, ThreadRow } from '@aikido-insights/domain';
import { createDataSource } from './createDataSource';
import { isExpiredSessionError, notifySessionExpired } from './sessionExpired';
import type { DataSource } from './types';
type Rec = Record<string, unknown>;
interface Result<T> {
  data: T | null;
  error: unknown;
}
/** Chainable PostgREST query; awaiting it yields `{ data, error }`. */
export interface QueryLike extends PromiseLike<Result<Rec[]>> {
  eq(column: string, value: string | number): QueryLike;
  order(column: string, opts?: { ascending?: boolean }): QueryLike;
  range(from: number, to: number): QueryLike;
}
/** Subset of the `createClient()` client from @aws-amplifygen3/backend-client-js used by the app; allows injecting a fake. */
export interface BackendClientLike {
  from(table: string): { select(columns: string): QueryLike };
  rpc(fn: string, args?: Rec): PromiseLike<Result<unknown>>;
}
const PAGE = 1000;
const LOAD_ERROR = 'Could not load data.';
/** Throws the generic load error; a 401 also tells the auth layer to return to the sign-in screen. */
function loadFailed(error: unknown): never {
  if (isExpiredSessionError(error)) notifySessionExpired();
  throw new Error(LOAD_ERROR);
}
/** Reads every row of a table in blocks of PAGE (PostgREST caps each response) until a short block arrives. */
async function listAll(
  client: BackendClientLike,
  table: string,
  orderBy: string[],
  filter?: (q: QueryLike) => QueryLike,
): Promise<Rec[]> {
  const out: Rec[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = client.from(table).select('*');
    if (filter) q = filter(q);
    for (const col of orderBy) q = q.order(col);
    const { data, error } = await q.range(from, from + PAGE - 1);
    if (error || !data) loadFailed(error);
    out.push(...data);
    if (data.length < PAGE) return out;
  }
}
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' ? v : null);
function json<T>(v: unknown, fallback: T): T {
  if (typeof v === 'string') {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return v === null || v === undefined ? fallback : (v as T);
}
export function mapThread(r: Rec): RowThread {
  return {
    id: str(r.id),
    repo: str(r.repo),
    prNumber: Number(r.pr_number ?? 0),
    kind: r.kind === 'conversation' ? 'conversation' : 'inline',
    path: strOrNull(r.path),
    line: numOrNull(r.line),
    findingType: str(r.finding_type, 'unknown'),
    severity: str(r.severity, 'unknown') as RowThread['severity'],
    resolved: r.resolved === true,
    resolvedBy: strOrNull(r.resolved_by),
    resolvedByKind: (strOrNull(r.resolved_by_kind) as RowThread['resolvedByKind']) ?? null,
    outdated: r.outdated === true,
    firstDevReplyAt: strOrNull(r.first_dev_reply_at),
    resolvedAt: strOrNull(r.resolved_at),
    createdAt: str(r.created_at),
  };
}
export function mapPullRequest(r: Rec): RowPullRequest {
  return {
    repo: str(r.repo),
    number: Number(r.number ?? 0),
    title: str(r.title),
    author: str(r.author),
    state: str(r.state, 'open') as RowPullRequest['state'],
    url: str(r.url),
    createdAt: str(r.created_at),
    mergedAt: strOrNull(r.merged_at),
    closedAt: strOrNull(r.closed_at),
    mergedWithOpenFinding: r.merged_with_open_finding === true,
  };
}
export function mapComment(r: Rec): RowComment {
  return {
    githubId: Number(r.github_id),
    author: str(r.author),
    role: str(r.role, 'other_bot') as RowComment['role'],
    body: str(r.body),
    createdAt: str(r.created_at),
    deleted: r.deleted === true,
    url: str(r.url),
  };
}
export function mapSnapshot(r: Rec): MetricsSnapshot {
  const bySeverity = json<Record<string, number>>(r.counts_by_severity, {});
  return {
    repo: str(r.repo),
    weekKey: str(r.week_key),
    countsByType: json(r.counts_by_type, {}),
    countsBySeverity: bySeverity,
    threadsTotal: Object.values(bySeverity).reduce((a, b) => a + b, 0),
    threadsWithReply: Number(r.threads_with_reply ?? 0),
    threadsResolved: Number(r.threads_resolved ?? 0),
    replyDurations: json(r.reply_durations, []),
    resolutionDurations: json(r.resolution_durations, []),
  };
}
const byCreated = (a: RowComment, b: RowComment) => a.createdAt.localeCompare(b.createdAt) || a.githubId - b.githubId;
const prKey = (repo: string, n: number) => `${repo}#${n}`;
/** Source backed by the Amplify backend data API (PostgREST). Not tested against a deployed backend. */
export function createBackendSource(client: BackendClientLike): DataSource {
  return createDataSource({
    mode: 'amplify',
    async loadRows() {
      const [threads, prs, comments] = await Promise.all([
        listAll(client, 'threads', ['id']),
        listAll(client, 'pull_requests', ['repo', 'number']),
        listAll(client, 'comments', ['github_id']),
      ]);
      const prMap = new Map(prs.map(mapPullRequest).map((p) => [prKey(p.repo, p.number), p]));
      const byThread = new Map<string, RowComment[]>();
      for (const c of comments) {
        const id = str(c.thread_id);
        const list = byThread.get(id) ?? [];
        list.push(mapComment(c));
        byThread.set(id, list);
      }
      return threads
        .map(mapThread)
        .map((thread) => ({
          thread,
          pr: prMap.get(prKey(thread.repo, thread.prNumber)) ?? null,
          comments: (byThread.get(thread.id) ?? []).sort(byCreated),
        }))
        .sort((a, b) => b.thread.createdAt.localeCompare(a.thread.createdAt) || a.thread.id.localeCompare(b.thread.id));
    },
    async loadSnapshots() {
      return (await listAll(client, 'metrics_snapshots', ['repo', 'week_key'])).map(mapSnapshot);
    },
    async loadAppConfig() {
      const { data, error } = await client.from('app_config').select('*').eq('id', 'singleton').range(0, 0);
      if (error || !data) loadFailed(error);
      return { demoMode: data[0]?.demo_mode === true };
    },
    async auditExport(filters) {
      const { error } = await client.rpc('log_export', { filters });
      if (isExpiredSessionError(error)) notifySessionExpired();
      if (error) throw new Error('Could not record the export. No file was generated.');
    },
    async loadThread(id) {
      const { data, error } = await client.from('threads').select('*').eq('id', id).range(0, 0);
      if (error || !data) loadFailed(error);
      if (!data[0]) return null;
      const thread = mapThread(data[0]);
      const [pr, comments] = await Promise.all([
        client.from('pull_requests').select('*').eq('repo', thread.repo).eq('number', thread.prNumber).range(0, 0),
        listAll(client, 'comments', ['created_at', 'github_id'], (q) => q.eq('thread_id', id)),
      ]);
      if (pr.error || !pr.data) loadFailed(pr.error);
      return {
        thread,
        pr: pr.data[0] ? mapPullRequest(pr.data[0]) : null,
        comments: comments.map(mapComment).sort(byCreated),
      } satisfies ThreadRow;
    },
  });
}
