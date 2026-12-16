import { describe, expect, it } from 'vitest';
import { DEFAULT_TOOLS } from '@findingtrail/domain';
import type { Ctx } from '../context';
import { createGithubClient } from '../github/client';
import { fakeDb } from '../testing/fakeDb';
import { fakeFetch, jsonRes } from '../testing/fakeGithub';
import { BODY_SAST, BODY_SECRET, inlineReply, inlineRoot, issueComment, pull, reviewThread, BOT, DEV } from '../../tests/fixtures/github';
import { MAX_BODY_CHARS, TRUNCATED_NOTE } from './map';
import { runSync } from './repo';
import { clearAdvisoryCache } from './advisories';
type Rec = Record<string, unknown>;
const NOW = Date.parse('2026-02-01T00:00:00Z');
const A: Rec = { full_name: 'acme/a', source: 'github', included: true, access_state: 'ok', archived: false, installation_id: 42 };
const link = (path: string) => ({ link: `<https://api.github.com${path}>; rel="next"` });
interface Opts {
  repos?: Rec[];
  inline?: (n: number) => Response;
  issue?: () => Response;
  graphql?: (vars: Rec) => Response;
  extra?: Record<string, () => Response>;
  seed?: Record<string, Rec[]>;
}
/** Default data: PR 7 (merged) with root 101 + dev reply 102, an unresolved root 104 and a conversation thread; PR 8 (open) with root 103. */
function setup(o: Opts = {}) {
  clearAdvisoryCache();
  const db = fakeDb({
    app_config: [{ id: 'singleton', history_start: '2026-01-01T00:00:00Z' }],
    repos: o.repos ?? [A],
    ...o.seed,
  });
  const gh = fakeFetch({
    'GET /repos/acme/a/pulls/comments?': (_c, n) => (o.inline ? o.inline(n) : defaultInline(n)),
    'GET /repos/acme/a/pulls/comments/500': () => jsonRes(inlineRoot(500, 7, BODY_SECRET, '2025-12-01T00:00:00Z')),
    'GET /repos/acme/a/issues/comments?': () =>
      o.issue ? o.issue() : jsonRes([
        issueComment(201, 7, 'pull', BOT, 'Summary of findings', '2026-01-10T00:00:00Z'),
        issueComment(202, 9, 'issues', BOT, 'Not a PR', '2026-01-10T00:00:00Z'),
      ]),
    'GET /repos/acme/a/pulls?': () => jsonRes([]),
    'GET /repos/acme/a/pulls/7': () => jsonRes(pull(7, 'merged')),
    'GET /repos/acme/a/pulls/8': () => jsonRes(pull(8, 'open')),
    'POST /graphql': (c) => (o.graphql ? o.graphql(JSON.parse(c.body!).variables) : defaultGraphql(JSON.parse(c.body!).variables)),
    ...Object.fromEntries(Object.entries(o.extra ?? {}).map(([k, v]) => [k, v])),
    'GET /repos/acme/b/': () => jsonRes([]),
  });
  const logs: Rec[] = [];
  const sleeps: number[] = [];
  const clock = { now: NOW };
  const ctx = {
    service: db.db,
    now: () => clock.now,
    log: (e: Rec) => logs.push(e),
    installationClient: () =>
      createGithubClient({ fetch: gh.fetch, token: async () => 't', sleep: async (ms) => void sleeps.push(ms), now: () => clock.now }),
  } as unknown as Ctx;
  return { ctx, db, gh, logs, sleeps, clock };
}
function defaultInline(n: number) {
  if (n === 1)
    return jsonRes(
      [inlineRoot(101, 7, BODY_SECRET, '2026-01-10T00:00:00Z'), inlineReply(102, 7, 101, 'Will fix, thanks', '2026-01-11T00:00:00Z', { updated_at: '2026-01-11T00:00:00Z' })],
      { headers: link('/repos/acme/a/pulls/comments?page=2') },
    );
  return jsonRes([inlineRoot(103, 8, BODY_SAST, '2026-01-12T00:00:00Z'), inlineRoot(104, 7, BODY_SAST, '2026-01-13T00:00:00Z')]);
}
function defaultGraphql(v: Rec) {
  const page = (nodes: unknown[], next: string | null) =>
    jsonRes({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: next !== null, endCursor: next }, nodes } } } } });
  if (v.number === 7) {
    return v.after ? page([reviewThread(101, { resolved: true, by: 'dev-one' })], null) : page([reviewThread(999)], 'c1');
  }
  return page([reviewThread(103, { resolved: true, by: 'aikido-security[bot]', outdated: true })], null);
}
const run = (s: ReturnType<typeof setup>, o: Partial<Parameters<typeof runSync>[1]> = {}) =>
  runSync(s.ctx, { type: 'backfill', deadline: NOW + 300_000, ...o });
const snapshot = (s: ReturnType<typeof setup>) =>
  JSON.stringify(['threads', 'comments', 'pull_requests'].map((t) => s.db.rows(t)));
describe('backfill', () => {
  it('reads both endpoints with pagination and since, ignores non-PR issue comments, and builds rows', async () => {
    const s = setup();
    const r = await run(s);
    expect(r).toMatchObject({ status: 'ok', remaining: [] });
    const urls = s.gh.calls.map((c) => c.url);
    expect(urls.filter((u) => u.includes('/pulls/comments?'))).toHaveLength(2);
    expect(urls.find((u) => u.includes('/issues/comments?'))).toContain('since=2026-01-01T00%3A00%3A00Z');
    expect(urls.find((u) => u.includes('/pulls/comments?'))).toMatch(/sort=updated&direction=asc&per_page=100/);
    const threads = s.db.rows('threads');
    expect(threads.map((t) => t.id).sort()).toEqual([
      'acme/a#7:conversation',
      'acme/a#7:inline:101',
      'acme/a#7:inline:104',
      'acme/a#8:inline:103',
    ]);
    const comments = s.db.rows('comments');
    expect(comments.map((c) => c.github_id).sort()).toEqual([101, 102, 103, 104, 201]);
    expect(comments.find((c) => c.github_id === 202)).toBeUndefined();
    expect(comments.find((c) => c.github_id === 102)).toMatchObject({ thread_id: 'acme/a#7:inline:101', role: 'dev' });
    const t101 = threads.find((t) => t.id === 'acme/a#7:inline:101')!;
    expect(t101).toMatchObject({ kind: 'inline', path: 'src/app.ts', line: 10, finding_type: 'secrets', severity: 'high', first_dev_reply_at: '2026-01-11T00:00:00Z' });
    expect(threads.find((t) => t.id === 'acme/a#7:inline:104')).toMatchObject({ finding_type: 'sast', severity: 'medium' });
  });
  it('maps resolution from paginated GraphQL and computes merged_with_open_finding', async () => {
    const s = setup();
    await run(s);
    const t = (id: string) => s.db.rows('threads').find((x) => x.id === id)!;
    expect(t('acme/a#7:inline:101')).toMatchObject({ resolved: true, resolved_state: 'resolved', resolved_by: 'dev-one', resolved_by_kind: 'person' });
    expect(t('acme/a#7:inline:104')).toMatchObject({ resolved: false, resolved_state: 'open' });
    expect(t('acme/a#8:inline:103')).toMatchObject({ resolved: true, resolved_by_kind: 'aikido', outdated: true });
    const gql = s.gh.calls.filter((c) => c.url.endsWith('/graphql') && JSON.parse(c.body!).variables.number === 7);
    expect(gql).toHaveLength(2);
    expect(JSON.parse(gql[1]!.body!).variables.after).toBe('c1');
    const prs = s.db.rows('pull_requests');
    expect(prs.find((p) => p.number === 7)).toMatchObject({ state: 'merged', base_ref: 'main', merged_with_open_finding: true });
    expect(prs.find((p) => p.number === 8)).toMatchObject({ state: 'open', merged_with_open_finding: false });
  });
  it('takes the severity of an AutoFix conversation thread from the PR title', async () => {
    const autofix = "Aikido's automated cron job opened a newer AutoFix. It fixes more: [\\[Aikido\\] Fix 12 security issues in x](https://github.com/acme/a/pull/55)";
    const s = setup({
      issue: () => jsonRes([issueComment(201, 7, 'pull', BOT, autofix, '2026-01-10T00:00:00Z')]),
      extra: { 'GET /repos/acme/a/pulls/7': () => jsonRes({ ...pull(7, 'closed'), title: '[Aikido] Fix 1 critical issue in cross-spawn and 6 other issues' }) },
    });
    await run(s);
    expect(s.db.rows('threads').find((x) => x.id === 'acme/a#7:conversation')).toMatchObject({ finding_type: 'autofix', severity: 'critical', resolved: false });
  });
  it('keeps unknown severity when the AutoFix PR title names none', async () => {
    const autofix = "Aikido's automated cron job opened a newer AutoFix. It fixes more: [\\[Aikido\\] Fix 12 security issues in x](https://github.com/acme/a/pull/55)";
    const s = setup({
      issue: () => jsonRes([issueComment(201, 7, 'pull', BOT, autofix, '2026-01-10T00:00:00Z')]),
      extra: { 'GET /repos/acme/a/pulls/7': () => jsonRes({ ...pull(7, 'closed'), title: '[Aikido] Fix 12 security issues in x' }) },
    });
    await run(s);
    expect(s.db.rows('threads').find((x) => x.id === 'acme/a#7:conversation')).toMatchObject({ finding_type: 'autofix', severity: 'unknown' });
  });
  it('is idempotent: a second run leaves identical rows', async () => {
    const s = setup();
    await run(s);
    const first = snapshot(s);
    const counts = ['threads', 'comments', 'pull_requests'].map((t) => s.db.rows(t).length);
    await run(s);
    expect(snapshot(s)).toBe(first);
    expect(['threads', 'comments', 'pull_requests'].map((t) => s.db.rows(t).length)).toEqual(counts);
  });
  it('stores the cursor (max updated_at minus 60 s) and uses it as since next time', async () => {
    const s = setup();
    await run(s);
    const repo = s.db.rows('repos')[0]!;
    expect(repo).toMatchObject({ sync_state: 'done', last_error: null, cursor: '2026-01-12T23:59:00.000Z' });
    s.gh.calls.length = 0;
    await run(s);
    expect(s.gh.calls.find((c) => c.url.includes('/issues/comments?'))!.url).toContain('since=2026-01-12T23%3A59%3A00.000Z');
  });
  it('records a sync run with counts and no bodies, and never logs bodies', async () => {
    const s = setup();
    await run(s);
    const runRow = s.db.rows('sync_runs')[0]!;
    expect(runRow).toMatchObject({ type: 'backfill', repo: 'acme/a', status: 'ok', progress: { comments: 5, threads: 4 }, errors: [] });
    expect(JSON.stringify(s.logs)).not.toContain('hardcoded');
    expect(JSON.stringify(s.db.rows('sync_runs'))).not.toContain('hardcoded');
  });
  it('does not store masked text: the body is kept as received', async () => {
    const s = setup();
    await run(s);
    expect(s.db.rows('comments').find((c) => c.github_id === 101)!.body).toBe(BODY_SECRET);
  });
});
const SNYK = { login: 'snyk-bot', type: 'Bot' };
const WIZ = { login: 'wiz-demo-tenant-app[bot]', type: 'Bot' };
const SNYK_BODY = 'Snyk checks have failed. 5 issues have been found.\n| | Scan Engine | Critical | High | Medium | Low | Total |\n| :no_entry: | Open Source Security| 0 | 3 | 2 | 0 | [ 5 issues](https://example.test/x) |';
const WIZ_BODY = '<img alt="High" src="https://example.test/high.svg"> **Misconfiguration in main.tf**\n<!-- WizRule-IaC -->';
describe('multiple tools', () => {
  it('creates one conversation thread per tool on the same PR', async () => {
    const s = setup({
      issue: () =>
        jsonRes([
          issueComment(301, 7, 'pull', SNYK, SNYK_BODY, '2026-01-10T00:00:00Z'),
          issueComment(302, 7, 'pull', BOT, "Aikido's automated cron job opened a newer AutoFix.", '2026-01-10T01:00:00Z'),
          issueComment(303, 7, 'pull', DEV, 'Looking at it', '2026-01-10T02:00:00Z'),
        ]),
      inline: () => jsonRes([]),
    });
    await run(s);
    const threads = s.db.rows('threads');
    expect(threads.find((t) => t.id === 'acme/a#7:conversation:snyk')).toMatchObject({ tool: 'snyk', kind: 'conversation', finding_type: 'dependencies', severity: 'high' });
    expect(threads.find((t) => t.id === 'acme/a#7:conversation')).toMatchObject({ tool: 'aikido', kind: 'conversation', finding_type: 'autofix' });
    expect(s.db.rows('comments').find((c) => c.github_id === 303)).toMatchObject({ thread_id: 'acme/a#7:conversation', role: 'dev' });
  });
  it('a later dev comment lands in the thread of the tool that spoke last', async () => {
    const s = setup({
      seed: {
        threads: [{ id: 'acme/a#7:conversation:snyk', repo: 'acme/a', pr_number: 7, kind: 'conversation', tool: 'snyk' }],
        comments: [{ github_id: 301, thread_id: 'acme/a#7:conversation:snyk', author: SNYK.login, role: 'aikido', body: SNYK_BODY, created_at: '2026-01-10T00:00:00Z', updated_at: '2026-01-10T00:00:00Z' }],
      },
      issue: () => jsonRes([issueComment(304, 7, 'pull', DEV, 'Fixed', '2026-01-11T00:00:00Z')]),
      inline: () => jsonRes([]),
    });
    await run(s);
    expect(s.db.rows('comments').find((c) => c.github_id === 304)).toMatchObject({ thread_id: 'acme/a#7:conversation:snyk' });
    expect(s.db.rows('threads').find((t) => t.id === 'acme/a#7:conversation:snyk')).toMatchObject({ tool: 'snyk', first_dev_reply_at: '2026-01-11T00:00:00Z' });
  });
  it('stores tool wiz on an inline thread with the severity from the badge', async () => {
    const s = setup({
      inline: () => jsonRes([inlineRoot(401, 7, WIZ_BODY, '2026-01-10T00:00:00Z', { user: WIZ, path: 'infra/main.tf' })]),
      issue: () => jsonRes([]),
    });
    await run(s);
    expect(s.db.rows('threads').find((t) => t.id === 'acme/a#7:inline:401')).toMatchObject({ tool: 'wiz', finding_type: 'iac', severity: 'high' });
  });
  describe('dependabot', () => {
    const DEPENDABOT = { login: 'dependabot[bot]', type: 'Bot' };
    const tools = DEFAULT_TOOLS.map((t) => (t.id === 'dependabot' ? { ...t, enabled: true } : t));
    const advisories = (v: Rec) =>
      v.p === 'nanoid'
        ? jsonRes({ data: { securityVulnerabilities: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
            { package: { ecosystem: 'NPM', name: 'nanoid' }, vulnerableVersionRange: '< 3.3.8', advisory: { ghsaId: 'GHSA-mwcw', severity: 'MODERATE', withdrawnAt: null } },
            { package: { ecosystem: 'NPM', name: 'nanoid' }, vulnerableVersionRange: '>= 3.0.0, < 3.3.20', advisory: { ghsaId: 'GHSA-high', severity: 'HIGH', withdrawnAt: null } },
            { package: { ecosystem: 'NPM', name: 'nanoid' }, vulnerableVersionRange: '< 2.0.0', advisory: { ghsaId: 'GHSA-old', severity: 'CRITICAL', withdrawnAt: null } },
          ] } } })
        : v.p === 'broken'
          ? new Response('{}', { status: 502 })
          : v.p
            ? jsonRes({ data: { securityVulnerabilities: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } })
            : defaultGraphql(v);
    const setupDependabot = (body: string) =>
      setup({
        seed: { app_config: [{ id: 'singleton', history_start: '2026-01-01T00:00:00Z', tools }] },
        issue: () => jsonRes([issueComment(501, 7, 'pull', DEPENDABOT, 'Looks like nanoid is up-to-date now, so this is no longer needed.', '2026-01-10T00:00:00Z')]),
        inline: () => jsonRes([]),
        graphql: advisories,
        extra: { 'GET /repos/acme/a/pulls/7': () => jsonRes({ ...pull(7, 'closed'), title: 'Bump a package', body, head: { ref: 'dependabot/npm_and_yarn/x' } }) },
      });
    it('takes the severity from the GitHub advisories the bump fixes', async () => {
      const s = setupDependabot('Bumps [nanoid](https://github.com/ai/nanoid) from 3.3.7 to 3.3.20.');
      await run(s);
      expect(s.db.rows('threads').find((t) => t.id === 'acme/a#7:conversation:dependabot')).toMatchObject({ finding_type: 'dependencies', severity: 'high' });
      const q = s.gh.calls.find((c) => c.body?.includes('securityVulnerabilities'));
      expect(JSON.parse(q!.body!).variables).toMatchObject({ p: 'nanoid', e: 'NPM' });
    });
    it('marks a bump that fixes no advisory as a routine update', async () => {
      const s = setupDependabot('Bumps [left-pad](https://example.test) from 1.0.0 to 1.1.0.');
      await run(s);
      expect(s.db.rows('threads').find((t) => t.id === 'acme/a#7:conversation:dependabot')).toMatchObject({ finding_type: 'dependency_update', severity: 'info' });
    });
    it('keeps the comment-based finding when the advisory lookup fails', async () => {
      const s = setupDependabot('Bumps [broken](https://example.test) from 1.0.0 to 1.1.0.');
      await run(s);
      expect(s.db.rows('threads').find((t) => t.id === 'acme/a#7:conversation:dependabot')).toMatchObject({ finding_type: 'dependencies', severity: 'unknown' });
      expect(s.logs.some((l) => l.event === 'advisory_lookup_failed')).toBe(true);
    });
  });
  it('ignores a disabled tool', async () => {
    const tools = DEFAULT_TOOLS.map((t) => (t.id === 'snyk' ? { ...t, enabled: false } : t));
    const s = setup({
      seed: { app_config: [{ id: 'singleton', history_start: '2026-01-01T00:00:00Z', tools }] },
      issue: () => jsonRes([issueComment(301, 7, 'pull', SNYK, SNYK_BODY, '2026-01-10T00:00:00Z')]),
      inline: () => jsonRes([]),
    });
    await run(s);
    expect(s.db.rows('threads')).toEqual([]);
  });
});
describe('incremental deltas', () => {
  it('an edited reply updates body and updated_at and keeps the whole thread', async () => {
    const s = setup();
    await run(s);
    const edited = inlineReply(102, 7, 101, 'Fixed in abc123', '2026-01-11T00:00:00Z', { updated_at: '2026-01-15T00:00:00Z' });
    const s2 = setup({ inline: () => jsonRes([edited]), issue: () => jsonRes([]), seed: { threads: s.db.rows('threads'), comments: s.db.rows('comments'), pull_requests: s.db.rows('pull_requests') } });
    await run(s2);
    const c = s2.db.rows('comments');
    expect(c.find((x) => x.github_id === 102)).toMatchObject({ body: 'Fixed in abc123', updated_at: '2026-01-15T00:00:00Z' });
    expect(c.find((x) => x.github_id === 101)).toBeDefined();
    expect(s2.db.rows('threads').find((t) => t.id === 'acme/a#7:inline:101')).toMatchObject({ finding_type: 'secrets', first_dev_reply_at: '2026-01-11T00:00:00Z' });
  });
  it('a new reply after a deleted reply keeps the deleted comment and ignores it for the first dev reply', async () => {
    const s = setup();
    await run(s);
    const comments = s.db.rows('comments').map((c) => (c.github_id === 102 ? { ...c, deleted: true } : c));
    const reply = inlineReply(106, 7, 101, 'Second try', '2026-01-16T00:00:00Z');
    const s2 = setup({ inline: () => jsonRes([reply]), issue: () => jsonRes([]), seed: { threads: s.db.rows('threads'), comments, pull_requests: s.db.rows('pull_requests') } });
    await run(s2);
    expect(s2.db.rows('comments').find((x) => x.github_id === 102)).toMatchObject({ deleted: true });
    expect(s2.db.rows('threads').find((t) => t.id === 'acme/a#7:inline:101')).toMatchObject({ first_dev_reply_at: '2026-01-16T00:00:00Z' });
  });
  it('fetches an unknown root for a reply to an older Aikido comment', async () => {
    const s = setup({ inline: () => jsonRes([inlineReply(510, 7, 500, 'late answer', '2026-01-17T00:00:00Z')]), issue: () => jsonRes([]) });
    await run(s);
    expect(s.gh.calls.some((c) => c.url.endsWith('/pulls/comments/500'))).toBe(true);
    expect(s.db.rows('comments').map((c) => c.github_id).sort()).toEqual([500, 510]);
  });
  it('drops replies whose root is not an Aikido comment', async () => {
    const dev = (id: number) => ({ ...inlineRoot(id, 7, 'human note', '2026-01-10T00:00:00Z'), user: DEV });
    const s = setup({ inline: () => jsonRes([dev(300), inlineReply(301, 7, 300, 'reply', '2026-01-11T00:00:00Z')]), issue: () => jsonRes([]) });
    await run(s);
    expect(s.db.rows('threads')).toHaveLength(0);
    expect(s.db.rows('pull_requests')).toHaveLength(0);
  });
});
describe('failure isolation', () => {
  const B: Rec = { full_name: 'acme/b', source: 'github', included: true, access_state: 'ok', archived: false, installation_id: 42 };
  it('a repo failing with 500 records the error and the next repo still syncs; cursor is not advanced', async () => {
    const s = setup({
      repos: [{ ...A, cursor: '2026-01-05T00:00:00.000Z' }, B],
      extra: { 'GET /repos/acme/a/pulls/comments?': () => new Response('secret upstream body', { status: 500 }) },
    });
    const r = await run(s);
    expect(r.repos.map((x) => [x.repo, x.status])).toEqual([['acme/a', 'error'], ['acme/b', 'ok']]);
    const repos = s.db.rows('repos');
    expect(repos.find((x) => x.full_name === 'acme/a')).toMatchObject({ sync_state: 'error', last_error: 'github_retries_exhausted', cursor: '2026-01-05T00:00:00.000Z' });
    expect(repos.find((x) => x.full_name === 'acme/b')).toMatchObject({ sync_state: 'done' });
    const runA = s.db.rows('sync_runs').find((x) => x.repo === 'acme/a')!;
    expect(runA.status).toBe('error');
    expect(runA.errors).toEqual([{ code: 'github_retries_exhausted', message: 'github_retries_exhausted (HTTP 500)' }]);
    expect(JSON.stringify(s.db.rows('sync_runs'))).not.toContain('upstream');
  });
  it('retries a rate limit inside a repo and then succeeds', async () => {
    const s = setup({
      inline: (n) => (n === 1 ? new Response('', { status: 429, headers: { 'retry-after': '7' } }) : jsonRes([inlineRoot(101, 7, BODY_SECRET, '2026-01-10T00:00:00Z')])),
      issue: () => jsonRes([]),
    });
    const r = await run(s);
    expect(r.repos[0]!.status).toBe('ok');
    expect(s.sleeps).toContain(7000);
    expect(s.db.rows('threads')).toHaveLength(1);
  });
});
describe('eligibility', () => {
  it('syncs only included, non-archived, accessible github repos unless includeArchived', async () => {
    const mk = (name: string, extra: Rec) => ({ ...A, full_name: name, ...extra });
    const repos = [A, mk('acme/off', { included: false }), mk('acme/demo', { source: 'demo' }), mk('acme/gone', { access_state: 'no_access' }), mk('acme/old', { archived: true })];
    const s = setup({ repos, extra: { 'GET /repos/acme/old/': () => jsonRes([]) } });
    expect((await run(s)).repos.map((r) => r.repo)).toEqual(['acme/a']);
    // acme/a is done after the first run, so the never-synced acme/old goes first.
    expect((await run(s, { includeArchived: true })).repos.map((r) => r.repo).sort()).toEqual(['acme/a', 'acme/old']);
    expect((await run(s, { repos: ['acme/off'] })).repos).toEqual([]);
  });
});
describe('public repositories that disappear', () => {
  const PUB: Rec = { ...A, external: true };
  const gone = () => new Response('{"message":"Not Found"}', { status: 404 });
  it('marks a public repo that GitHub answers 404 for as not_public, keeps its data and skips it next time', async () => {
    const s = setup({
      repos: [PUB],
      seed: { github_installations: [{ installation_id: 42 }], threads: [{ id: 'acme/a#7:inline:1', repo: 'acme/a', pr_number: 7, tool: 'aikido' }] },
      extra: { 'GET /repos/acme/a/pulls/comments?': gone, 'GET /repos/acme/a/issues/comments?': gone },
    });
    const r = await run(s);
    expect(r.repos[0]).toMatchObject({ repo: 'acme/a', status: 'error', error: { code: 'not_public' } });
    expect(s.db.rows('repos')[0]).toMatchObject({ access_state: 'not_public', sync_state: 'done', last_error: 'not_public', included: true });
    expect(s.db.rows('threads')).toHaveLength(1);
    expect((await run(s)).repos).toEqual([]);
  });
  it('keeps the repo when only an endpoint answers 404 and the repo itself still exists', async () => {
    const s = setup({
      repos: [PUB],
      seed: { github_installations: [{ installation_id: 42 }] },
      extra: { 'GET /repos/acme/a/pulls/comments?': gone, 'GET /repos/acme/a': () => jsonRes({ full_name: 'acme/a' }) },
    });
    expect((await run(s)).repos[0]).toMatchObject({ status: 'error', error: { code: 'github_not_found' } });
    expect(s.db.rows('repos')[0]).toMatchObject({ access_state: 'ok', sync_state: 'error' });
  });
  it('never marks a repo of the installation', async () => {
    const s = setup({ extra: { 'GET /repos/acme/a/pulls/comments?': gone } });
    await run(s);
    expect(s.db.rows('repos')[0]).toMatchObject({ access_state: 'ok', sync_state: 'error' });
  });
});
describe('time budget', () => {
  it('stops with partial and returns the remaining repos; a second call completes', async () => {
    const B: Rec = { ...A, full_name: 'acme/b' };
    const s = setup({ repos: [A, B] });
    const first = await run(s, { deadline: NOW + 10_000 });
    expect(first).toMatchObject({ status: 'partial', repos: [], remaining: ['acme/a', 'acme/b'] });
    const second = await run(s, { repos: first.remaining });
    expect(second).toMatchObject({ status: 'ok', remaining: [] });
    expect(second.repos).toHaveLength(2);
  });
  it('leaves a repo pending when the budget runs out inside it', async () => {
    const s2 = setup({ inline: () => { s2.clock.now += 55_000; return jsonRes([inlineRoot(101, 7, BODY_SECRET, '2026-01-10T00:00:00Z')]); }, issue: () => jsonRes([]) });
    const r2 = await run(s2, { deadline: NOW + 60_000 });
    expect(r2).toMatchObject({ status: 'partial', remaining: ['acme/a'] });
    expect(s2.db.rows('repos')[0]).toMatchObject({ sync_state: 'pending' });
    expect(s2.db.rows('repos')[0]!.cursor).toBeUndefined();
  });
});
describe('large and damaged repositories', () => {
  it('skips a pull request GitHub no longer returns (404) and syncs the rest', async () => {
    const s = setup({
      issue: () => jsonRes([
        issueComment(201, 7, 'pull', BOT, 'Summary of findings', '2026-01-10T00:00:00Z'),
        issueComment(205, 12, 'pull', BOT, 'Summary on a deleted PR', '2026-01-10T00:00:00Z'),
      ]),
    });
    const r = await run(s);
    expect(r.repos[0]).toMatchObject({ status: 'ok' });
    expect(s.db.rows('repos')[0]).toMatchObject({ sync_state: 'done', last_error: null });
    expect(s.db.rows('threads').some((t) => t.pr_number === 12)).toBe(false);
    expect(s.db.rows('threads').some((t) => t.pr_number === 7)).toBe(true);
    expect(s.logs).toContainEqual(expect.objectContaining({ event: 'pull_request_gone', pr: 12 }));
  });
  it('stores at most MAX_BODY_CHARS of a huge comment, keeping its start', async () => {
    const huge = 'High severity: hardcoded secret. ' + 'x'.repeat(MAX_BODY_CHARS * 2);
    const s = setup({ inline: () => jsonRes([inlineRoot(101, 7, huge, '2026-01-10T00:00:00Z')]), issue: () => jsonRes([]) });
    await run(s);
    const body = String(s.db.rows('comments').find((c) => c.github_id === 101)!.body);
    expect(body.length).toBe(MAX_BODY_CHARS + TRUNCATED_NOTE.length);
    expect(body.startsWith('High severity: hardcoded secret.')).toBe(true);
    expect(body.endsWith(TRUNCATED_NOTE)).toBe(true);
  });
  it('syncs in chunks and saves the cursor after each one, so a run that runs out of time resumes', async () => {
    // Three pages of inline comments; one page per chunk. The second chunk runs out of time.
    const pages = [
      [inlineRoot(101, 7, BODY_SECRET, '2026-01-10T00:00:00Z')],
      [inlineRoot(103, 8, BODY_SAST, '2026-01-12T00:00:00Z')],
      [inlineRoot(104, 7, BODY_SAST, '2026-01-13T00:00:00Z')],
    ];
    let page = 0;
    const s = setup({
      inline: () => {
        const i = page++;
        if (i === 1) s.clock.now += 1_000_000; // the budget runs out while the second chunk is ingested
        return jsonRes(pages[Math.min(i, 2)]!, i < 2 ? { headers: link('/repos/acme/a/pulls/comments?page=' + (i + 2)) } : {});
      },
      issue: () => jsonRes([]),
    });
    const first = await run(s, { chunkPages: 1, repoSliceMs: 300_000, deadline: NOW + 300_000 });
    expect(first.repos[0] ?? { status: 'partial' }).toMatchObject({ status: 'partial' });
    const repo = s.db.rows('repos')[0]!;
    expect(repo).toMatchObject({ sync_state: 'pending', cursor: '2026-01-10T00:00:00Z' });
    expect(s.db.rows('comments').map((c) => c.github_id)).toContain(101);
    // The next run starts from the saved cursor instead of the beginning of history.
    s.gh.calls.length = 0;
    s.clock.now = NOW;
    page = 1;
    const second = await run(s, { chunkPages: 1, repoSliceMs: 10_000_000, deadline: NOW + 10_000_000 });
    expect(second.repos[0]).toMatchObject({ status: 'ok' });
    expect(s.gh.calls.find((c) => c.url.includes('/pulls/comments?'))!.url).toContain('since=2026-01-10T00%3A00%3A00Z');
    expect(s.db.rows('comments').map((c) => c.github_id).sort()).toEqual([101, 103, 104]);
  });
});
describe('firewall-safe writes', () => {
  it('sends comments, threads and PRs base64-encoded so attack examples in findings are not in the request body', async () => {
    const attack = 'XSS: <script>alert(1)</script> and traversal ../../etc/passwd via http://169.254.169.254/latest/meta-data';
    const s = setup({ inline: () => jsonRes([inlineRoot(101, 7, attack, '2026-01-10T00:00:00Z')]), issue: () => jsonRes([]) });
    await run(s);
    expect(s.db.rows('comments').find((c) => c.github_id === 101)!.body).toBe(attack);
    const tables = new Set(s.db.rpcCalls.map((c) => c.p_table));
    expect([...tables].sort()).toEqual(['comments', 'pull_requests', 'threads']);
    const wire = JSON.stringify(s.db.rpcCalls);
    for (const needle of ['<script>', '../../', '169.254.169.254', 'http://']) expect(wire).not.toContain(needle);
    expect(s.db.writes.filter((w) => w === 'upsert:comments').length).toBeGreaterThan(0);
  });
});
describe('fair scheduling', () => {
  it('gives each repository a time slice so a large one does not starve the others', async () => {
    const B: Rec = { ...A, full_name: 'acme/b' };
    let s!: ReturnType<typeof setup>;
    s = setup({
      repos: [A, B],
      // acme/a never finishes: every page takes 40 s of the clock and links to another page.
      inline: (n) => { s.clock.now += 40_000; return jsonRes([inlineRoot(1000 + n, 7, BODY_SAST, `2026-01-${String(10 + (n % 15)).padStart(2, '0')}T00:00:00Z`)], { headers: link('/repos/acme/a/pulls/comments?page=' + (n + 1)) }); },
      extra: { 'GET /repos/acme/b/pulls/comments?': () => jsonRes([]), 'GET /repos/acme/b/issues/comments?': () => jsonRes([]) },
    });
    const r = await run(s, { chunkPages: 1, repoSliceMs: 75_000, deadline: NOW + 290_000 });
    expect(r.repos.find((x) => x.repo === 'acme/a')).toMatchObject({ status: 'partial' });
    expect(r.repos.find((x) => x.repo === 'acme/b')).toMatchObject({ status: 'ok' });
    expect(s.db.rows('repos').find((x) => x.full_name === 'acme/b')).toMatchObject({ sync_state: 'done' });
  });
  it('runs repositories with pending work before the ones already done', async () => {
    const done: Rec = { ...A, full_name: 'acme/a', sync_state: 'done' };
    const pending: Rec = { ...A, full_name: 'acme/z', sync_state: 'pending' };
    const s = setup({ repos: [done, pending], extra: { 'GET /repos/acme/z/': () => jsonRes([]) } });
    const r = await run(s);
    expect(r.repos.map((x) => x.repo)).toEqual(['acme/z', 'acme/a']);
  });
});
describe('checkpoints inside a chunk', () => {
  it('saves the cursor every few pull requests, so a chunk cut by the time budget keeps its progress', async () => {
    // 25 conversation comments on 25 PRs, one minute apart; the budget runs out while PR 21 is being stored.
    const comments = Array.from({ length: 25 }, (_, i) =>
      issueComment(3000 + i, 100 + i, 'pull', BOT, 'Quality Gate failed', `2026-01-10T00:${String(i).padStart(2, '0')}:00Z`),
    );
    let s!: ReturnType<typeof setup>;
    let pulls = 0;
    s = setup({
      inline: () => jsonRes([]),
      issue: () => jsonRes(comments),
      extra: {
        'GET /repos/acme/a/pulls/1': () => {
          if (++pulls === 21) s.clock.now += 1_000_000;
          return jsonRes(pull(100 + pulls - 1, 'merged'));
        },
      },
    });
    const r = await run(s, { repoSliceMs: 300_000 });
    expect(r.repos[0]).toMatchObject({ status: 'partial' });
    // Two checkpoints (after PRs 10 and 20): the cursor is the first comment time of PR 21.
    expect(s.db.rows('repos')[0]!.cursor).toBe('2026-01-10T00:20:00Z');
    expect(s.db.rows('pull_requests').length).toBe(20);
    // Conversation-only PRs never query review threads.
    expect(s.gh.calls.filter((c) => c.url.endsWith('/graphql'))).toHaveLength(0);
  });
});

describe('PR with a pull_request thread', () => {
  it('keeps a human comment out of another tool\'s conversation thread', async () => {
    const s = setup({
      inline: () => jsonRes([]),
      issue: () =>
        jsonRes([
          issueComment(201, 7, 'pull', BOT, 'Summary of findings', '2026-01-10T00:00:00Z'),
          issueComment(202, 7, 'pull', DEV, 'Looks fine to me', '2026-01-11T00:00:00Z'),
        ]),
      seed: { threads: [{ id: 'acme/a#7:pull_request:continuum', repo: 'acme/a', pr_number: 7, kind: 'pull_request', tool: 'continuum', resolved: false }] },
    });
    await run(s);
    expect(s.db.rows('comments').map((c) => c.github_id)).toEqual([201]);
    expect(s.db.rows('threads').find((t) => t.id === 'acme/a#7:conversation')).toMatchObject({ first_dev_reply_at: null });
  });
});
describe('GitLab scanner accounts on GitHub', () => {
  it('a GitHub user named like a listed GitLab account is still a developer, not a scanner', async () => {
    const s = setup({
      seed: { app_config: [{ id: 'singleton', history_start: '2026-01-01T00:00:00Z', gitlab_scanner_accounts: [{ username: 'snyk', tool: 'snyk' }] }] },
      inline: () => jsonRes([]),
      issue: () => jsonRes([issueComment(301, 7, 'pull', { login: 'snyk', type: 'User' }, 'Snyk checks have passed. No issues have been found so far.', '2026-01-10T00:00:00Z')]),
    });
    await run(s);
    expect(s.db.rows('threads')).toEqual([]);
  });
});

describe('accounts that are not developers on GitHub', () => {
  const withList = (list: unknown) => setup({ seed: { app_config: [{ id: 'singleton', history_start: '2026-01-01T00:00:00Z', non_developer_accounts: list }] } });
  it('stores a listed login as other_bot and leaves first_dev_reply_at empty; unlisted it is a developer', async () => {
    const listed = withList(['DEV-one']);
    await run(listed);
    expect(listed.db.rows('comments').find((c) => c.github_id === 102)).toMatchObject({ role: 'other_bot' });
    expect(listed.db.rows('threads').find((t) => t.id === 'acme/a#7:inline:101')).toMatchObject({ first_dev_reply_at: null });
    const unlisted = withList([]);
    await run(unlisted);
    expect(unlisted.db.rows('comments').find((c) => c.github_id === 102)).toMatchObject({ role: 'dev' });
    expect(unlisted.db.rows('threads').find((t) => t.id === 'acme/a#7:inline:101')).toMatchObject({ first_dev_reply_at: '2026-01-11T00:00:00Z' });
  });
  it('a GitHub login with a GitLab reserved name is still a developer', async () => {
    const s = setup({
      inline: () => jsonRes([]),
      issue: () =>
        jsonRes([
          issueComment(401, 7, 'pull', BOT, 'Summary of findings', '2026-01-10T00:00:00Z'),
          issueComment(402, 7, 'pull', { login: 'project_42_bot_a1b2c3', type: 'User' }, 'Reply', '2026-01-11T00:00:00Z'),
        ]),
    });
    await run(s);
    expect(s.db.rows('comments').find((c) => c.github_id === 402)).toMatchObject({ role: 'dev' });
  });
});
