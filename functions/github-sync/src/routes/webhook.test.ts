import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createConfigLoader } from '../config';
import { createHandler, type Deps } from '../handler';
import { fakeDb } from '../testing/fakeDb';
import { fakeFetch, jsonRes, keys } from '../testing/fakeGithub';
import { BODY_SECRET, continuumPull, inlineReply, inlineRoot, issueComment, pull, reviewThread, BOT } from '../../tests/fixtures/github';
type Rec = Record<string, unknown>;
const SECRET = 'whsec';
const NOW = Date.parse('2026-02-01T00:00:00Z');
const repoRow = (name: string, extra: Rec = {}): Rec => ({ full_name: name, source: 'github', included: true, access_state: 'ok', archived: false, installation_id: 42, ...extra });
function setup(seed: Record<string, Rec[]> = {}) {
  const backend = fakeDb({ repos: [repoRow('acme/a'), repoRow('acme/off', { included: false })], github_installations: [{ installation_id: 42 }], ...seed });
  const gh = fakeFetch({
    'POST /app/installations/42/access_tokens': () => jsonRes({ token: 'inst', expires_at: new Date(NOW + 3600_000).toISOString() }, { status: 201 }),
    'GET /repos/acme/a/pulls/7': () => jsonRes(pull(7, 'open')),
    'GET /repos/acme/a/issues/12/comments': () => jsonRes([issueComment(950, 12, 'pull', { login: 'dev-one', type: 'User' }, 'Invented reply', '2026-01-11T00:00:00Z')]),
    'GET /repos/acme/a/pulls/12/reviews': () => jsonRes([]),
    'GET /repos/acme/a/pulls/12/comments': () => jsonRes([]),
    'GET /repos/acme/a/pulls/comments?': () => jsonRes([inlineRoot(101, 7, BODY_SECRET, '2026-01-10T00:00:00Z')]),
    'GET /repos/acme/a/issues/comments?': () => jsonRes([]),
    'POST /graphql': () => jsonRes({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [reviewThread(101)] } } } } }),
    'GET /installation/repositories': () => jsonRes({ repositories: [{ id: 1, full_name: 'acme/a' }, { id: 2, full_name: 'acme/off' }] }),
  });
  const deps: Deps = {
    secrets: createConfigLoader(async (n) => (n.endsWith('private-key') ? keys.privateKey : n.endsWith('webhook-secret') ? SECRET : '99'), '/p'),
    service: async () => backend.db,
    user: async () => fakeDb({}, { whoami: { is_admin: true } }).db,
    fetch: gh.fetch,
    appSlug: 'app',
    now: () => NOW,
    log: () => undefined,
  };
  return { handler: createHandler(deps), backend, gh };
}
let delivery = 0;
function hook(h: ReturnType<typeof setup>['handler'], event: string, payload: unknown, opts: { secret?: string; id?: string | null; sig?: string } = {}) {
  const body = JSON.stringify(payload);
  const sig = opts.sig ?? `sha256=${createHmac('sha256', opts.secret ?? SECRET).update(body).digest('hex')}`;
  const headers: Record<string, string> = { 'x-hub-signature-256': sig, 'x-github-event': event };
  if (opts.id !== null) headers['x-github-delivery'] = opts.id ?? `d${++delivery}`;
  return h({ requestContext: { http: { method: 'POST', path: '/webhook' } }, headers, body });
}
const dataWrites = (s: ReturnType<typeof setup>) => s.backend.writes.filter((w) => /threads|comments|pull_requests|repos|webhook_deliveries/.test(w));
const comment = (id: number, extra: Rec = {}) => inlineRoot(id, 7, BODY_SECRET, '2026-01-10T00:00:00Z', extra);
describe('webhook signature', () => {
  it('rejects bad, missing and tampered signatures with 401 and writes no data', async () => {
    const s = setup();
    const payload = { action: 'created', repository: { full_name: 'acme/a' }, comment: comment(101), pull_request: pull(7, 'open') };
    for (const opts of [{ secret: 'wrong' }, { sig: '' }, { sig: 'sha256=zz' }, { sig: 'sha1=abc' }]) {
      expect((await hook(s.handler, 'pull_request_review_comment', payload, opts)).statusCode).toBe(401);
    }
    const good = createHmac('sha256', SECRET).update(JSON.stringify(payload)).digest('hex');
    const tampered = await s.handler({
      requestContext: { http: { method: 'POST', path: '/webhook' } },
      headers: { 'x-hub-signature-256': `sha256=${good}`, 'x-github-event': 'pull_request_review_comment', 'x-github-delivery': 'x' },
      body: JSON.stringify({ ...payload, action: 'edited' }),
    });
    expect(tampered.statusCode).toBe(401);
    expect(dataWrites(s)).toEqual([]);
    expect(s.backend.rows('threads')).toEqual([]);
    expect(s.gh.calls).toEqual([]);
    // Rejections are logged, not stored: a flood of bad signatures must not grow sync_runs.
    expect(s.backend.writes).toEqual([]);
    expect(s.backend.rows('sync_runs')).toEqual([]);
  });
  it('validates the signature on raw bytes of a base64 body', async () => {
    const s = setup();
    const body = JSON.stringify({ zen: 'x' });
    const sig = `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`;
    const r = await s.handler({
      requestContext: { http: { method: 'POST', path: '/webhook' } },
      headers: { 'X-Hub-Signature-256': sig, 'X-GitHub-Event': 'ping', 'X-GitHub-Delivery': 'b64' },
      body: Buffer.from(body).toString('base64'),
      isBase64Encoded: true,
    });
    expect(r.statusCode).toBe(202);
  });
});
describe('webhook events', () => {
  it('processes a good delivery once; a replayed delivery id is a no-op', async () => {
    const s = setup();
    const payload = { action: 'created', repository: { full_name: 'acme/a' }, comment: comment(101), pull_request: pull(7, 'open') };
    expect((await hook(s.handler, 'pull_request_review_comment', payload, { id: 'dlv-1' })).statusCode).toBe(202);
    expect(s.backend.rows('comments')).toHaveLength(1);
    expect(s.backend.rows('threads')[0]).toMatchObject({ id: 'acme/a#7:inline:101', resolved: false });
    expect(s.backend.rows('pull_requests')).toHaveLength(1);
    expect(s.backend.rows('webhook_deliveries')).toEqual([{ delivery_id: 'dlv-1', received_at: '2026-02-01T00:00:00.000Z', event: 'pull_request_review_comment' }]);
    const before = JSON.stringify([s.backend.writes, s.gh.calls.length]);
    const again = await hook(s.handler, 'pull_request_review_comment', payload, { id: 'dlv-1' });
    expect(again.statusCode).toBe(200);
    expect(JSON.parse(again.body)).toEqual({ duplicate: true });
    expect(JSON.stringify([s.backend.writes, s.gh.calls.length])).toBe(before);
  });
  it('requires a delivery id and ignores unknown events and excluded repos', async () => {
    const s = setup();
    expect((await hook(s.handler, 'pull_request_review_comment', {}, { id: null })).statusCode).toBe(400);
    expect((await hook(s.handler, 'star', { action: 'created' })).statusCode).toBe(202);
    const excluded = { action: 'created', repository: { full_name: 'acme/off' }, comment: comment(101), pull_request: pull(7, 'open') };
    expect((await hook(s.handler, 'pull_request_review_comment', excluded)).statusCode).toBe(202);
    const unknown = { ...excluded, repository: { full_name: 'acme/never' } };
    expect((await hook(s.handler, 'pull_request_review_comment', unknown)).statusCode).toBe(202);
    expect(s.backend.rows('comments')).toEqual([]);
    expect(s.gh.calls).toEqual([]);
  });
  it('soft-deletes a comment on a deleted event and recomputes the first dev reply', async () => {
    const s = setup();
    await hook(s.handler, 'pull_request_review_comment', { action: 'created', repository: { full_name: 'acme/a' }, comment: comment(101), pull_request: pull(7, 'open') });
    const reply = inlineReply(102, 7, 101, 'ok', '2026-01-11T00:00:00Z');
    await hook(s.handler, 'pull_request_review_comment', { action: 'created', repository: { full_name: 'acme/a' }, comment: reply, pull_request: pull(7, 'open') });
    expect(s.backend.rows('threads')[0]).toMatchObject({ first_dev_reply_at: '2026-01-11T00:00:00Z' });
    await hook(s.handler, 'pull_request_review_comment', { action: 'deleted', repository: { full_name: 'acme/a' }, comment: reply, pull_request: pull(7, 'open') });
    expect(s.backend.rows('comments').find((c) => c.github_id === 102)).toMatchObject({ deleted: true });
    expect(s.backend.rows('threads')[0]).toMatchObject({ first_dev_reply_at: null });
  });
  it('a comment by a listed account is stored as other_bot and sets no first dev reply', async () => {
    const s = setup({ app_config: [{ id: 'singleton', non_developer_accounts: ['dev-one'] }] });
    const base = { repository: { full_name: 'acme/a' }, pull_request: pull(7, 'open') };
    await hook(s.handler, 'pull_request_review_comment', { ...base, action: 'created', comment: comment(101) });
    await hook(s.handler, 'pull_request_review_comment', { ...base, action: 'created', comment: inlineReply(102, 7, 101, 'ok', '2026-01-11T00:00:00Z') });
    expect(s.backend.rows('comments').find((c) => c.github_id === 102)).toMatchObject({ role: 'other_bot' });
    expect(s.backend.rows('threads')[0]).toMatchObject({ first_dev_reply_at: null });
  });
  it('an edited comment updates the stored body', async () => {
    const s = setup();
    const base = { repository: { full_name: 'acme/a' }, pull_request: pull(7, 'open') };
    await hook(s.handler, 'pull_request_review_comment', { ...base, action: 'created', comment: comment(101) });
    await hook(s.handler, 'pull_request_review_comment', { ...base, action: 'edited', comment: comment(101, { body: 'Edited: low risk', updated_at: '2026-01-14T00:00:00Z' }) });
    expect(s.backend.rows('comments')[0]).toMatchObject({ body: 'Edited: low risk', updated_at: '2026-01-14T00:00:00Z' });
    expect(s.backend.rows('comments')).toHaveLength(1);
  });
  it('handles issue_comment on a PR and ignores it on a plain issue', async () => {
    const s = setup();
    const c = issueComment(201, 7, 'pull', BOT, 'Summary', '2026-01-10T00:00:00Z');
    await hook(s.handler, 'issue_comment', { action: 'created', repository: { full_name: 'acme/a' }, issue: { pull_request: {} }, comment: c });
    expect(s.backend.rows('threads')[0]).toMatchObject({ id: 'acme/a#7:conversation', kind: 'conversation' });
    const plain = issueComment(202, 9, 'issues', BOT, 'x', '2026-01-10T00:00:00Z');
    await hook(s.handler, 'issue_comment', { action: 'created', repository: { full_name: 'acme/a' }, issue: {}, comment: plain });
    expect(s.backend.rows('comments')).toHaveLength(1);
  });
  it('flips thread resolution on resolved and unresolved events', async () => {
    const s = setup();
    const base = { repository: { full_name: 'acme/a' }, pull_request: pull(7, 'merged'), thread: { comments: [{ id: 101 }] } };
    await hook(s.handler, 'pull_request_review_comment', { ...base, action: 'created', comment: comment(101) });
    await hook(s.handler, 'pull_request_review_thread', { ...base, action: 'resolved', sender: { login: 'dev-one' } });
    expect(s.backend.rows('threads')[0]).toMatchObject({ resolved: true, resolved_state: 'resolved', resolved_by: 'dev-one', resolved_by_kind: 'person' });
    expect(s.backend.rows('pull_requests')[0]).toMatchObject({ state: 'merged', merged_with_open_finding: false });
    await hook(s.handler, 'pull_request_review_thread', { ...base, action: 'unresolved', sender: { login: 'dev-one' } });
    expect(s.backend.rows('threads')[0]).toMatchObject({ resolved: false, resolved_state: 'open', resolved_by: null });
    expect(s.backend.rows('pull_requests')[0]).toMatchObject({ merged_with_open_finding: true });
  });
  it('updates PR metadata on pull_request only for PRs with Aikido threads', async () => {
    const s = setup();
    const base = { action: 'closed', repository: { full_name: 'acme/a' }, pull_request: pull(7, 'merged') };
    await hook(s.handler, 'pull_request', base);
    expect(s.backend.rows('pull_requests')).toEqual([]);
    await hook(s.handler, 'pull_request_review_comment', { ...base, action: 'created', comment: comment(101) });
    await hook(s.handler, 'pull_request', base);
    expect(s.backend.rows('pull_requests')[0]).toMatchObject({ state: 'merged', merged_with_open_finding: true });
  });
});
describe('reconcile and backfill routes', () => {
  it('a scheduler event syncs only included repos', async () => {
    const s = setup();
    const r = await s.handler({ source: 'aws.scheduler' });
    const body = JSON.parse(r.body);
    expect(body.repos.map((x: { repo: string }) => x.repo)).toEqual(['acme/a']);
    expect(s.gh.calls.some((c) => c.url.includes('/repos/acme/off'))).toBe(false);
  });
  it('the time budget returns partial with the remaining repos and a second call completes', async () => {
    const s = setup();
    const ctx = (ms: number) => ({ getRemainingTimeInMillis: () => ms });
    const ev = { requestContext: { http: { method: 'POST', path: '/sync/backfill' } }, headers: { authorization: 'Bearer h.' + Buffer.from('{"sub":"u1"}').toString('base64url') + '.s' }, body: '{}' };
    const first = JSON.parse((await s.handler(ev, ctx(10_000))).body);
    expect(first).toMatchObject({ status: 'partial', repos: [], remaining: ['acme/a'] });
    const second = JSON.parse((await s.handler({ ...ev, body: JSON.stringify({ repos: first.remaining }) }, ctx(280_000))).body);
    expect(second).toMatchObject({ status: 'ok', remaining: [] });
    expect(s.backend.rows('threads')).toHaveLength(1);
  });
  it('backfill rejects invalid bodies and requires admin auth', async () => {
    const s = setup();
    const ev = (headers: Record<string, string>, body: string) => ({ requestContext: { http: { method: 'POST', path: '/sync/backfill' } }, headers, body });
    expect((await s.handler(ev({}, '{}'))).statusCode).toBe(401);
    const auth = { authorization: 'Bearer h.' + Buffer.from('{"sub":"u1"}').toString('base64url') + '.s' };
    expect((await s.handler(ev(auth, '{"repos":"x"}'))).statusCode).toBe(400);
    expect((await s.handler(ev(auth, '[]'))).statusCode).toBe(400);
  });
});
describe('Continuum pull request events', () => {
  const evt = (pr: unknown, action = 'opened') => ({ action, repository: { full_name: 'acme/a' }, pull_request: pr });
  it('creates the thread when the bot opens a PR and resolves it when it is merged', async () => {
    const s = setup();
    expect((await hook(s.handler, 'pull_request', evt(continuumPull(12)))).statusCode).toBe(202);
    expect(s.backend.rows('threads')).toEqual([expect.objectContaining({ id: 'acme/a#12:pull_request:continuum', resolved: false, severity: 'high' })]);
    const merged = continuumPull(12, { state: 'merged', mergedBy: { login: 'dev-one', type: 'User' } });
    await hook(s.handler, 'pull_request', evt(merged, 'closed'));
    expect(s.backend.rows('threads')).toEqual([expect.objectContaining({ resolved: true, resolved_by: 'dev-one', resolved_at: '2026-01-20T00:00:00Z' })]);
    expect(s.backend.rows('pull_requests')).toEqual([expect.objectContaining({ number: 12, state: 'merged' })]);
  });
  it('ignores a PR opened by a person', async () => {
    const s = setup();
    expect((await hook(s.handler, 'pull_request', evt(pull(13, 'open')))).statusCode).toBe(202);
    expect(s.backend.rows('threads')).toEqual([]);
  });
  it('adds a human issue comment on the PR to its pull_request thread', async () => {
    const s = setup();
    await hook(s.handler, 'pull_request', evt(continuumPull(12)));
    const c = issueComment(950, 12, 'pull', { login: 'dev-one', type: 'User' }, 'Invented reply', '2026-01-11T00:00:00Z');
    const r = await hook(s.handler, 'issue_comment', { action: 'created', repository: { full_name: 'acme/a' }, issue: { number: 12, pull_request: {} }, comment: c });
    expect(r.statusCode).toBe(202);
    expect(s.backend.rows('threads')).toEqual([expect.objectContaining({ id: 'acme/a#12:pull_request:continuum', first_dev_reply_at: '2026-01-11T00:00:00Z' })]);
    expect(s.backend.rows('comments').filter((x) => x.github_id === 950)).toHaveLength(1);
  });
});
