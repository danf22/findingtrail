import {
  clampMaxTokens,
  DEFAULT_CHAT_DAILY_LIMIT,
  DEFAULT_CHAT_GLOBAL_DAILY_LIMIT,
  MAX_CHAT_DAILY_LIMIT,
  MAX_CHAT_GLOBAL_DAILY_LIMIT,
  MIN_CHAT_DAILY_LIMIT,
  MIN_CHAT_GLOBAL_DAILY_LIMIT,
  isParserRules,
  mapClassification,
  mapComment,
  mapPullRequest,
  mapThread,
  resolveCostSettings,
  resolveModelId,
  resolveTools,
  checkGitlabScannerAccounts,
  checkNonDeveloperAccounts,
  gitlabScannerAccountsOrEmpty,
  nonDeveloperAccountsOrEmpty,
} from '@findingtrail/domain';
import type { InsightsReport, InsightsRun, MetricsSnapshot, ReplyClassification, RowComment, ThreadRow } from '@findingtrail/domain';

export { mapThread, mapPullRequest, mapComment };
import { createChatApi } from './chatClient';
import { createDashboardsApi } from './dashboardsClient';
import { createDataSource } from './createDataSource';
import { isExpiredSessionError, notifySessionExpired } from './sessionExpired';
import type { AdminApi, AiSettings, DataSource, GuardrailInfo, RepoSetting, SlackStatus, SyncRunInfo } from './types';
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
  from(table: string): { select(columns: string): QueryLike; insert(values: Rec): QueryLike; update(values: Rec): QueryLike; delete(): QueryLike };
  rpc(fn: string, args?: Rec): PromiseLike<Result<unknown>>;
}
/** Where the admin UI reaches the github-sync Lambda. */
export interface SyncEndpoint {
  /** Function URL (build-time `VITE_GITHUB_SYNC_URL`); empty when none was deployed. */
  url: string;
  /** Function URL of the streaming chat Lambda (build-time `VITE_CHAT_URL`); empty or missing when none was deployed. */
  chatUrl?: string;
  /** The signed-in user's access token, or null without a session. */
  getToken(): Promise<string | null>;
  /** The signed-in user's id (marks which saved dashboards are the user's own); optional. */
  getUserId?(): Promise<string | null>;
}
const PAGE = 1000;
const LOAD_ERROR = 'Could not load data.';
/** Throws the generic load error; a 401 also tells the auth layer to return to the sign-in screen. */
function loadFailed(error: unknown): never {
  if (isExpiredSessionError(error)) notifySessionExpired();
  throw new Error(LOAD_ERROR);
}
/** Reads every row of a table in blocks of PAGE (PostgREST caps each response) until a short block arrives. */
/** Pages requested at once by `listAll`. */
const PARALLEL_PAGES = 4;
async function listAll(
  client: BackendClientLike,
  table: string,
  orderBy: string[],
  filter?: (q: QueryLike) => QueryLike,
): Promise<Rec[]> {
  const page = async (from: number): Promise<Rec[]> => {
    let q = client.from(table).select('*');
    if (filter) q = filter(q);
    for (const col of orderBy) q = q.order(col);
    const { data, error } = await q.range(from, from + PAGE - 1);
    if (error || !data) loadFailed(error);
    return data;
  };
  // Pages are read PARALLEL_PAGES at a time instead of one after another; the ordering keeps them stable. The
  // first short page is the end: pages after it come back empty.
  const out: Rec[] = [];
  for (let start = 0; ; start += PARALLEL_PAGES * PAGE) {
    const wave = await Promise.all(Array.from({ length: PARALLEL_PAGES }, (_, i) => page(start + i * PAGE)));
    for (const rows of wave) {
      out.push(...rows);
      if (rows.length < PAGE) return out;
    }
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
/** Fixed messages for the GitLab routes: the body of a failed call is never shown. */
const GITLAB_MESSAGES: Record<number, string> = {
  400: 'Check the GitLab address and the token: the token is 20 to 200 letters, digits, dots, dashes or underscores.',
  412: 'Connect GitLab first.',
  422: 'GitLab refused the token, or it can write (scope api). Use a token with only the read_api scope.',
  502: 'Could not reach that GitLab instance. Check the address.',
  503: 'GitLab is not set up for this deployment.',
};
/** Fixed messages for the Slack routes: the body of a failed call is never shown. */
const SLACK_MESSAGES: Record<number, string> = {
  400: 'That is not a Slack incoming webhook URL. It looks like https://hooks.slack.com' + '/services/T…/B…/…',
  412: 'Connect a Slack webhook first.',
  502: 'Slack did not accept the message. Check that the webhook is still active.',
  503: 'Slack notifications are not set up for this deployment.',
};
const slackStatus = (r: Rec): SlackStatus => ({ available: true, connected: r.configured === true, last4: strOrNull(r.last4), connectedAt: strOrNull(r.connectedAt) });
export function mapRepoSetting(r: Rec): RepoSetting {
  return {
    fullName: str(r.full_name),
    source: r.source === 'demo' ? 'demo' : r.source === 'gitlab' ? 'gitlab' : 'github',
    external: r.external === true,
    archived: r.archived === true,
    included: r.included === true,
    accessState: r.access_state === 'no_access' || r.access_state === 'not_public' ? r.access_state : 'ok',
    lastSyncAt: strOrNull(r.last_sync_at) ?? strOrNull(r.last_sync_ok_at),
    syncState: (strOrNull(r.sync_state) as RepoSetting['syncState']) ?? null,
    lastError: strOrNull(r.last_error),
    cursor: strOrNull(r.cursor),
  };
}
const RUN_KINDS = ['insights', 'classify', 'test'] as const;
const RUN_STATUSES = ['running', 'succeeded', 'partial', 'failed'] as const;
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const isObject = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Maps an `ai_runs` row. The report was validated when it was stored, so only its shape is checked here. */
export function mapAiRun(r: Rec): InsightsRun {
  const filters = json<Rec>(r.filters, {});
  const report = json<unknown>(r.report, null);
  const stats = json<unknown>(r.stats, {});
  return {
    id: str(r.id),
    kind: pick(r.kind, RUN_KINDS, 'insights'),
    trigger: r.trigger === 'schedule' ? 'schedule' : 'manual',
    modelId: str(r.model_id),
    status: pick(r.status, RUN_STATUSES, 'failed'),
    createdAt: str(r.created_at),
    finishedAt: strOrNull(r.finished_at),
    inputTokens: numOrNull(r.input_tokens),
    outputTokens: numOrNull(r.output_tokens),
    latencyMs: numOrNull(r.latency_ms),
    errorCode: strOrNull(r.error_code),
    filters: {
      ...(typeof filters.repo === 'string' ? { repo: filters.repo } : {}),
      ...(typeof filters.from === 'string' ? { from: filters.from } : {}),
      ...(typeof filters.to === 'string' ? { to: filters.to } : {}),
    },
    report: isObject(report) && Array.isArray(report.tools) ? (report as unknown as InsightsReport) : null,
    stats: isObject(stats) ? stats : {},
  };
}
const byCreated = (a: RowComment, b: RowComment) => a.createdAt.localeCompare(b.createdAt) || a.githubId - b.githubId;
const prKey = (repo: string, n: number) => `${repo}#${n}`;
const AI_MESSAGES: Record<number, string> = {
  409: 'An analysis is already running. Try again in a few minutes.',
  422: 'The Bedrock guardrail blocked this request. Check the blocked count in the runs table.',
  500: 'The AI run failed. Try again.',
  424: 'Model access is not enabled for this model. Enable it in the Amazon Bedrock console.',
  429: 'The model is busy. Try again shortly.',
  502: 'The model call failed. Try again.',
  503: 'AI analysis is not available in this deployment.',
};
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
    async getGitlabStatus() {
      if (!sync.url) return { configured: false, connected: false, host: null, account: null };
      const r = await call<Rec>('GET', '/gitlab/status');
      return { configured: r.configured === true, connected: r.connected === true, host: strOrNull(r.host), account: strOrNull(r.account) };
    },
    async connectGitlab(host, token) {
      const r = await call<Rec>('POST', '/gitlab/connect', { host, token }, GITLAB_MESSAGES);
      return { host: str(r.host), account: str(r.account) };
    },
    async syncGitlabProjects() {
      const r = await call<Rec>('POST', '/gitlab/projects/sync', {}, GITLAB_MESSAGES);
      return { accessible: Number(r.accessible ?? 0), added: Number(r.added ?? 0), lost: Number(r.lost ?? 0) };
    },
    async addGitlabProject(project) {
      const r = await call<Rec>('POST', '/gitlab/projects', { project }, { ...GITLAB_MESSAGES, 400: 'Enter a project path (group/project) or a project URL on the connected GitLab host.', 404: 'That project was not found, or the token cannot read it.', 409: 'A repository with that name is already listed.' });
      return str(r.fullName);
    },
    async getSlackStatus() {
      if (!sync.url) return { available: false, connected: false, last4: null, connectedAt: null };
      return slackStatus(await call<Rec>('GET', '/slack/status'));
    },
    async connectSlack(url) {
      return slackStatus(await call<Rec>('POST', '/slack/connect', { url }, SLACK_MESSAGES));
    },
    async testSlack() {
      await call<Rec>('POST', '/slack/test', {}, SLACK_MESSAGES);
    },
    async disconnectSlack() {
      await call<Rec>('POST', '/slack/disconnect', {}, SLACK_MESSAGES);
    },
    async getSlackSettings() {
      const c = await config();
      const hours = Number(c.slack_no_reply_hours);
      return {
        enabled: c.slack_enabled === true,
        newFinding: c.slack_rule_new_finding !== false,
        minSeverity: c.slack_min_severity === 'critical' ? 'critical' : 'high',
        mergedOpen: c.slack_rule_merged_open !== false,
        noReply: c.slack_rule_no_reply !== false,
        noReplyHours: Number.isFinite(hours) && hours >= 1 && hours <= 720 ? Math.round(hours) : 48,
      };
    },
    // Only the six columns granted to signed-in users; the connection timestamps are written by the sync function.
    setSlackSettings: (v) =>
      updateRow(
        client,
        'app_config',
        {
          slack_enabled: v.enabled,
          slack_rule_new_finding: v.newFinding,
          slack_min_severity: v.minSeverity === 'critical' ? 'critical' : 'high',
          slack_rule_merged_open: v.mergedOpen,
          slack_rule_no_reply: v.noReply,
          slack_no_reply_hours: Math.min(720, Math.max(1, Math.round(v.noReplyHours))),
        },
        'id',
        'singleton',
      ),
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
    async applyRoles(next) {
      const r = await call<Rec>('POST', '/rerole', next === undefined || next === null ? {} : { next });
      return {
        status: r.status === 'partial' ? 'partial' : 'ok',
        checked: Number(r.checked ?? 0),
        changed: Number(r.changed ?? 0),
        removed: Number(r.removed ?? 0),
        next: r.next ?? null,
      };
    },
    async getAdminSettings() {
      const c = await config();
      return {
        tools: resolveTools(c.tools, strOrNull(c.bot_pattern), isParserRules(c.parser_rules) ? c.parser_rules : null),
        demoMode: c.demo_mode === true,
        historyStart: strOrNull(c.history_start),
        gitlabAccounts: gitlabScannerAccountsOrEmpty(c.gitlab_scanner_accounts),
        nonDevelopers: nonDeveloperAccountsOrEmpty(c.non_developer_accounts),
      };
    },
    setTools: (tools) => updateRow(client, 'app_config', { tools }, 'id', 'singleton'),
    async setGitlabScannerAccounts(accounts) {
      const checked = checkGitlabScannerAccounts(accounts);
      if (!checked.ok) throw new Error('Invalid GitLab scanner accounts.');
      await updateRow(client, 'app_config', { gitlab_scanner_accounts: checked.accounts }, 'id', 'singleton');
    },
    async setNonDeveloperAccounts(accounts) {
      const checked = checkNonDeveloperAccounts(accounts);
      if (!checked.ok) throw new Error('Invalid accounts.');
      await updateRow(client, 'app_config', { non_developer_accounts: checked.accounts }, 'id', 'singleton');
    },
    setDemoMode: (on) => updateRow(client, 'app_config', { demo_mode: on }, 'id', 'singleton'),
    setCostSettings: (cost) =>
      updateRow(client, 'app_config', { cost_minutes_per_fp: cost.minutesPerFalsePositive, cost_hourly_rate: cost.hourlyRate, cost_currency: cost.currency }, 'id', 'singleton'),
    async getAiSettings(): Promise<AiSettings> {
      const c = await config();
      return {
        modelId: resolveModelId(c.ai_model_id),
        maxTokens: clampMaxTokens(c.ai_max_tokens),
        scheduleEnabled: c.ai_schedule_enabled === true,
      };
    },
    setAiSettings: (settings) =>
      updateRow(
        client,
        'app_config',
        { ai_model_id: settings.modelId, ai_max_tokens: settings.maxTokens, ai_schedule_enabled: settings.scheduleEnabled },
        'id',
        'singleton',
      ),
    async testModel(modelId) {
      const r = await call<Rec>('POST', '/ai/test', modelId ? { modelId } : {}, { ...AI_MESSAGES, 400: 'That model is not available.' });
      return {
        modelId: str(r.modelId),
        latencyMs: Number(r.latencyMs ?? 0),
        inputTokens: Number(r.inputTokens ?? 0),
        outputTokens: Number(r.outputTokens ?? 0),
      };
    },
    async generateInsights(scope) {
      const body = {
        ...(scope.repo ? { repo: scope.repo } : {}),
        ...(scope.from ? { from: scope.from } : {}),
        ...(scope.to ? { to: scope.to } : {}),
      };
      const r = await call<Rec>('POST', '/ai/insights', body, { ...AI_MESSAGES, 400: 'There is no data to analyze for this scope.' });
      return { status: r.status === 'partial' ? 'partial' : 'succeeded' };
    },
    async classifyReplies() {
      const r = await call<{ status?: unknown; stats?: Rec }>('POST', '/ai/classify', {}, { ...AI_MESSAGES, 400: 'There are no replies to classify.' });
      return {
        status: r.status === 'partial' ? 'partial' : 'ok',
        classified: Number(r.stats?.classified ?? 0),
        remaining: Number(r.stats?.remaining ?? 0),
        skipped: Number(r.stats?.skipped ?? 0),
        blocked: Array.isArray(r.stats?.blocked) ? r.stats.blocked.length : 0,
      };
    },
    async correctClassification(threadId, label) {
      const { error } = await client.rpc('correct_classification', { p_thread_id: threadId, p_label: label });
      if (isExpiredSessionError(error)) notifySessionExpired();
      if (error) throw new Error(SAVE_ERROR);
    },
    async getChatLimit() {
      const c = await config();
      const n = Number(c.chat_daily_limit);
      return Number.isInteger(n) && n >= MIN_CHAT_DAILY_LIMIT && n <= MAX_CHAT_DAILY_LIMIT ? n : DEFAULT_CHAT_DAILY_LIMIT;
    },
    setChatLimit: (limit) =>
      updateRow(client, 'app_config', { chat_daily_limit: Math.min(MAX_CHAT_DAILY_LIMIT, Math.max(MIN_CHAT_DAILY_LIMIT, Math.round(limit))) }, 'id', 'singleton'),
    async getChatGlobalLimit() {
      const c = await config();
      const n = Number(c.chat_global_daily_limit);
      return Number.isInteger(n) && n >= MIN_CHAT_GLOBAL_DAILY_LIMIT && n <= MAX_CHAT_GLOBAL_DAILY_LIMIT ? n : DEFAULT_CHAT_GLOBAL_DAILY_LIMIT;
    },
    setChatGlobalLimit: (limit) =>
      updateRow(client, 'app_config', { chat_global_daily_limit: Math.min(MAX_CHAT_GLOBAL_DAILY_LIMIT, Math.max(MIN_CHAT_GLOBAL_DAILY_LIMIT, Math.round(limit))) }, 'id', 'singleton'),
    async getGuardrail() {
      if (!sync.url) return null;
      const r = await call<Rec>('GET', '/ai/guardrail');
      if (!isObject(r) || typeof r.configured !== 'boolean') throw new Error(SYNC_ERROR);
      const info: GuardrailInfo = { configured: r.configured, id: '', version: '', tier: typeof r.tier === 'string' ? r.tier : '' };
      if (!r.configured) return info;
      if (typeof r.id !== 'string' || !r.id || typeof r.version !== 'string' || !/^[1-9]\d*$/.test(r.version)) throw new Error(SYNC_ERROR);
      return { ...info, id: r.id, version: r.version };
    },
    async getChatUsage() {
      const { data, error } = await client.rpc('chat_usage_admin');
      if (isExpiredSessionError(error)) notifySessionExpired();
      if (error || data === null || data === undefined) throw new Error(LOAD_ERROR);
      const v = json<unknown>(Array.isArray(data) ? data[0] : data, {});
      const r = isObject(v) ? v : {};
      return {
        messagesToday: Number(r.messages_today ?? 0),
        usersToday: Number(r.users_today ?? 0),
        inputTokens30d: Number(r.input_tokens_30d ?? 0),
        outputTokens30d: Number(r.output_tokens_30d ?? 0),
      };
    },
    async listSyncRuns() {
      const { data, error } = await client.from('sync_runs').select('*').order('started_at', { ascending: false }).range(0, 49);
      if (error || !data) loadFailed(error);
      return data.map(
        (r): SyncRunInfo => {
          const info: SyncRunInfo = { id: str(r.id), type: str(r.type), repo: str(r.repo), startedAt: str(r.started_at), status: strOrNull(r.status) };
          if (isObject(r.progress)) {
            const p = r.progress as Rec;
            const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
            const progress = { mergeRequests: count(p.mergeRequests), skippedEmpty: count(p.skippedEmpty), comments: count(p.comments) };
            if (Object.values(progress).some((v) => v !== undefined)) info.progress = progress;
          }
          return info;
        },
      );
    },
  };
}

/** Source backed by the Amplify backend data API (PostgREST). Not tested against a deployed backend. */
export function createBackendSource(client: BackendClientLike, sync?: SyncEndpoint): DataSource {
  const endpoint = sync ?? { url: '', getToken: async () => null };
  return createDataSource({
    mode: 'amplify',
    admin: createAdminApi(client, endpoint),
    dashboards: createDashboardsApi(client, endpoint.getUserId),
    ...(endpoint.chatUrl ? { chat: createChatApi(client, endpoint) } : {}),
    async loadRepoSources() {
      return (await listAll(client, 'repos', ['full_name'])).map((r) => ({ fullName: str(r.full_name), source: str(r.source, 'github') }));
    },
    async loadRows() {
      const [threads, prs, comments, classifications] = await Promise.all([
        listAll(client, 'threads', ['id']),
        listAll(client, 'pull_requests', ['repo', 'number']),
        listAll(client, 'comments', ['github_id']),
        listAll(client, 'reply_classifications', ['thread_id']),
      ]);
      const classByThread = new Map<string, ReplyClassification>();
      for (const c of classifications) {
        const mapped = mapClassification(c);
        if (mapped) classByThread.set(str(c.thread_id), mapped);
      }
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
          ...(classByThread.has(thread.id) ? { classification: classByThread.get(thread.id)! } : {}),
        }))
        .sort((a, b) => b.thread.createdAt.localeCompare(a.thread.createdAt) || a.thread.id.localeCompare(b.thread.id));
    },
    async loadSnapshots() {
      return (await listAll(client, 'metrics_snapshots', ['repo', 'week_key'])).map(mapSnapshot);
    },
    async loadInsightsRuns() {
      const { data, error } = await client.from('ai_runs').select('*').order('created_at', { ascending: false }).range(0, 49);
      if (error || !data) loadFailed(error);
      return data.map(mapAiRun);
    },
    async loadAppConfig() {
      const { data, error } = await client.from('app_config').select('*').eq('id', 'singleton').range(0, 0);
      if (error || !data) loadFailed(error);
      const c = data[0] ?? {};
      return {
        demoMode: c.demo_mode === true,
        // numeric columns arrive as strings from PostgREST.
        cost: resolveCostSettings({ minutes: c.cost_minutes_per_fp, rate: c.cost_hourly_rate === undefined ? undefined : Number(c.cost_hourly_rate), currency: c.cost_currency }),
      };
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
      const [pr, comments, cls] = await Promise.all([
        client.from('pull_requests').select('*').eq('repo', thread.repo).eq('number', thread.prNumber).range(0, 0),
        listAll(client, 'comments', ['created_at', 'github_id'], (q) => q.eq('thread_id', id)),
        client.from('reply_classifications').select('*').eq('thread_id', id).range(0, 0),
      ]);
      if (pr.error || !pr.data) loadFailed(pr.error);
      if (cls.error || !cls.data) loadFailed(cls.error);
      const classification = cls.data[0] ? mapClassification(cls.data[0]) : null;
      return {
        thread,
        pr: pr.data[0] ? mapPullRequest(pr.data[0]) : null,
        comments: comments.map(mapComment).sort(byCreated),
        ...(classification ? { classification } : {}),
      } satisfies ThreadRow;
    },
  });
}
