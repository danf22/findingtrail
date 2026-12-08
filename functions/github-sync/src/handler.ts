import { randomUUID } from 'node:crypto';
import { createConfigLoader, ssmParamGetter, type AppSecrets } from './config';
import { reply, type Ctx, type Reply } from './context';
import { serviceDb, userDb, type Db } from './db';
import { createAppJwt, createInstallationTokens } from './github/auth';
import { createGithubClient } from './github/client';
import { connectComplete, connectStart, connectStatus } from './routes/connect';
import { listInstallationIds, reposSync, syncInstallationRepos } from './routes/repos';
import { verifySignature } from './signature';

export interface FunctionUrlEvent {
  requestContext?: { http?: { method?: string; path?: string }; requestId?: string };
  headers?: Record<string, string | undefined>;
  body?: string | null;
  isBase64Encoded?: boolean;
  source?: string;
}

export interface Deps {
  secrets(): Promise<AppSecrets>;
  service(): Promise<Db>;
  /** Client acting as the user with the given bearer token. */
  user(token: string): Promise<Db>;
  fetch: typeof fetch;
  appSlug: string;
  now(): number;
  log(entry: Record<string, unknown>): void;
}

const json = (r: Reply) => ({
  statusCode: r.statusCode,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(r.body),
});

/** Reads the `sub` claim. Only used after the backend has accepted the token (whoami). */
function tokenSubject(token: string): string | null {
  try {
    const sub = (JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { sub?: unknown }).sub;
    return typeof sub === 'string' && sub ? sub : null;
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
    now: deps.now,
    log: deps.log,
  };
}

export function createHandler(deps: Deps) {
  return async (event: FunctionUrlEvent) => {
    const correlationId = event.requestContext?.requestId ?? randomUUID();
    const log = (entry: Record<string, unknown>) => deps.log({ correlationId, ...entry });
    try {
      return json(await route(event, { ...deps, log }));
    } catch (e) {
      // Only the error name/code is logged: messages could echo upstream data.
      log({ event: 'error', code: e instanceof Error ? e.message.split(' ')[0] : 'unknown' });
      return json(reply(500, { error: 'internal_error' }));
    }
  };
}

async function route(event: FunctionUrlEvent, deps: Deps): Promise<Reply> {
  if (event.source === 'aws.scheduler') {
    const ctx = buildCtx(deps, await deps.secrets(), await deps.service());
    for (const id of await listInstallationIds(ctx)) await syncInstallationRepos(ctx, id);
    return reply(200, { reconciled: true });
  }
  const method = event.requestContext?.http?.method ?? '';
  const path = event.requestContext?.http?.path ?? '';
  const headers = Object.fromEntries(Object.entries(event.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const raw = Buffer.from(event.body ?? '', event.isBase64Encoded ? 'base64' : 'utf8');

  if (method === 'POST' && path === '/webhook') {
    const secrets = await deps.secrets();
    if (!verifySignature(raw, headers['x-hub-signature-256'], secrets.webhookSecret)) {
      deps.log({ event: 'webhook_rejected' });
      return reply(401, { error: 'invalid_signature' });
    }
    return webhook(buildCtx(deps, secrets, await deps.service()), headers['x-github-event'], raw);
  }

  const known = ['/connect/start', '/connect/complete', '/connect/status', '/repos/sync'];
  if (!known.includes(path)) return reply(404, { error: 'not_found' });
  const expected = path === '/connect/status' ? 'GET' : 'POST';
  if (method !== expected) return reply(405, { error: 'method_not_allowed' });

  const token = /^Bearer\s+(.+)$/i.exec(headers['authorization'] ?? '')?.[1];
  if (!token) return reply(401, { error: 'unauthorized' });
  const who = await (await deps.user(token)).rpc('whoami');
  if (who.error || !who.data) return reply(401, { error: 'unauthorized' });
  if ((who.data as { is_admin?: unknown }).is_admin !== true) return reply(403, { error: 'forbidden' });
  const userId = tokenSubject(token);
  if (!userId) return reply(401, { error: 'unauthorized' });

  const ctx = buildCtx(deps, await deps.secrets(), await deps.service());
  switch (path) {
    case '/connect/start':
      return connectStart(ctx, userId);
    case '/connect/status':
      return connectStatus(ctx);
    case '/repos/sync':
      return reposSync(ctx);
    default: {
      let input: { installationId?: unknown; state?: unknown };
      try {
        input = JSON.parse(raw.toString('utf8') || '{}') as typeof input;
      } catch {
        return reply(400, { error: 'invalid_request' });
      }
      return connectComplete(ctx, userId, input);
    }
  }
}

/** Signature already verified. Installation events refresh the repo list; other events are accepted and ignored for now. */
async function webhook(ctx: Ctx, event: string | undefined, raw: Buffer): Promise<Reply> {
  if (event !== 'installation' && event !== 'installation_repositories') return reply(202, { ignored: true });
  let payload: { installation?: { id?: unknown }; action?: unknown };
  try {
    payload = JSON.parse(raw.toString('utf8')) as typeof payload;
  } catch {
    return reply(400, { error: 'invalid_request' });
  }
  const id = Number(payload.installation?.id);
  if (!Number.isSafeInteger(id)) return reply(400, { error: 'invalid_request' });
  if (payload.action === 'deleted') {
    const { error } = await ctx.service.from('repos').update({ access_state: 'no_access' }).eq('installation_id', id);
    if (error) throw new Error('db_error');
    return reply(202, { handled: true });
  }
  const installed = await listInstallationIds(ctx);
  if (!installed.includes(id)) return reply(202, { ignored: true });
  await syncInstallationRepos(ctx, id);
  return reply(202, { handled: true });
}

let shared: ReturnType<typeof createHandler> | undefined;
/** Lambda entry point. Configuration comes from the environment and SSM, read lazily on the first call. */
export const handler = (event: FunctionUrlEvent) => (shared ??= createHandler(defaultDeps()))(event);

function defaultDeps(): Deps {
  const env = process.env;
  const backendUrl = env.AMPLIFY_BACKEND_URL ?? '';
  const key = env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? '';
  const loader = createConfigLoader(ssmParamGetter(), env.SSM_PREFIX ?? '/aikido-pr-insights/production/github');
  return {
    secrets: loader,
    service: () => serviceDb(backendUrl),
    user: (token) => userDb(backendUrl, key, token),
    fetch,
    appSlug: env.GITHUB_APP_SLUG ?? '',
    now: Date.now,
    log: (entry) => console.log(JSON.stringify(entry)),
  };
}
