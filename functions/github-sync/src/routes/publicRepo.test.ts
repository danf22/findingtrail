import { describe, expect, it } from 'vitest';
import type { Ctx } from '../context';
import { createGithubClient } from '../github/client';
import { runSync } from '../sync/repo';
import { fakeDb } from '../testing/fakeDb';
import { fakeFetch, jsonRes } from '../testing/fakeGithub';
import { BODY_SECRET, inlineRoot, issueComment, pull, reviewThread, BOT } from '../../tests/fixtures/github';
import { addPublicRepo, parsePublicRepo, removePublicRepo, syncInstallationRepos } from './repos';
type Rec = Record<string, unknown>;
const NOW = Date.parse('2026-02-01T00:00:00Z');
const REPO = 'Aikido-demo-apps/vulnerable-demo-app-1';
const upstream = (over: Rec = {}) => jsonRes({ id: 9, full_name: REPO, private: false, archived: false, ...over });
function setup(o: { seed?: Record<string, Rec[]>; repoRes?: () => Response; graphql?: () => Response } = {}) {
  const db = fakeDb({
    app_config: [{ id: 'singleton', history_start: '2026-01-01T00:00:00Z' }],
    github_installations: [{ installation_id: 42 }],
    ...o.seed,
  });
  const gh = fakeFetch({
    [`GET /repos/${REPO}/pulls/comments?`]: () => jsonRes([inlineRoot(101, 7, BODY_SECRET, '2026-01-10T00:00:00Z')]),
    [`GET /repos/${REPO}/issues/comments?`]: () => jsonRes([issueComment(201, 7, 'pull', BOT, 'Summary', '2026-01-10T00:00:00Z')]),
    [`GET /repos/${REPO}/pulls/7`]: () => jsonRes(pull(7, 'merged')),
    [`GET /repos/${REPO}`]: () => (o.repoRes ? o.repoRes() : upstream()),
    [`GET /repos/${REPO.toLowerCase()}`]: () => upstream(),
    'GET /repos/octo/private': () => jsonRes({ id: 3, full_name: 'octo/private', private: true }),
    'GET /installation/repositories': () => jsonRes({ repositories: [] }),
    'POST /graphql': () =>
      o.graphql
        ? o.graphql()
        : jsonRes({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [reviewThread(101, { resolved: true, by: 'dev-one' })] } } } } }),
  });
  const logs: Rec[] = [];
  const tokens: number[] = [];
  const ctx = {
    service: db.db,
    now: () => NOW,
    log: (e: Rec) => logs.push(e),
    installationClient: (id: number) => {
      tokens.push(id);
      return createGithubClient({ fetch: gh.fetch, token: async () => 't', sleep: async () => undefined, now: () => NOW });
    },
  } as unknown as Ctx;
  return { ctx, db, gh, logs, tokens };
}
describe('parsePublicRepo', () => {
  it('accepts owner/repo and github.com URLs', () => {
    expect(parsePublicRepo('octo/hello.js')).toBe('octo/hello.js');
    expect(parsePublicRepo(' https://github.com/octo/hello.git ')).toBe('octo/hello');
  });
  it.each(['', 'octo', 'octo/', '/hello', 'a/b/c', '-bad/x', 'octo/..', 'octo/he llo', 'octo/he;llo', 5, null])('rejects %j', (v) => {
    expect(parsePublicRepo(v)).toBeNull();
  });
});
describe('addPublicRepo', () => {
  it('verifies the repo with an installation token and stores it as external and included', async () => {
    const s = setup();
    const r = await addPublicRepo(s.ctx, { repo: REPO.toLowerCase() });
    expect(r).toEqual({ statusCode: 200, body: { fullName: REPO } });
    expect(s.tokens).toEqual([42]);
    expect(s.db.rows('repos')[0]).toMatchObject({ full_name: REPO, source: 'github', external: true, included: true, installation_id: 42, private: false, access_state: 'ok' });
  });
  it('rejects bad input without calling GitHub', async () => {
    const s = setup();
    expect((await addPublicRepo(s.ctx, { repo: 'nope' })).statusCode).toBe(400);
    expect(s.gh.calls).toHaveLength(0);
  });
  it('404 when the repo does not exist, 422 when it is private', async () => {
    expect((await addPublicRepo(setup({ repoRes: () => new Response('{}', { status: 404 }) }).ctx, { repo: REPO })).statusCode).toBe(404);
    const s = setup();
    expect((await addPublicRepo(s.ctx, { repo: 'octo/private' })).statusCode).toBe(422);
    expect(s.db.rows('repos')).toHaveLength(0);
  });
  it('turns sync back on for a repo marked not_public once it is public again, keeping its data', async () => {
    const s = setup({
      seed: {
        repos: [{ full_name: REPO, source: 'github', external: true, included: true, installation_id: 42, access_state: 'not_public', sync_state: 'done', last_error: 'not_public', cursor: '2026-01-05T00:00:00Z' }],
        threads: [{ id: 't1', repo: REPO, pr_number: 1, tool: 'aikido' }],
      },
    });
    expect((await addPublicRepo(s.ctx, { repo: REPO })).statusCode).toBe(200);
    expect(s.db.rows('repos')[0]).toMatchObject({ access_state: 'ok', included: true, sync_state: null, last_error: null, cursor: '2026-01-05T00:00:00Z' });
    expect(s.db.rows('threads')).toHaveLength(1);
  });
  it('409 when already listed, 412 without a connected installation', async () => {
    expect((await addPublicRepo(setup({ seed: { repos: [{ full_name: REPO }] } }).ctx, { repo: REPO })).statusCode).toBe(409);
    expect((await addPublicRepo(setup({ seed: { github_installations: [] } }).ctx, { repo: REPO })).statusCode).toBe(412);
  });
});
describe('external repo sync', () => {
  it('backfills a public repo with an installation token and reads resolution via GraphQL', async () => {
    const s = setup();
    await addPublicRepo(s.ctx, { repo: REPO });
    const out = await runSync(s.ctx, { type: 'reconcile', deadline: NOW + 300_000 });
    expect(out.repos).toMatchObject([{ repo: REPO, status: 'ok' }]);
    expect(s.db.rows('threads').find((t) => String(t.id).endsWith(':inline:101'))).toMatchObject({ resolved: true, resolved_by: 'dev-one' });
    expect(s.db.rows('pull_requests')[0]).toMatchObject({ repo: REPO, number: 7 });
  });
  it('degrades to unknown resolution when GraphQL is refused', async () => {
    const s = setup({ graphql: () => new Response('{}', { status: 404 }) });
    await addPublicRepo(s.ctx, { repo: REPO });
    const out = await runSync(s.ctx, { type: 'reconcile', deadline: NOW + 300_000 });
    expect(out.repos[0]).toMatchObject({ status: 'ok' });
    expect(s.logs).toContainEqual(expect.objectContaining({ event: 'resolution_unavailable', repo: REPO }));
    expect(s.db.rows('threads').find((t) => String(t.id).endsWith(':inline:101'))).toMatchObject({ resolved: false });
    expect(s.db.rows('repos')[0]).toMatchObject({ sync_state: 'done', last_error: null });
  });
  it('uses another installation when the stored one is gone', async () => {
    const s = setup({ seed: { repos: [{ full_name: REPO, source: 'github', external: true, included: true, access_state: 'ok', installation_id: 7 }] } });
    await runSync(s.ctx, { type: 'reconcile', deadline: NOW + 300_000 });
    expect(s.tokens).toEqual([42]);
  });
  it('the installation repo list never marks external repos as lost or overwrites them', async () => {
    const s = setup({ seed: { repos: [{ full_name: REPO, source: 'github', external: true, included: true, access_state: 'ok', installation_id: 42 }] } });
    expect(await syncInstallationRepos(s.ctx, 42)).toEqual({ accessible: 0, added: 0, lost: 0 });
    expect(s.db.rows('repos')[0]).toMatchObject({ access_state: 'ok', included: true });
  });
});
describe('removePublicRepo', () => {
  it('deletes an external repo and its synced data, but refuses installed repos', async () => {
    const s = setup({ seed: { repos: [{ full_name: 'acme/a', source: 'github', external: false }] } });
    await addPublicRepo(s.ctx, { repo: REPO });
    await runSync(s.ctx, { type: 'backfill', deadline: NOW + 300_000 });
    expect(s.db.rows('comments').length).toBeGreaterThan(0);
    expect(await removePublicRepo(s.ctx, { repo: REPO })).toMatchObject({ statusCode: 200 });
    for (const t of ['threads', 'comments', 'pull_requests']) expect(s.db.rows(t)).toHaveLength(0);
    expect(s.db.rows('repos').map((r) => r.full_name)).toEqual(['acme/a']);
    expect((await removePublicRepo(s.ctx, { repo: 'acme/a' })).statusCode).toBe(403);
    expect((await removePublicRepo(s.ctx, { repo: 'octo/none' })).statusCode).toBe(404);
  });
});
