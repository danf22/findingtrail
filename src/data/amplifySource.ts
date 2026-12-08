import type { MetricsSnapshot, RowComment, RowPullRequest, RowThread, ThreadRow } from '@aikido-insights/domain';
import { createDataSource } from './createDataSource';
import type { DataSource } from './types';
interface ListResult<T> {
  data: T[];
  nextToken?: string | null;
  errors?: unknown[] | null;
}
interface GetResult<T> {
  data: T | null;
  errors?: unknown[] | null;
}
interface ListArgs {
  limit?: number;
  nextToken?: string | null;
}
/** Subconjunto del cliente `generateClient<Schema>()` que usa la app; permite inyectar uno simulado. */
export interface AmplifyClientLike {
  models: {
    Thread: { list(a?: ListArgs): Promise<ListResult<Rec>>; get(k: { id: string }): Promise<GetResult<Rec>> };
    PullRequest: { list(a?: ListArgs): Promise<ListResult<Rec>>; get(k: { id: string }): Promise<GetResult<Rec>> };
    Comment: {
      list(a?: ListArgs): Promise<ListResult<Rec>>;
      listCommentByThreadIdAndCreatedAt(
        k: { threadId: string },
        a?: ListArgs,
      ): Promise<ListResult<Rec>>;
    };
    MetricsSnapshot: { list(a?: ListArgs): Promise<ListResult<Rec>> };
    AppConfig: { get(k: { id: string }): Promise<GetResult<Rec>> };
  };
  queries: {
    exportCsv(args: { filters: string }): Promise<{ data?: string | null; errors?: unknown[] | null }>;
  };
}
type Rec = Record<string, unknown>;
const PAGE = 1000;
async function listAll(fn: (a: ListArgs) => Promise<ListResult<Rec>>): Promise<Rec[]> {
  const out: Rec[] = [];
  let nextToken: string | null | undefined;
  do {
    const res = await fn({ limit: PAGE, nextToken });
    if (res.errors?.length) throw new Error('No se pudieron cargar los datos.');
    out.push(...res.data);
    nextToken = res.nextToken;
  } while (nextToken);
  return out;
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
  const resolved = r.resolvedState ? r.resolvedState === 'resuelto' : r.resolved === true;
  return {
    id: str(r.id),
    repo: str(r.repo),
    prNumber: Number(r.prNumber ?? 0),
    kind: r.kind === 'conversacion' ? 'conversacion' : 'inline',
    path: strOrNull(r.path),
    line: numOrNull(r.line),
    findingType: str(r.findingType, 'desconocido'),
    severity: str(r.severity, 'desconocido') as RowThread['severity'],
    resolved,
    resolvedBy: strOrNull(r.resolvedBy),
    resolvedByKind: (strOrNull(r.resolvedByKind) as RowThread['resolvedByKind']) ?? null,
    outdated: r.outdated === true,
    firstDevReplyAt: strOrNull(r.firstDevReplyAt),
    resolvedAt: strOrNull(r.resolvedAt),
    createdAt: str(r.createdAt),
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
    createdAt: str(r.createdAt),
    mergedAt: strOrNull(r.mergedAt),
    closedAt: strOrNull(r.closedAt),
    mergedWithOpenFinding: r.mergedWithOpenFinding === true,
  };
}
export function mapComment(r: Rec): RowComment {
  return {
    githubId: Number(r.githubId),
    author: str(r.author),
    role: str(r.role, 'otro_bot') as RowComment['role'],
    body: str(r.body),
    createdAt: str(r.createdAt),
    deleted: r.deleted === true,
    url: str(r.url),
  };
}
export function mapSnapshot(r: Rec): MetricsSnapshot {
  return {
    repo: str(r.repo),
    weekKey: str(r.weekKey),
    countsByType: json(r.countsByType, {}),
    countsBySeverity: json(r.countsBySeverity, {}),
    threadsTotal: Object.values(json<Record<string, number>>(r.countsBySeverity, {})).reduce((a, b) => a + b, 0),
    threadsWithReply: Number(r.threadsWithReply ?? 0),
    threadsResolved: Number(r.threadsResolved ?? 0),
    replyDurations: json(r.replyDurations, []),
    resolutionDurations: json(r.resolutionDurations, []),
  };
}
const byCreated = (a: RowComment, b: RowComment) => a.createdAt.localeCompare(b.createdAt) || a.githubId - b.githubId;
const prKey = (repo: string, n: number) => `${repo}#${n}`;
/** Origen respaldado por Amplify Data. No se ha probado contra un backend real (sin credenciales). */
export function createAmplifySource(client: AmplifyClientLike): DataSource {
  const m = client.models;
  return createDataSource({
    mode: 'amplify',
    async loadRows() {
      const [threads, prs, comments] = await Promise.all([
        listAll((a) => m.Thread.list(a)),
        listAll((a) => m.PullRequest.list(a)),
        listAll((a) => m.Comment.list(a)),
      ]);
      const prMap = new Map(prs.map(mapPullRequest).map((p) => [prKey(p.repo, p.number), p]));
      const byThread = new Map<string, RowComment[]>();
      for (const c of comments) {
        const id = str(c.threadId);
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
      return (await listAll((a) => m.MetricsSnapshot.list(a))).map(mapSnapshot);
    },
    async loadAppConfig() {
      const res = await m.AppConfig.get({ id: 'singleton' });
      return { demoMode: res.data?.demoMode === true };
    },
    async exportCsv(filters) {
      const res = await client.queries.exportCsv({ filters: JSON.stringify(filters) });
      if (res.errors?.length || !res.data) throw new Error('No se pudo generar la exportación.');
      const parsed = JSON.parse(res.data) as { url?: unknown; expiresInSeconds?: unknown };
      if (typeof parsed.url !== 'string') throw new Error('Respuesta de exportación inválida.');
      return { kind: 'url', url: parsed.url, expiresInSeconds: Number(parsed.expiresInSeconds ?? 300) };
    },
    async loadThread(id) {
      const res = await m.Thread.get({ id });
      if (!res.data) return null;
      const thread = mapThread(res.data);
      const [prRes, comments] = await Promise.all([
        m.PullRequest.get({ id: prKey(thread.repo, thread.prNumber) }),
        listAll((a) => m.Comment.listCommentByThreadIdAndCreatedAt({ threadId: id }, a)),
      ]);
      return {
        thread,
        pr: prRes.data ? mapPullRequest(prRes.data) : null,
        comments: comments.map(mapComment).sort(byCreated),
      } satisfies ThreadRow;
    },
  });
}
