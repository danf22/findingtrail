import { describe, expect, it } from 'vitest';
import { DEFAULT_TOOLS } from '@findingtrail/domain';
import type { Ctx } from '../context';
import { createGithubClient } from '../github/client';
import { fakeDb } from '../testing/fakeDb';
import { fakeFetch, jsonRes } from '../testing/fakeGithub';
import { CONTINUUM, DEV, continuumPull, inlineReply, issueComment, pull, review } from '../../tests/fixtures/github';
import { MAX_BODY_CHARS, TRUNCATED_NOTE } from './map';
import { listToolPulls } from './pullrequests';
import { runSync } from './repo';
type Rec = Record<string, unknown>;
const NOW = Date.parse('2026-02-01T00:00:00Z');
const A: Rec = { full_name: 'acme/a', source: 'github', included: true, access_state: 'ok', archived: false, installation_id: 42 };
const ROOT = (pullId: number) => -(1e13 + pullId);
interface Opts {
  pulls?: (n: number) => Response;
  routes?: Record<string, () => Response>;
  seed?: Record<string, Rec[]>;
  tools?: unknown;
}
function setup(o: Opts = {}) {
  const db = fakeDb({
    app_config: [{ id: 'singleton', history_start: '2026-01-01T00:00:00Z', ...(o.tools ? { tools: o.tools } : {}) }],
    repos: [A],
    ...o.seed,
  });
  const gh = fakeFetch({
    'GET /repos/acme/a/pulls?': (_c, n) => (o.pulls ? o.pulls(n) : jsonRes([])),
    'GET /repos/acme/a/pulls/comments?': () => jsonRes([]),
    'GET /repos/acme/a/issues/comments?': () => jsonRes([]),
    // Per-PR reads default to empty; a test overrides the ones it cares about.
    ...Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => i + 1).flatMap((n) => [
        [`GET /repos/acme/a/issues/${n}/comments`, () => jsonRes([])],
        [`GET /repos/acme/a/pulls/${n}/reviews`, () => jsonRes([])],
        [`GET /repos/acme/a/pulls/${n}/comments`, () => jsonRes([])],
      ]),
    ),
    ...o.routes,
  });
  const logs: Rec[] = [];
  const ctx = {
    service: db.db,
    now: () => NOW,
    log: (e: Rec) => logs.push(e),
    installationClient: () => createGithubClient({ fetch: gh.fetch, token: async () => 't', sleep: async () => undefined, now: () => NOW }),
  } as unknown as Ctx;
  return { ctx, db, gh, logs };
}
const run = (s: ReturnType<typeof setup>) => runSync(s.ctx, { type: 'backfill', deadline: NOW + 300_000 });
const thread = (s: ReturnType<typeof setup>, id: string) => s.db.rows('threads').find((t) => t.id === id);
const TID = (n: number) => `acme/a#${n}:pull_request:continuum`;
describe('Continuum pull request discovery', () => {
  it('stores a thread, a negative-id root comment and a pull_requests row for a PR without comments', async () => {
    const s = setup({ pulls: () => jsonRes([continuumPull(1)]) });
    const r = await run(s);
    expect(r.repos[0]).toMatchObject({ status: 'ok', threads: 1, comments: 1 });
    expect(thread(s, TID(1))).toMatchObject({
      kind: 'pull_request', tool: 'continuum', finding_type: 'sast', severity: 'high', resolved: false, resolved_state: 'open',
      resolved_at: null, first_dev_reply_at: null, created_at: '2026-01-09T00:00:00Z',
    });
    expect(s.db.rows('comments')).toEqual([expect.objectContaining({ github_id: ROOT(5001), thread_id: TID(1), role: 'aikido', author: 'aws-continuum[bot]' })]);
    expect(s.db.rows('pull_requests')).toEqual([expect.objectContaining({ repo: 'acme/a', number: 1, state: 'open', merged_with_open_finding: false })]);
  });
  it('resolves a merged PR with merged_at and merged_by, read from the single PR when the list lacks it', async () => {
    const merged = { ...continuumPull(2, { state: 'merged' }), merged_by: undefined };
    const s = setup({
      pulls: () => jsonRes([merged]),
      routes: { 'GET /repos/acme/a/pulls/2': () => jsonRes(continuumPull(2, { state: 'merged', mergedBy: { login: 'dev-one', type: 'User' } })) },
    });
    await run(s);
    expect(thread(s, TID(2))).toMatchObject({
      resolved: true, resolved_state: 'resolved', resolved_at: '2026-01-20T00:00:00Z', resolved_by: 'dev-one', resolved_by_kind: 'person',
    });
    expect(s.db.rows('pull_requests')[0]).toMatchObject({ state: 'merged', merged_with_open_finding: false });
  });
  it('keeps a closed unmerged PR unresolved with PR state closed', async () => {
    const s = setup({ pulls: () => jsonRes([continuumPull(3, { state: 'closed' })]) });
    await run(s);
    expect(thread(s, TID(3))).toMatchObject({ resolved: false, resolved_state: 'open', resolved_by: null, resolved_at: null });
    expect(s.db.rows('pull_requests')[0]).toMatchObject({ state: 'closed' });
  });
  it('counts a human issue comment, review and inline comment as the first dev reply, each in this thread only', async () => {
    for (const kind of ['issue', 'review', 'inline'] as const) {
      const s = setup({
        pulls: () => jsonRes([continuumPull(4)]),
        routes: {
          'GET /repos/acme/a/issues/4/comments': () => jsonRes(kind === 'issue' ? [issueComment(901, 4, 'pull', DEV, 'Looks right', '2026-01-11T00:00:00Z')] : []),
          'GET /repos/acme/a/pulls/4/reviews': () => jsonRes(kind === 'review' ? [review(77, DEV, 'APPROVED', '', '2026-01-11T00:00:00Z')] : []),
          'GET /repos/acme/a/pulls/4/comments': () => jsonRes(kind === 'inline' ? [inlineReply(903, 4, 0, 'Please rename', '2026-01-11T00:00:00Z', { in_reply_to_id: null })] : []),
        },
      });
      await run(s);
      expect(thread(s, TID(4))).toMatchObject({ first_dev_reply_at: '2026-01-11T00:00:00Z' });
      const rows = s.db.rows('comments');
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((c) => c.github_id)).size).toBe(2);
      expect(rows.every((c) => c.thread_id === TID(4))).toBe(true);
      expect(s.db.rows('threads').map((t) => t.id)).toEqual([TID(4)]);
      if (kind === 'review') expect(rows.find((c) => c.role === 'dev')).toMatchObject({ github_id: -(2e13 + 77), body: '[review: approved]' });
    }
  });
  it('skips an inline comment that replies inside a stored scanner thread', async () => {
    const s = setup({
      pulls: () => jsonRes([continuumPull(5)]),
      seed: { threads: [{ id: 'acme/a#5:inline:300', repo: 'acme/a', pr_number: 5, kind: 'inline', tool: 'aikido', resolved: false }] },
      routes: { 'GET /repos/acme/a/pulls/5/comments': () => jsonRes([inlineReply(301, 5, 300, 'Will fix', '2026-01-11T00:00:00Z')]) },
    });
    await run(s);
    expect(s.db.rows('comments').map((c) => c.github_id)).toEqual([ROOT(5005)]);
    expect(thread(s, TID(5))).toMatchObject({ first_dev_reply_at: null });
  });
  it('ignores pending reviews and bot-only comments', async () => {
    const s = setup({
      pulls: () => jsonRes([continuumPull(6)]),
      routes: {
        'GET /repos/acme/a/pulls/6/reviews': () => jsonRes([review(80, DEV, 'PENDING', 'draft', '2026-01-11T00:00:00Z'), review(81, CONTINUUM, 'COMMENTED', 'bot note', '2026-01-12T00:00:00Z')]),
      },
    });
    await run(s);
    expect(s.db.rows('comments')).toHaveLength(2);
    expect(thread(s, TID(6))).toMatchObject({ first_dev_reply_at: null });
  });
  it('caps a huge description and falls back to the title when it is empty', async () => {
    const s = setup({ pulls: () => jsonRes([continuumPull(7, { body: 'x'.repeat(MAX_BODY_CHARS + 50) }), continuumPull(8, { body: '' })]) });
    await run(s);
    const roots = s.db.rows('comments');
    const big = roots.find((c) => c.github_id === ROOT(5007))!;
    expect(String(big.body).length).toBe(MAX_BODY_CHARS + TRUNCATED_NOTE.length);
    expect(roots.find((c) => c.github_id === ROOT(5008))).toMatchObject({ body: 'invented issue 8' });
    expect(thread(s, TID(8))).toMatchObject({ severity: 'unknown' });
  });
  it('is idempotent and keeps a stored classification', async () => {
    const s = setup({ pulls: () => jsonRes([continuumPull(1)]) });
    await run(s);
    s.db.rows('threads')[0]!.classification = { label: 'kept' };
    const before = JSON.stringify([s.db.rows('comments'), s.db.rows('pull_requests')]);
    await run(s);
    expect(JSON.stringify([s.db.rows('comments'), s.db.rows('pull_requests')])).toBe(before);
    expect(s.db.rows('threads')).toHaveLength(1);
    expect(thread(s, TID(1))).toMatchObject({ classification: { label: 'kept' } });
  });
  it('ignores PRs of other authors', async () => {
    const s = setup({ pulls: () => jsonRes([pull(9, 'open'), { ...continuumPull(10), user: { login: 'aws-continuum', type: 'User' } }]) });
    await run(s);
    expect(s.db.rows('threads')).toEqual([]);
  });
  it('makes no pulls list call when the tool is disabled', async () => {
    const s = setup({ tools: DEFAULT_TOOLS.map((t) => (t.id === 'continuum' ? { ...t, enabled: false } : t)), pulls: () => jsonRes([continuumPull(1)]) });
    await run(s);
    expect(s.gh.calls.filter((c) => /\/pulls\?/.test(c.url))).toEqual([]);
    expect(s.db.rows('threads')).toEqual([]);
  });
  it('logs a discovery failure without a body and still syncs the repo', async () => {
    const s = setup({ pulls: () => new Response('{}', { status: 404 }) });
    const r = await run(s);
    expect(r.repos[0]).toMatchObject({ status: 'ok' });
    expect(s.logs).toContainEqual({ event: 'continuum_discovery_failed', repo: 'acme/a', code: expect.any(String) });
  });
});
describe('listToolPulls', () => {
  const env = (calls: number[], pages: unknown[][]) => {
    const gh = fakeFetch({ 'GET /repos/acme/a/pulls?': (_c, n) => (calls.push(n), jsonRes(pages[n - 1] ?? [])) });
    return {
      tools: DEFAULT_TOOLS,
      historyStart: null,
      gitlabAccounts: [], nonDevelopers: [],
      guard: () => undefined,
      gh: createGithubClient({ fetch: gh.fetch, token: async () => 't', sleep: async () => undefined, now: () => NOW }),
    };
  };
  const filler = (from: number, updated: string) => Array.from({ length: 100 }, (_, i) => ({ ...pull(from + i, 'open'), updated_at: updated }));
  it('stops at the first page that reaches the cursor and keeps only newer tool PRs', async () => {
    const calls: number[] = [];
    const page1 = [...filler(100, '2026-01-20T00:00:00Z').slice(0, 98), continuumPull(1, { updated: '2026-01-25T00:00:00Z' }), continuumPull(2, { updated: '2025-12-01T00:00:00Z' })];
    const out = await listToolPulls(env(calls, [page1, [continuumPull(3)]]), 'acme/a', '2026-01-15T00:00:00Z');
    expect(out.map((p) => p.number)).toEqual([1]);
    expect(calls).toEqual([1]);
  });
  it('reads at most 10 pages', async () => {
    const calls: number[] = [];
    const pages = Array.from({ length: 12 }, (_, i) => [...filler(1000 * (i + 1), '2026-01-20T00:00:00Z').slice(0, 99), continuumPull(i + 1, { updated: '2026-01-20T00:00:00Z' })]);
    const out = await listToolPulls(env(calls, pages), 'acme/a', null);
    expect(calls).toHaveLength(10);
    expect(out).toHaveLength(10);
  });
});
