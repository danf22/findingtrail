import { isParserRules, resolveTools } from '@aikido-insights/domain';
import type { MetricsSnapshot, RowComment, RowPullRequest, RowThread, ThreadRow } from '@aikido-insights/domain';
import { createDataSource } from './createDataSource';
import { isExpiredSessionError, notifySessionExpired } from './sessionExpired';
import type { AdminApi, DataSource, RepoSetting, SyncRunInfo } from './types';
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
  from(table: string): { select(columns: string): QueryLike; update(values: Rec): QueryLike };
  rpc(fn: string, args?: Rec): PromiseLike<Result<unknown>>;
}
/** Where the admin UI reaches the github-sync Lambda. */
export interface SyncEndpoint {
  /** Function URL (build-time `VITE_GITHUB_SYNC_URL`); empty when none was deployed. */
  url: string;
  /** The signed-in user's access token, or null without a session. */
  getToken(): Promise<string | null>;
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
    tool: str(r.tool, 'aikido'),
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
    countsByTool: {},
    threadsTotal: Object.values(bySeverity).reduce((a, b) => a + b, 0),
    threadsWithReply: Number(r.threads_with_reply ?? 0),
    // Stored snapshots carry no conversation/inline split; none are written today, so all threads count.
    threadsResolvable: Object.values(bySeverity).reduce((a, b) => a + b, 0),
    threadsResolved: Number(r.threads_resolved ?? 0),
    replyDurations: json(r.reply_durations, []),
    resolutionDurations: json(r.resolution_durations, []),
  };
}
export function mapRepoSetting(r: Rec): RepoSetting {
  return {
    fullName: str(r.full_name),
    source: r.source === 'demo' ? 'demo' : 'github',
    external: r.external === true,
    archived: r.archived === true,
    included: r.included === true,
    accessState: r.access_state === 'no_access' ? 'no_access' : 'ok',
    lastSyncAt: strOrNull(r.last_sync_at) ?? strOrNull(r.last_sync_ok_at),
    syncState: (strOrNull(r.sync_state) as RepoSetting['syncState']) ?? null,
    lastError: strOrNull(r.last_error),
  };
}
const byCreated = (a: RowComment, b: RowComment) => a.createdAt.localeCompare(b.createdAt) || a.githubId - b.githubId;
const prKey = (repo: string, n: number) => `${repo}#${n}`;
const SAVE_ERROR = 'Could not save the change.';
const SYNC_ERROR = 'GitHub request failed. Try again.';
const NOT_CONFIGURED = 'GitHub sync is not configured for this deployment.';

async function updateRow(client: BackendClientLike, table: string, values: Rec, column: string, key: string) {
  const { error } = await client.from(table).update(values).eq(column, key);
  if (isExpiredSessionError(error)) notifySessionExpired();
  if (error) throw new Error(SAVE_ERROR);
}

/** Admin actions: reads and updates over PostgREST (RLS enforces admin), GitHub operations over the Lambda. */
function createAdminApi(client: BackendClientLike, sync: SyncEndpoint): AdminApi {
  /** Never reads or surfaces the response body: only a generic message leaves this function. */
  async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown, messages: Record<number, string> = {}): Promise<T> {
    if (!sync.url) throw new Error(NOT_CONFIGURED);
    const token = await sync.getToken();
    if (!token) {
      notifySessionExpired();
      throw new Error(SYNC_ERROR);
    }
    let res: Response;
    try {
      res = await fetch(`${sync.url.replace(/\/$/, '')}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new Error(SYNC_ERROR);
    }
    // A 401 from the sync function means it could not verify the session with the backend.
    // It must not end the app session: the Data API alone decides when the session expired.
    if (res.status === 401) throw new Error(SYNC_ERROR);
    if (messages[res.status]) throw new Error(messages[res.status]);
    if (res.status === 403) throw new Error('Only admins can do this.');
    if (!res.ok) throw new Error(SYNC_ERROR);
    try {
      return (await res.json()) as T;
    } catch {
      throw new Error(SYNC_ERROR);
    }
  }
  const config = async () => {
    const { data, error } = await client.from('app_config').select('*').eq('id', 'singleton').range(0, 0);
    if (error || !data) loadFailed(error);
    return data[0] ?? {};
  };
  return {
    async listRepoSettings() {
      return (await listAll(client, 'repos', ['full_name'])).map(mapRepoSetting);
    },
    setRepoIncluded: (fullName, included) => updateRow(client, 'repos', { included }, 'full_name', fullName),
    async getGithubStatus() {
      if (!sync.url) return { configured: false, connected: false, installations: [] };
      const r = await call<{ connected?: boolean; installations?: Rec[] }>('GET', '/connect/status');
      return {
        configured: true,
        connected: r.connected === true,
        installations: (r.installations ?? []).map((i) => ({
          installationId: Number(i.installationId),
          account: strOrNull(i.account),
          repositorySelection: strOrNull(i.repositorySelection),
          suspended: i.suspended === true,
        })),
      };
    },
    async startGithubConnect() {
      const { url } = await call<{ url?: unknown }>('POST', '/connect/start', {});
      if (typeof url !== 'string' || !url.startsWith('https://github.com/')) throw new Error(SYNC_ERROR);
      return url;
    },
    async completeGithubConnect(installationId, state) {
      const r = await call<{ account?: unknown; repositories?: unknown }>('POST', '/connect/complete', { installationId, state });
      return { account: strOrNull(r.account), repositories: Number(r.repositories ?? 0) };
    },
    async addPublicRepo(repo) {
      const r = await call<{ fullName?: unknown }>('POST', '/repos/public', { repo }, {
        400: 'Enter the repository as owner/repo.',
        404: 'That repository was not found on GitHub.',
        409: 'That repository is already in the list.',
        412: 'Connect GitHub first.',
        422: 'Only public repositories can be added.',
      });
      if (typeof r.fullName !== 'string') throw new Error(SYNC_ERROR);
      return r.fullName;
    },
    async removePublicRepo(repo) {
      await call('POST', '/repos/public/remove', { repo });
    },
    async syncRepos() {
      const r = await call<{ accessible?: number; added?: number; lost?: number }>('POST', '/repos/sync', {});
      return { accessible: Number(r.accessible ?? 0), added: Number(r.added ?? 0), lost: Number(r.lost ?? 0) };
    },
    async startBackfill(repos) {
      const r = await call<{ status?: string; remaining?: unknown }>('POST', '/sync/backfill', repos ? { repos } : {});
      return {
        status: r.status === 'partial' ? 'partial' : 'ok',
        remaining: Array.isArray(r.remaining) ? r.remaining.filter((x): x is string => typeof x === 'string') : [],
      };
    },
    async getAdminSettings() {
      const c = await config();
      return {
        tools: resolveTools(c.tools, strOrNull(c.bot_pattern), isParserRules(c.parser_rules) ? c.parser_rules : null),
        demoMode: c.demo_mode === true,
      };
    },
    setTools: (tools) => updateRow(client, 'app_config', { tools }, 'id', 'singleton'),
    setDemoMode: (on) => updateRow(client, 'app_config', { demo_mode: on }, 'id', 'singleton'),
    async listSyncRuns() {
      const { data, error } = await client.from('sync_runs').select('*').order('started_at', { ascending: false }).range(0, 49);
      if (error || !data) loadFailed(error);
      return data.map(
        (r): SyncRunInfo => ({ id: str(r.id), type: str(r.type), repo: str(r.repo), startedAt: str(r.started_at), status: strOrNull(r.status) }),
      );
    },
  };
}

/** Source backed by the Amplify backend data API (PostgREST). Not tested against a deployed backend. */
export function createBackendSource(client: BackendClientLike, sync?: SyncEndpoint): DataSource {
  return createDataSource({
    mode: 'amplify',
    admin: createAdminApi(client, sync ?? { url: '', getToken: async () => null }),
    async loadRepoSources() {
      return (await listAll(client, 'repos', ['full_name'])).map((r) => ({ fullName: str(r.full_name), source: str(r.source, 'github') }));
    },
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
