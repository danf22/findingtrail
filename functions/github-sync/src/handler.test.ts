import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createHandler, type Deps } from './handler';
import { fakeDb } from './testing/fakeDb';
import { fakeFetch, jsonRes, keys } from './testing/fakeGithub';
import { signState } from './signature';
import { createConfigLoader } from './config';

const SECRET = 'whsec';
const NOW = Date.parse('2026-02-01T00:00:00Z');
const jwtFor = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.s`;

interface Repo { id: number; full_name: string; archived?: boolean; private?: boolean }
const R = (id: number, name: string, extra: Partial<Repo> = {}): Repo => ({ id, full_name: name, ...extra });

function setup(opts: { repos?: Repo[]; seed?: Record<string, Record<string, unknown>[]>; whoami?: unknown; installationOk?: boolean; gitlabToken?: Deps['gitlabToken'] } = {}) {
  const backend = fakeDb(opts.seed ?? {});
  const userBackend = fakeDb({}, { whoami: opts.whoami });
  let repos = opts.repos ?? [R(1, 'acme/a'), R(2, 'acme/b', { archived: true })];
  const gh = fakeFetch({
    'GET /app/installations/42': () =>
      opts.installationOk === false
        ? new Response('', { status: 404 })
        : jsonRes({ id: 42, account: { login: 'acme', type: 'Organization' }, repository_selection: 'selected' }),
    'POST /app/installations/42/access_tokens': () =>
      jsonRes({ token: 'inst', expires_at: new Date(NOW + 3600_000).toISOString() }, { status: 201 }),
    'GET /installation/repositories': () => jsonRes({ total_count: repos.length, repositories: repos }),
  });
  const logs: Record<string, unknown>[] = [];
  const deps: Deps = {
    secrets: createConfigLoader(async (n) => (n.endsWith('private-key') ? keys.privateKey : n.endsWith('webhook-secret') ? SECRET : '99'), '/p'),
    service: async () => backend.db,
    user: async () => userBackend.db,
    fetch: gh.fetch,
    appSlug: 'my-app',
    gitlabToken: opts.gitlabToken,
    now: () => NOW,
    log: (e) => logs.push(e),
  };
  return { handler: createHandler(deps), backend, gh, logs, setRepos: (r: Repo[]) => (repos = r) };
}
const call = (h: ReturnType<typeof setup>['handler'], method: string, path: string, token?: string, body?: unknown) =>
  h({ requestContext: { http: { method, path } }, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
const parse = (r: { body: string }) => JSON.parse(r.body);

describe('auth', () => {
  it('401 without token and does not touch backends', async () => {
    const s = setup();
    const r = await call(s.handler, 'GET', '/connect/status');
    expect(r.statusCode).toBe(401);
    expect(s.gh.calls).toHaveLength(0);
  });
  it('never sends the GitLab token to a stored host that fails validation', async () => {
    let reads = 0;
    const gitlabToken = { get: async () => (reads++, 'glpat-secret'), put: async () => undefined } as unknown as Deps['gitlabToken'];
    for (const host of ['http://gitlab.example.com', 'https://user:pw@evil.example', 'https://evil.example/?x=1']) {
      const s = setup({ gitlabToken, seed: { app_config: [{ id: 'singleton', gitlab_host: host }] } });
      const r = await call(s.handler, 'POST', '/gitlab/projects/sync', jwtFor('u1'));
      expect([r.statusCode, parse(r)], host).toEqual([412, { error: 'gitlab_not_connected' }]);
      expect(s.gh.calls, host).toHaveLength(0);
    }
    expect(reads).toBe(0);
  });
  it('403 for a non-admin', async () => {
    const s = setup({ whoami: { is_admin: false } });
    expect((await call(s.handler, 'POST', '/connect/start', jwtFor('u1'))).statusCode).toBe(403);
    expect((await call(s.handler, 'POST', '/repos/sync', jwtFor('u1'))).statusCode).toBe(403);
  });
  it('lets an auditor read the GET status routes', async () => {
    const s = setup({ whoami: { is_admin: false, is_auditor: true }, seed: { github_installations: [] } });
    expect((await call(s.handler, 'GET', '/connect/status', jwtFor('j1'))).statusCode).toBe(200);
    expect((await call(s.handler, 'GET', '/ai/guardrail', jwtFor('j1'))).statusCode).toBe(200);
  });
  it('403 for an auditor on every POST action and no side effects', async () => {
    const s = setup({ whoami: { is_admin: false, is_auditor: true } });
    const posts = ['/connect/start', '/connect/complete', '/repos/sync', '/repos/public', '/repos/public/remove', '/sync/backfill', '/rerole', '/ai/test', '/ai/classify', '/ai/insights'];
    for (const path of posts) expect((await call(s.handler, 'POST', path, jwtFor('j1'), {})).statusCode, path).toBe(403);
    expect(s.gh.calls).toHaveLength(0);
  });
  it('403 on GET routes when the caller is neither admin nor auditor', async () => {
    const s = setup({ whoami: { is_admin: false, is_auditor: false } });
    expect((await call(s.handler, 'GET', '/connect/status', jwtFor('u1'))).statusCode).toBe(403);
    expect((await call(s.handler, 'GET', '/ai/guardrail', jwtFor('u1'))).statusCode).toBe(403);
  });
  it('404 for unknown paths and 405 for wrong method', async () => {
    const s = setup();
    expect((await call(s.handler, 'GET', '/nope')).statusCode).toBe(404);
    expect((await call(s.handler, 'GET', '/connect/start', jwtFor('u1'))).statusCode).toBe(405);
  });
});

describe('connect', () => {
  it('start returns an install URL with a verifiable state', async () => {
    const s = setup();
    const r = await call(s.handler, 'POST', '/connect/start', jwtFor('u1'));
    expect(r.statusCode).toBe(200);
    const url = new URL(parse(r).url);
    expect(url.origin + url.pathname).toBe('https://github.com/apps/my-app/installations/new');
    const state = url.searchParams.get('state')!;
    const c = await call(s.handler, 'POST', '/connect/complete', jwtFor('u1'), { installationId: 42, state });
    expect(c.statusCode).toBe(200);
    expect(parse(c)).toEqual({ account: 'acme', repositories: 2 });
    expect(s.backend.rows('github_installations')[0]).toMatchObject({ installation_id: 42, account_login: 'acme', connected_by: 'u1' });
  });
  it('rejects a tampered, expired, or foreign state', async () => {
    const s = setup();
    const good = signState(SECRET, 'u1', NOW);
    const tampered = good.slice(0, -3) + 'AAA';
    const expired = signState(SECRET, 'u1', NOW - 11 * 60_000);
    const other = signState(SECRET, 'u2', NOW);
    for (const state of [tampered, expired, other, 'x']) {
      const r = await call(s.handler, 'POST', '/connect/complete', jwtFor('u1'), { installationId: 42, state });
      expect(r.statusCode).toBe(400);
      expect(parse(r).error).toBe('invalid_state');
    }
    expect(s.backend.writes).toHaveLength(0);
  });
  it('rejects an installation the App cannot read', async () => {
    const s = setup({ installationOk: false });
    const r = await call(s.handler, 'POST', '/connect/complete', jwtFor('u1'), { installationId: 42, state: signState(SECRET, 'u1', NOW) });
    expect(r.statusCode).toBe(400);
    expect(parse(r).error).toBe('installation_not_accessible');
    expect(s.backend.writes).toHaveLength(0);
  });
  it('rejects a malformed body', async () => {
    const s = setup();
    expect((await call(s.handler, 'POST', '/connect/complete', jwtFor('u1'), { installationId: 'x' })).statusCode).toBe(400);
  });
  it('status lists installations', async () => {
    const s = setup({ seed: { github_installations: [{ installation_id: 42, account_login: 'acme', suspended_at: null }] } });
    const r = parse(await call(s.handler, 'GET', '/connect/status', jwtFor('u1')));
    expect(r.connected).toBe(true);
    expect(r.installations[0]).toMatchObject({ installationId: 42, account: 'acme', suspended: false });
  });
});

describe('repos sync', () => {
  const connected = { github_installations: [{ installation_id: 42 }] };
  it('inserts new repos with included=false and is idempotent', async () => {
    const s = setup({ seed: connected });
    await call(s.handler, 'POST', '/repos/sync', jwtFor('u1'));
    const first = JSON.stringify(s.backend.rows('repos'));
    expect(s.backend.rows('repos')).toHaveLength(2);
    expect(s.backend.rows('repos')[0]).toMatchObject({ full_name: 'acme/a', included: false, source: 'github', access_state: 'ok', installation_id: 42, github_id: 1, archived: false });
    expect(s.backend.rows('repos')[1]).toMatchObject({ archived: true });
    const r = await call(s.handler, 'POST', '/repos/sync', jwtFor('u1'));
    expect(parse(r)).toEqual({ accessible: 2, added: 0, lost: 0 });
    expect(JSON.stringify(s.backend.rows('repos'))).toBe(first);
  });
  it('preserves included and leaves demo rows alone', async () => {
    const s = setup({
      seed: { ...connected, repos: [
        { full_name: 'acme/a', source: 'github', included: true, installation_id: 42, access_state: 'ok' },
        { full_name: 'acme/b', source: 'demo', included: true, access_state: 'ok' },
      ] },
    });
    await call(s.handler, 'POST', '/repos/sync', jwtFor('u1'));
    const [a, b] = s.backend.rows('repos');
    expect(a).toMatchObject({ included: true, github_id: 1 });
    expect(b).toMatchObject({ source: 'demo', included: true });
    expect(b).not.toHaveProperty('github_id');
  });
  it('marks repos that are no longer listed as no_access and keeps the rest', async () => {
    const s = setup({ seed: connected });
    await call(s.handler, 'POST', '/repos/sync', jwtFor('u1'));
    s.setRepos([R(1, 'acme/a')]);
    const r = await call(s.handler, 'POST', '/repos/sync', jwtFor('u1'));
    expect(parse(r)).toMatchObject({ lost: 1 });
    const byName = Object.fromEntries(s.backend.rows('repos').map((x) => [x.full_name, x]));
    expect(byName['acme/a']!.access_state).toBe('ok');
    expect(byName['acme/b']!.access_state).toBe('no_access');
    s.setRepos([R(1, 'acme/a'), R(2, 'acme/b')]);
    await call(s.handler, 'POST', '/repos/sync', jwtFor('u1'));
    expect(s.backend.rows('repos').every((x) => x.access_state === 'ok')).toBe(true);
  });
  it('handles a large repository list', async () => {
    const many = Array.from({ length: 250 }, (_, i) => R(i + 1, `acme/r${i}`));
    const s = setup({ seed: connected, repos: many });
    const r = await call(s.handler, 'POST', '/repos/sync', jwtFor('u1'));
    expect(parse(r).accessible).toBe(250);
  });
});

describe('webhook', () => {
  let seq = 0;
  const sign = (b: string) => 'sha256=' + createHmac('sha256', SECRET).update(b).digest('hex');
  const hook = (h: ReturnType<typeof setup>['handler'], event: string, payload: unknown, sig?: string, b64 = false) => {
    const raw = JSON.stringify(payload);
    return h({
      requestContext: { http: { method: 'POST', path: '/webhook' } },
      headers: { 'X-Hub-Signature-256': sig ?? sign(raw), 'X-GitHub-Event': event, 'X-GitHub-Delivery': `d${++seq}` },
      body: b64 ? Buffer.from(raw).toString('base64') : raw,
      isBase64Encoded: b64,
    });
  };
  const seed = { github_installations: [{ installation_id: 42 }] };
  it('rejects bad or missing signatures without writing', async () => {
    const s = setup({ seed });
    expect((await hook(s.handler, 'installation_repositories', { installation: { id: 42 } }, 'sha256=' + '0'.repeat(64))).statusCode).toBe(401);
    const noSig = await s.handler({ requestContext: { http: { method: 'POST', path: '/webhook' } }, headers: {}, body: '{}' });
    expect(noSig.statusCode).toBe(401);
    // A rejected webhook is logged, never stored.
    expect(s.backend.writes).toEqual([]);
  });
  it('syncs repos on installation_repositories (plain and base64 bodies)', async () => {
    const s = setup({ seed });
    expect((await hook(s.handler, 'installation_repositories', { action: 'added', installation: { id: 42 } })).statusCode).toBe(202);
    expect(s.backend.rows('repos')).toHaveLength(2);
    expect((await hook(s.handler, 'installation_repositories', { action: 'removed', installation: { id: 42 } }, undefined, true)).statusCode).toBe(202);
  });
  it('marks repos no_access when the installation is deleted', async () => {
    const s = setup({ seed: { ...seed, repos: [{ full_name: 'acme/a', source: 'github', installation_id: 42, access_state: 'ok' }] } });
    await hook(s.handler, 'installation', { action: 'deleted', installation: { id: 42 } });
    expect(s.backend.rows('repos')[0]!.access_state).toBe('no_access');
  });
  it('ignores unknown events and unknown installations', async () => {
    const s = setup({ seed });
    expect((await hook(s.handler, 'ping', { zen: 'x' })).statusCode).toBe(202);
    expect((await hook(s.handler, 'installation_repositories', { installation: { id: 999 } })).statusCode).toBe(202);
    expect(s.backend.writes.every((w) => w === 'insert:webhook_deliveries')).toBe(true);
  });
});

describe('scheduler and logging', () => {
  it('reconciles the repo list on a scheduled event', async () => {
    const s = setup({ seed: { github_installations: [{ installation_id: 42 }] } });
    const r = await s.handler({ source: 'aws.scheduler' });
    expect(r.statusCode).toBe(200);
    expect(s.backend.rows('repos')).toHaveLength(2);
  });
  it('runs the reparse only on a direct invocation, never through the function URL', async () => {
    const s = setup({ seed: { app_config: [{ id: 'singleton' }], repos: [], threads: [] } });
    const r = await s.handler({ source: 'findingtrail.admin', task: 'reparse', input: { tools: ['snyk'] } });
    expect(r.statusCode).toBe(200);
    expect(parse(r)).toMatchObject({ status: 'ok', checked: 0, next: null });
    expect((await call(s.handler, 'POST', '/reparse', jwtFor('u1'), {})).statusCode).toBe(404);
  });
  const roleSeed = { app_config: [{ id: 'singleton' }], repos: [], threads: [], comments: [], reply_classifications: [] };
  it('runs the rerole on a direct invocation', async () => {
    const s = setup({ seed: roleSeed });
    const r = await s.handler({ source: 'findingtrail.admin', task: 'rerole', input: {} });
    expect(r.statusCode).toBe(200);
    expect(parse(r)).toMatchObject({ status: 'ok', checked: 0, changed: 0, removed: 0, next: null });
  });
  it('POST /rerole is admin-only and validates the cursor', async () => {
    const anon = setup({ seed: roleSeed });
    expect((await call(anon.handler, 'POST', '/rerole', undefined, {})).statusCode).toBe(401);
    expect((await call(anon.handler, 'GET', '/rerole', jwtFor('u1'))).statusCode).toBe(405);
    const plain = setup({ whoami: { is_admin: false }, seed: roleSeed });
    expect((await call(plain.handler, 'POST', '/rerole', jwtFor('u1'), {})).statusCode).toBe(403);
    const auditor = setup({ whoami: { is_admin: false, is_auditor: true }, seed: roleSeed });
    expect((await call(auditor.handler, 'POST', '/rerole', jwtFor('u1'), {})).statusCode).toBe(403);
    const admin = setup({ seed: roleSeed });
    const r = await call(admin.handler, 'POST', '/rerole', jwtFor('u1'), {});
    expect(r.statusCode).toBe(200);
    expect(parse(r)).toMatchObject({ status: 'ok', checked: 0, changed: 0, removed: 0, next: null });
    expect((await call(admin.handler, 'POST', '/rerole', jwtFor('u1'), { next: { phase: 'nope' } })).statusCode).toBe(400);
    expect((await call(admin.handler, 'POST', '/rerole', jwtFor('u1'), { next: { phase: 'threads', after: 'x#1' } })).statusCode).toBe(200);
  });
  it('returns a generic 500 and never logs secrets or bodies', async () => {
    const s = setup({ seed: { github_installations: [{ installation_id: 42 }] } });
    s.gh.calls.length = 0;
    const bad = createHandler({ ...({} as Deps), secrets: async () => { throw new Error('boom ' + keys.privateKey); }, user: async () => fakeDb().db, service: async () => fakeDb().db, now: () => NOW, log: (e) => s.logs.push(e) });
    const r = await call(bad, 'POST', '/connect/start', jwtFor('u1'));
    expect(r.statusCode).toBe(500);
    expect(parse(r)).toEqual({ error: 'internal_error' });
    expect(JSON.stringify(s.logs)).not.toContain('PRIVATE KEY');
  });
});
describe('public repos routes', () => {
  it('require an admin and reject a wrong method', async () => {
    const s = setup({ whoami: { is_admin: false } });
    expect((await call(s.handler, 'POST', '/repos/public', jwtFor('u1'), { repo: 'octo/x' })).statusCode).toBe(403);
    expect((await call(s.handler, 'GET', '/repos/public/remove', jwtFor('u1'))).statusCode).toBe(405);
  });
  it('validates input through the handler', async () => {
    const s = setup();
    const r = await call(s.handler, 'POST', '/repos/public', jwtFor('u1'), { repo: 'bad' });
    expect(r.statusCode).toBe(400);
    expect(parse(r)).toEqual({ error: 'invalid_repo' });
  });
});
