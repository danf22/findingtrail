import { randomUUID } from 'node:crypto';
import { defaultBedrock, type BedrockInvoker } from './ai/bedrock';
import { guardrailFromEnv, type GuardrailRef } from './ai/guardrail';
import { bearerToken, tokenSubject } from './auth';
import { createConfigLoader, ssmParamGetter, ssmSecretStore, ssmTokenStore, type AppSecrets } from './config';
import { reply, type Ctx, type GitlabTokenStore, type Reply, type SecretStore } from './context';
import { createGitlabClient, normalizeGitlabHost } from './gitlab/client';
import { serviceDb, userDb, type Db } from './db';
import { createAppJwt, createInstallationTokens } from './github/auth';
import { createGithubClient } from './github/client';
import { aiClassify, aiGuardrail, aiInsights, aiScheduled, aiTest } from './routes/ai';
import { connectComplete, connectStart, connectStatus } from './routes/connect';
import { gitlabAddProject, gitlabConnect, gitlabProjectsSync, gitlabStatus } from './routes/gitlab';
import { addPublicRepo, listInstallationIds, removePublicRepo, reposSync, syncInstallationRepos } from './routes/repos';
import { slackConnect, slackDisconnect, slackStatus, slackTest } from './routes/slack';
import { reparseThreads } from './routes/reparse';
import { reroleComments } from './routes/rerole';
import { syncBackfill, syncReconcile } from './routes/sync';
import { handleWebhook } from './routes/webhook';
import { verifySignature } from './signature';

export interface FunctionUrlEvent {
  requestContext?: { http?: { method?: string; path?: string }; requestId?: string };
  headers?: Record<string, string | undefined>;
  body?: string | null;
  isBase64Encoded?: boolean;
  source?: string;
  /** Scheduler payload: `insights` runs the AI analysis instead of the reconcile. */
  task?: string;
  /** Direct-invocation payload (`source: 'findingtrail.admin'`), for example the reparse cursor. */
  input?: Record<string, unknown>;
}

/** Subset of the Lambda context used for the time budget. */
export interface LambdaContext {
  getRemainingTimeInMillis(): number;
}
const DEFAULT_TIMEOUT_MS = 300_000;
export interface Deps {
  secrets(): Promise<AppSecrets>;
  service(): Promise<Db>;
  /** Client acting as the user with the given bearer token. */
  user(token: string): Promise<Db>;
  fetch: typeof fetch;
  appSlug: string;
  /** Model access; optional so tests and deployments without Bedrock keep working. */
  bedrock?: BedrockInvoker;
  /** Guardrail the model calls go through, for the admin status route. */
  guardrail?: GuardrailRef | null;
  now(): number;
  log(entry: Record<string, unknown>): void;
  gitlabToken?: GitlabTokenStore;
  slackWebhook?: SecretStore;
  /** Public https origin of the app for links in Slack messages. */
  appUrl?: string;
}

const json = (r: Reply) => ({
  statusCode: r.statusCode,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(r.body),
});

function parseBody(raw: Buffer): Record<string, unknown> | null {
  try {
    const v = JSON.parse(raw.toString('utf8') || '{}') as unknown;
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
function buildCtx(deps: Deps, secrets: AppSecrets, service: Db): Ctx {
  const apps = () =>
    createGithubClient({ fetch: deps.fetch, now: deps.now, token: async () => createAppJwt(secrets.appId, secrets.privateKey, deps.now()) });
  const tokens = createInstallationTokens({ appId: secrets.appId, privateKey: secrets.privateKey, fetch: deps.fetch, now: deps.now });
  return {
    secrets,
    service,
    appClient: apps(),
    installationClient: (id) => createGithubClient({ fetch: deps.fetch, now: deps.now, token: () => tokens.get(id) }),
    appSlug: deps.appSlug,
    bedrock: deps.bedrock,
    guardrail: deps.guardrail,
    now: deps.now,
    log: deps.log,
    gitlabToken: deps.gitlabToken,
    slackWebhook: deps.slackWebhook,
    appUrl: deps.appUrl,
    fetch: deps.fetch,
    gitlab: async () => {
      if (!deps.gitlabToken) return null;
      const res = await service.from('app_config').select('gitlab_host').eq('id', 'singleton');
      const host = typeof res.data?.[0]?.gitlab_host === 'string' ? (res.data[0].gitlab_host as string) : null;
      // Defence in depth: never send the token to a stored host that does not pass the connect-time validation.
      const baseUrl = host ? normalizeGitlabHost(host) : null;
      const token = baseUrl ? await deps.gitlabToken.get() : null;
      return baseUrl && token ? createGitlabClient({ fetch: deps.fetch, now: deps.now, baseUrl, token }) : null;
    },
  };
}

export function createHandler(deps: Deps) {
  return async (event: FunctionUrlEvent, context?: LambdaContext) => {
    const correlationId = event.requestContext?.requestId ?? randomUUID();
    const log = (entry: Record<string, unknown>) => deps.log({ correlationId, ...entry });
    try {
      const deadline = deps.now() + (context?.getRemainingTimeInMillis() ?? DEFAULT_TIMEOUT_MS);
      return json(await route(event, { ...deps, log }, deadline));
    } catch (e) {
      // Only the error name/code is logged: messages could echo upstream data.
      log({ event: 'error', code: e instanceof Error ? e.message.split(' ')[0] : 'unknown' });
      return json(reply(500, { error: 'internal_error' }));
    }
  };
}

async function route(event: FunctionUrlEvent, deps: Deps, deadline: number): Promise<Reply> {
  // Only an IAM principal allowed to invoke the function can set top-level event fields; function URL requests cannot.
  if (event.source === 'findingtrail.admin' && event.task === 'reparse') {
    return reparseThreads(buildCtx(deps, await deps.secrets(), await deps.service()), event.input ?? {}, deadline);
  }
  if (event.source === 'findingtrail.admin' && event.task === 'rerole') {
    return reroleComments(buildCtx(deps, await deps.secrets(), await deps.service()), event.input ?? {}, deadline);
  }
  if (event.source === 'aws.scheduler' && event.task === 'insights') {
    return aiScheduled(buildCtx(deps, await deps.secrets(), await deps.service()), deadline);
  }
  if (event.source === 'aws.scheduler' && event.task === 'chat_cleanup') {
    const r = await (await deps.service()).rpc('chat_purge_expired');
    if (r.error) throw new Error('db_error');
    deps.log({ event: 'chat_cleanup', removed: typeof r.data === 'number' ? r.data : null });
    return reply(200, { ok: true });
  }
  if (event.source === 'aws.scheduler') {
    const ctx = buildCtx(deps, await deps.secrets(), await deps.service());
    for (const id of await listInstallationIds(ctx)) await syncInstallationRepos(ctx, id);
    return syncReconcile(ctx, deadline);
  }
  const method = event.requestContext?.http?.method ?? '';
  const path = event.requestContext?.http?.path ?? '';
  const headers = Object.fromEntries(Object.entries(event.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const raw = Buffer.from(event.body ?? '', event.isBase64Encoded ? 'base64' : 'utf8');

  if (method === 'POST' && path === '/webhook') {
    const secrets = await deps.secrets();
    if (!verifySignature(raw, headers['x-hub-signature-256'], secrets.webhookSecret)) {
      deps.log({ event: 'webhook_rejected' });
      // No database row: an unauthenticated flood must not write. The log line feeds CloudWatch; the alarms live in template.yaml.
      return reply(401, { error: 'invalid_signature' });
    }
    return handleWebhook(buildCtx(deps, secrets, await deps.service()), headers['x-github-event'], headers['x-github-delivery'], raw);
  }

  const known = ['/connect/start', '/connect/complete', '/connect/status', '/repos/sync', '/repos/public', '/repos/public/remove', '/sync/backfill', '/rerole', '/ai/test', '/ai/classify', '/ai/insights', '/ai/guardrail', '/gitlab/status', '/gitlab/connect', '/gitlab/projects', '/gitlab/projects/sync', '/slack/status', '/slack/connect', '/slack/test', '/slack/disconnect'];
  if (!known.includes(path)) return reply(404, { error: 'not_found' });
  const expected = path === '/connect/status' || path === '/ai/guardrail' || path === '/gitlab/status' || path === '/slack/status' ? 'GET' : 'POST';
  if (method !== expected) return reply(405, { error: 'method_not_allowed' });

  const token = bearerToken(headers['authorization']);
  if (!token) return reply(401, { error: 'unauthorized' });
  const who = await (await deps.user(token)).rpc('whoami');
  if (who.error || !who.data) return reply(401, { error: 'unauthorized' });
  const caller = who.data as { is_admin?: unknown; is_auditor?: unknown };
  // Auditors (read-only admins) may call the GET status routes only; every POST action stays admin-only.
  const allowed = caller.is_admin === true || (expected === 'GET' && caller.is_auditor === true);
  if (!allowed) return reply(403, { error: 'forbidden' });
  const userId = tokenSubject(token);
  if (!userId) return reply(401, { error: 'unauthorized' });

  const ctx = buildCtx(deps, await deps.secrets(), await deps.service());
  switch (path) {
    case '/connect/start':
      return connectStart(ctx, userId);
    case '/connect/status':
      return connectStatus(ctx);
    case '/ai/guardrail':
      return aiGuardrail(ctx);
    case '/gitlab/status':
      return gitlabStatus(ctx);
    case '/gitlab/projects/sync':
      return gitlabProjectsSync(ctx);
    case '/slack/status':
      return slackStatus(ctx);
    case '/slack/test':
      return slackTest(ctx);
    case '/slack/disconnect':
      return slackDisconnect(ctx);
    case '/slack/connect': {
      const input = parseBody(raw);
      return input ? slackConnect(ctx, input) : reply(400, { error: 'invalid_request' });
    }
    case '/gitlab/connect':
    case '/gitlab/projects': {
      const input = parseBody(raw);
      if (!input) return reply(400, { error: 'invalid_request' });
      return path === '/gitlab/connect' ? gitlabConnect(ctx, input) : gitlabAddProject(ctx, input);
    }
    case '/repos/sync':
      return reposSync(ctx);
    case '/repos/public':
    case '/repos/public/remove': {
      const input = parseBody(raw);
      if (!input) return reply(400, { error: 'invalid_request' });
      return path === '/repos/public' ? addPublicRepo(ctx, input) : removePublicRepo(ctx, input);
    }
    case '/sync/backfill': {
      const input = parseBody(raw);
      return input ? syncBackfill(ctx, input, deadline) : reply(400, { error: 'invalid_request' });
    }
    case '/rerole': {
      const input = parseBody(raw);
      return input ? reroleComments(ctx, { next: input.next }, deadline) : reply(400, { error: 'invalid_request' });
    }
    case '/ai/classify':
      return aiClassify(ctx, userId, deadline);
    case '/ai/test':
    case '/ai/insights': {
      const input = parseBody(raw);
      if (!input) return reply(400, { error: 'invalid_request' });
      return path === '/ai/test' ? aiTest(ctx, userId, input) : aiInsights(ctx, userId, input, deadline);
    }
    default: {
      const input = parseBody(raw);
      return input ? connectComplete(ctx, userId, input) : reply(400, { error: 'invalid_request' });
    }
  }
}

let shared: ReturnType<typeof createHandler> | undefined;
/** Lambda entry point. Configuration comes from the environment and SSM, read lazily on the first call. */
export const handler = (event: FunctionUrlEvent, context?: LambdaContext) => (shared ??= createHandler(defaultDeps()))(event, context);

function defaultDeps(): Deps {
  const env = process.env;
  const backendUrl = env.AMPLIFY_BACKEND_URL ?? '';
  const key = env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? '';
  const loader = createConfigLoader(ssmParamGetter(), env.SSM_PREFIX ?? '/aikido-pr-insights/production/github');
  const ssmBase = (env.SSM_PREFIX ?? '/aikido-pr-insights/production/github').replace(/\/+$/, '');
  return {
    secrets: loader,
    service: () => serviceDb(backendUrl),
    user: (token) => userDb(backendUrl, key, token),
    fetch,
    appSlug: env.GITHUB_APP_SLUG ?? '',
    bedrock: defaultBedrock(),
    guardrail: guardrailFromEnv(env),
    now: Date.now,
    log: (entry) => console.log(JSON.stringify(entry)),
    gitlabToken: ssmTokenStore(`${ssmBase}/gitlab-token`),
    slackWebhook: ssmSecretStore(`${ssmBase}/slack-webhook`),
    appUrl: env.APP_URL || undefined,
  };
}
