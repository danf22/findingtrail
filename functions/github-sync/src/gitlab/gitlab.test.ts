import { DEFAULT_TOOLS, matchTool, resolveTools, withGitlabAccounts } from '@findingtrail/domain';
import { describe, expect, it } from 'vitest';
import type { Ctx } from '../context';
import { fakeDb } from '../testing/fakeDb';
import { jsonRes } from '../testing/fakeGithub';
import { loadSyncConfig } from '../sync/config';
import { runSync } from '../sync/repo';
import { CHECKPOINT_MRS, hasNoUserNotes } from './sync';
import { gitlabAddProject, gitlabConnect, gitlabProjectsSync, gitlabStatus, parseGitlabProject } from '../routes/gitlab';
import { createGitlabClient, normalizeGitlabHost, type GitlabClient } from './client';
import { discussionStates, discussionsToComments, gitlabRepoName, mergeRequestToPull, type GlDiscussion, type GlMergeRequest } from './map';

type Rec = Record<string, unknown>;
const NOW = Date.parse('2026-02-01T00:00:00Z');
const HOST = 'https://gitlab.com';
const REPO = 'gitlab.com/acme/api';
const BOT = { username: 'aikido-security', bot: true };
const DEV = { username: 'ana', bot: false };
const mr = (iid: number, over: Partial<GlMergeRequest> = {}): GlMergeRequest => ({
  iid,
  title: `MR ${iid}`,
  description: '',
  state: 'merged',
  author: DEV,
  created_at: '2026-01-05T00:00:00Z',
  updated_at: `2026-01-1${iid}T00:00:00Z`,
  merged_at: '2026-01-09T00:00:00Z',
  web_url: `https://gitlab.com/acme/api/-/merge_requests/${iid}`,
  target_branch: 'main',
  source_branch: 'feature',
  ...over,
});
const diff = (id: number, body: string, author = BOT, over: Rec = {}) => ({
  id,
  type: 'DiffNote',
  body,
  author,
  created_at: `2026-01-06T0${id % 10}:00:00Z`,
  resolvable: true,
  resolved: false,
  position: { new_path: 'src/db.ts', new_line: 42 },
  ...over,
});
const note = (id: number, body: string, author = BOT, over: Rec = {}) => ({ id, type: null, body, author, created_at: `2026-01-06T0${id % 10}:00:00Z`, ...over });
const SECRET = '**Hardcoded secret in config** - high severity\nA token is committed.';
const discussions: GlDiscussion[] = [
  { id: 'd1', notes: [diff(101, SECRET, BOT, { resolved: true, resolved_by: DEV }), diff(102, 'Rotated, thanks', DEV)] },
  { id: 'd2', notes: [diff(103, SECRET), diff(104, 'False positive: test fixture', DEV)] },
  { id: 'd3', individual_note: true, notes: [note(105, "Aikido's automated cron job opened a newer AutoFix.")] },
  { id: 'd4', individual_note: true, notes: [note(106, 'added 2 commits', DEV, { system: true })] },
];

describe('GitLab mapping', () => {
  it('turns diff discussions into inline threads and other notes into conversation comments', () => {
    const c = discussionsToComments(REPO, mr(1), discussions);
    expect(c.map((x) => [x.id, x.kind, x.inReplyToId, x.authorType])).toEqual([
      [101, 'inline', null, 'Bot'],
      [102, 'inline', 101, 'User'],
      [103, 'inline', null, 'Bot'],
      [104, 'inline', 103, 'User'],
      [105, 'conversation', null, 'Bot'],
    ]);
    expect(c[0]).toMatchObject({ path: 'src/db.ts', line: 42, prNumber: 1, url: 'https://gitlab.com/acme/api/-/merge_requests/1#note_101' });
    expect(c[1]).toMatchObject({ path: null, line: null });
  });
  it('reads resolution from the root note of diff discussions', () => {
    expect([...discussionStates(discussions)]).toEqual([
      [101, { resolved: true, outdated: false, resolvedBy: 'ana' }],
      [103, { resolved: false, outdated: false, resolvedBy: null }],
    ]);
  });
  it('maps merge request states to the PR fields', () => {
    expect(mergeRequestToPull(mr(1))).toMatchObject({ number: 1, state: 'closed', merged_at: '2026-01-09T00:00:00Z', base: { ref: 'main' } });
    expect(mergeRequestToPull(mr(2, { state: 'opened', merged_at: null }))).toMatchObject({ state: 'open', merged_at: null, closed_at: null });
    expect(mergeRequestToPull(mr(3, { state: 'merged', merged_at: null, closed_at: null }))).toMatchObject({ merged_at: '2026-01-13T00:00:00Z' });
    expect(mergeRequestToPull(mr(4, { state: 'closed', merged_at: null, closed_at: '2026-01-10T00:00:00Z' }))).toMatchObject({ state: 'closed', merged_at: null });
  });
  it('names projects by host and path', () => {
    expect(gitlabRepoName('https://gitlab.com', { path_with_namespace: 'acme/sub/api' })).toBe('gitlab.com/acme/sub/api');
    expect(gitlabRepoName('https://code.example.com/gitlab', { path_with_namespace: 'a/b' })).toBe('code.example.com/gitlab/a/b');
  });
  it('accepts only https hosts and project paths or URLs on the connected host', () => {
    expect(normalizeGitlabHost('')).toBe('https://gitlab.com');
    expect(normalizeGitlabHost('code.example.com/gitlab/')).toBe('https://code.example.com/gitlab');
    expect(normalizeGitlabHost('http://gitlab.example.com')).toBeNull();
    expect(normalizeGitlabHost('https://user:pw@gitlab.com')).toBeNull();
    expect(parseGitlabProject('acme/sub/api', HOST)).toBe('acme/sub/api');
    expect(parseGitlabProject('https://gitlab.com/acme/api/-/merge_requests/3', HOST)).toBe('acme/api');
    expect(parseGitlabProject('https://gitlab.com/acme/api.git', HOST)).toBe('acme/api');
    expect(parseGitlabProject('https://evil.example/acme/api', HOST)).toBeNull();
    expect(parseGitlabProject('acme', HOST)).toBeNull();
    expect(parseGitlabProject('acme/../x', HOST)).toBeNull();
  });
});

/** fetch double for the GitLab API: routes by path prefix, records calls and checks the token header. */
function fakeGitlab(routes: Record<string, (url: URL) => Response>) {
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(url.pathname + url.search);
    if ((init?.headers as Record<string, string>)['private-token'] !== 'glpat-aaaaaaaaaaaaaaaaaaaa') return new Response('{}', { status: 401 });
    const key = Object.keys(routes).find((k) => `${url.pathname}${url.search}`.startsWith(`/api/v4${k}`));
    return key ? routes[key]!(url) : new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { fetch, calls };
}
const TOKEN = 'glpat-aaaaaaaaaaaaaaaaaaaa';

function setup(seed: Record<string, Rec[]> = {}, routes: Record<string, (url: URL) => Response> = {}) {
  const db = fakeDb({ app_config: [{ id: 'singleton', history_start: '2026-01-01T00:00:00Z', gitlab_host: HOST, gitlab_account: 'reader' }], repos: [], ...seed });
  const gl = fakeGitlab({
    '/projects/77/merge_requests?': (u) => jsonRes(u.searchParams.get('updated_after') === '2026-01-12T00:00:00Z' ? [mr(2)] : [mr(1), mr(2)]),
    '/projects/77/merge_requests/1/discussions': () => jsonRes(discussions),
    '/projects/77/merge_requests/2/discussions': () => jsonRes([{ id: 'x', notes: [diff(201, SECRET)] }]),
    ...routes,
  });
  let stored: string | null = TOKEN;
  const logs: Rec[] = [];
  const client = (): GitlabClient => createGitlabClient({ fetch: gl.fetch, baseUrl: HOST, token: stored!, sleep: async () => undefined, now: () => NOW });
  const ctx = {
    service: db.db,
    now: () => NOW,
    log: (e: Rec) => logs.push(e),
    fetch: gl.fetch,
    installationClient: () => {
      throw new Error('no GitHub here');
    },
    gitlabToken: { get: async () => stored, put: async (t: string) => void (stored = t) },
    gitlab: async () => (stored ? client() : null),
  } as unknown as Ctx;
  return { ctx, db, gl, logs, token: () => stored };
}
const PROJECT: Rec = { full_name: REPO, source: 'gitlab', external: false, included: true, access_state: 'ok', archived: false, provider_project_id: 77 };

describe('GitLab sync', () => {
  it('stores threads, comments, PRs and resolution from merge request discussions and saves the cursor', async () => {
    const s = setup({ repos: [{ ...PROJECT }] });
    const r = await runSync(s.ctx, { type: 'backfill', deadline: NOW + 300_000 });
    expect(r).toMatchObject({ status: 'ok', repos: [{ repo: REPO, status: 'ok' }] });
    const threads = s.db.rows('threads');
    expect(threads.map((t) => t.id).sort()).toEqual([`${REPO}#1:conversation`, `${REPO}#1:inline:101`, `${REPO}#1:inline:103`, `${REPO}#2:inline:201`]);
    expect(threads.find((t) => t.id === `${REPO}#1:inline:101`)).toMatchObject({ tool: 'aikido', finding_type: 'secrets', severity: 'high', resolved: true, resolved_by: 'ana', path: 'src/db.ts', line: 42 });
    expect(threads.find((t) => t.id === `${REPO}#1:inline:103`)).toMatchObject({ resolved: false, first_dev_reply_at: '2026-01-06T04:00:00Z' });
    expect(s.db.rows('pull_requests').find((p) => p.number === 1)).toMatchObject({ repo: REPO, state: 'merged', merged_with_open_finding: true, url: 'https://gitlab.com/acme/api/-/merge_requests/1' });
    expect(s.db.rows('repos')[0]).toMatchObject({ sync_state: 'done', cursor: '2026-01-12T00:00:00Z', last_error: null });
    expect(s.gl.calls[0]).toContain('updated_after=2026-01-01T00%3A00%3A00Z');
    expect(JSON.stringify(s.logs)).not.toContain('Hardcoded secret');
  });
  it('a second run reads from the cursor and leaves the rows unchanged', async () => {
    const s = setup({ repos: [{ ...PROJECT }] });
    await runSync(s.ctx, { type: 'backfill', deadline: NOW + 300_000 });
    const before = JSON.stringify(s.db.rows('threads'));
    s.gl.calls.length = 0;
    await runSync(s.ctx, { type: 'reconcile', deadline: NOW + 300_000 });
    expect(s.gl.calls[0]).toContain('updated_after=2026-01-12T00%3A00%3A00Z');
    expect(JSON.stringify(s.db.rows('threads'))).toBe(before);
  });
  it('records an error when GitLab is not connected, and marks a deleted project as no access', async () => {
    const off = setup({ repos: [{ ...PROJECT }] });
    off.ctx.gitlab = async () => null;
    expect((await runSync(off.ctx, { type: 'backfill', deadline: NOW + 300_000 })).repos[0]).toMatchObject({ status: 'error', error: { code: 'gitlab_not_connected' } });
    const gone = setup({ repos: [{ ...PROJECT }] }, { '/projects/77/merge_requests?': () => new Response('{}', { status: 404 }) });
    await runSync(gone.ctx, { type: 'backfill', deadline: NOW + 300_000 });
    expect(gone.db.rows('repos')[0]).toMatchObject({ access_state: 'no_access', last_error: 'gitlab_not_found' });
  });
});

describe('GitLab routes', () => {
  it('connect checks the token, refuses a token that can write, and stores a read-only one', async () => {
    const s = setup({}, {
      '/user': () => jsonRes({ username: 'reader' }),
      '/personal_access_tokens/self': () => jsonRes({ scopes: ['read_api'] }),
    });
    expect((await gitlabConnect(s.ctx, { host: 'gitlab.com', token: 'short' })).statusCode).toBe(400);
    expect((await gitlabConnect(s.ctx, { host: 'http://gitlab.com', token: TOKEN })).statusCode).toBe(400);
    const r = await gitlabConnect(s.ctx, { host: 'https://gitlab.com/', token: TOKEN });
    expect(r).toEqual({ statusCode: 200, body: { host: HOST, account: 'reader' } });
    expect(s.db.rows('app_config')[0]).toMatchObject({ gitlab_host: HOST, gitlab_account: 'reader' });
    expect(JSON.stringify(await gitlabStatus(s.ctx))).not.toContain(TOKEN);
    const writer = setup({}, { '/user': () => jsonRes({ username: 'x' }), '/personal_access_tokens/self': () => jsonRes({ scopes: ['api'] }) });
    expect((await gitlabConnect(writer.ctx, { token: TOKEN })).body).toEqual({ error: 'token_can_write' });
    const bad = setup();
    expect((await gitlabConnect(bad.ctx, { token: 'glpat-bbbbbbbbbbbbbbbbbbbb' })).body).toEqual({ error: 'gitlab_token_rejected' });
  });
  it('lists member projects as not included and adds one project by URL', async () => {
    const s = setup({ repos: [{ ...PROJECT, full_name: 'gitlab.com/acme/old', provider_project_id: 5 }] }, {
      '/projects?membership=true': () => jsonRes([{ id: 77, path_with_namespace: 'acme/api', visibility: 'private' }, { id: 78, path_with_namespace: 'acme/web', visibility: 'public' }]),
      '/projects/acme%2Fweb': () => jsonRes({ id: 78, path_with_namespace: 'acme/web', visibility: 'public' }),
    });
    expect((await gitlabProjectsSync(s.ctx)).body).toEqual({ accessible: 2, added: 2, lost: 1 });
    expect(s.db.rows('repos').find((r) => r.full_name === REPO)).toMatchObject({ source: 'gitlab', included: false, provider_project_id: 77, private: true });
    expect(s.db.rows('repos').find((r) => r.full_name === 'gitlab.com/acme/old')).toMatchObject({ access_state: 'no_access' });
    expect((await gitlabAddProject(s.ctx, { project: 'https://gitlab.com/acme/web/-/merge_requests/9' })).body).toEqual({ fullName: 'gitlab.com/acme/web' });
    expect(s.db.rows('repos').find((r) => r.full_name === 'gitlab.com/acme/web')).toMatchObject({ included: true });
    expect((await gitlabAddProject(s.ctx, { project: 'https://evil.example/a/b' })).statusCode).toBe(400);
  });
});
describe('GitLab scanner accounts', () => {
  const PASSED = 'Snyk checks have passed. No issues have been found so far.';
  const RISK = '![Merge Risk: High](https://img.shields.io/badge/Merge%20Risk-High-red) This upgrade includes breaking changes.';
  const plain = (username: string) => ({ username, bot: false });
  const accounts = [
    { username: 'snyk', tool: 'snyk' },
    { username: 'service_account_project_1_ab12', tool: 'snyk' },
  ];
  const one = (author: { username: string; bot: boolean }, body = PASSED) => [{ id: 'd', individual_note: true, notes: [note(301, body, author)] }];

  describe('mapping', () => {
    it('reads a listed user as a bot, case-insensitively, and leaves everyone else as before', () => {
      const types = (author: { username: string; bot: boolean }, list = accounts) => discussionsToComments(REPO, mr(1), one(author), list).map((c) => c.authorType);
      expect(types(plain('snyk'))).toEqual(['Bot']);
      expect(types(plain('SNYK'))).toEqual(['Bot']);
      expect(types(plain('Service_Account_Project_1_AB12'))).toEqual(['Bot']);
      expect(types(plain('snyk-evil'))).toEqual(['User']);
      expect(types(plain('Snyk2'))).toEqual(['User']);
      expect(types(plain('xsnyk'))).toEqual(['User']);
      expect(types(plain('snyk'), [])).toEqual(['User']);
      expect(types({ username: 'aikido-security', bot: true }, [])).toEqual(['Bot']);
    });
  });

  describe('sync', () => {
    const app = (list: unknown) => [{ id: 'singleton', history_start: '2026-01-01T00:00:00Z', gitlab_host: HOST, gitlab_account: 'reader', gitlab_scanner_accounts: list }];
    const run = async (list: unknown, author: { username: string; bot: boolean }, body = PASSED) => {
      const s = setup(
        { repos: [{ ...PROJECT }], app_config: app(list) },
        {
          '/projects/77/merge_requests?': () => jsonRes([mr(1)]),
          '/projects/77/merge_requests/1/discussions': () => jsonRes(one(author, body)),
        },
      );
      await runSync(s.ctx, { type: 'backfill', deadline: NOW + 300_000 });
      return s;
    };
    it('opens a thread of the listed tool for a user GitLab does not flag as a bot', async () => {
      const s = await run(accounts, plain('snyk'));
      expect(s.db.rows('threads')).toMatchObject([{ id: `${REPO}#1:conversation:snyk`, tool: 'snyk', finding_type: 'scan_passed', severity: 'info' }]);
      expect(s.db.rows('comments')).toMatchObject([{ author: 'snyk', role: 'aikido' }]);
    });
    it('maps a service account by the tool in the list, not by the bot pattern', async () => {
      const s = await run(accounts, plain('service_account_project_1_ab12'), RISK);
      expect(s.db.rows('threads')).toMatchObject([{ tool: 'snyk', finding_type: 'upgrade_risk', severity: 'info' }]);
    });
    it('uses the tool named in the list even when another pattern would match the name', async () => {
      const s = await run([{ username: 'aikido-helper', tool: 'snyk' }], plain('aikido-helper'));
      expect(s.db.rows('threads')).toMatchObject([{ tool: 'snyk' }]);
    });
    it.each(['snyk-evil', 'Snyk2', 'ana'])('does not open a thread for the unlisted user %s', async (name) => {
      const s = await run(accounts, plain(name));
      expect(s.db.rows('threads')).toEqual([]);
    });
    it('does nothing without a list, and ignores a stored list that is not valid', async () => {
      expect((await run([], plain('snyk'))).db.rows('threads')).toEqual([]);
      expect((await run([{ username: 'snyk', tool: 'nope' }], plain('snyk'))).db.rows('threads')).toEqual([]);
      expect((await run('snyk', plain('snyk'))).db.rows('threads')).toEqual([]);
    });
    it('does not apply a disabled tool', async () => {
      const s = setup(
        { repos: [{ ...PROJECT }], app_config: [{ ...app(accounts)[0], tools: DEFAULT_TOOLS.map((t) => ({ ...t, enabled: t.id !== 'snyk' })) }] },
        { '/projects/77/merge_requests?': () => jsonRes([mr(1)]), '/projects/77/merge_requests/1/discussions': () => jsonRes(one(plain('snyk'))) },
      );
      await runSync(s.ctx, { type: 'backfill', deadline: NOW + 300_000 });
      expect(s.db.rows('threads')).toEqual([]);
    });
    it('re-reading from a reset cursor turns the stored developer comment into a scanner thread', async () => {
      const s = setup(
        { repos: [{ ...PROJECT, cursor: null }], app_config: app([]) },
        { '/projects/77/merge_requests?': () => jsonRes([mr(1)]), '/projects/77/merge_requests/1/discussions': () => jsonRes(one(plain('snyk'))) },
      );
      await runSync(s.ctx, { type: 'backfill', deadline: NOW + 300_000 });
      expect(s.db.rows('threads')).toEqual([]);
      s.db.rows('app_config')[0]!.gitlab_scanner_accounts = accounts;
      s.db.rows('repos')[0]!.cursor = null;
      await runSync(s.ctx, { type: 'reconcile', deadline: NOW + 300_000 });
      expect(s.db.rows('threads')).toMatchObject([{ tool: 'snyk' }]);
      expect(s.db.rows('comments')).toHaveLength(1);
    });
  });

  describe('GitHub', () => {
    it('never uses the list: a GitHub user named like a listed account is not a scanner', () => {
      const tools = withGitlabAccounts(DEFAULT_TOOLS, accounts);
      // The GitHub sync paths keep the plain list, so the list is not part of what they read.
      expect(matchTool('snyk', DEFAULT_TOOLS, 'User')).toBeUndefined();
      // Even with the list in the tools, only a bot-typed author can match: GitHub maps users as 'User'.
      expect(matchTool('snyk', tools, 'User')).toBeUndefined();
      expect(matchTool('snyk', tools, 'Bot')?.id).toBe('snyk');
    });
    it('loads the list apart from the tools, which stay plain for the GitHub paths', async () => {
      const db = fakeDb({ app_config: [{ id: 'singleton', gitlab_scanner_accounts: accounts }], repos: [] });
      const cfg = await loadSyncConfig({ service: db.db } as unknown as Ctx);
      expect(cfg.gitlabAccounts).toEqual(accounts);
      expect(cfg.tools.every((t) => t.accounts === undefined)).toBe(true);
    });
    it('drops a stored `accounts` key from the tools column', () => {
      const stored = DEFAULT_TOOLS.map((t) => ({ ...t, accounts: ['mallory'] }));
      expect(resolveTools(stored).every((t) => t.accounts === undefined)).toBe(true);
    });
  });
});
describe('GitLab author rules', () => {
  const plain = (username: string) => ({ username, bot: false });
  const thread = (reply: { username: string; bot: boolean }, resolvedBy: { username: string; bot: boolean } = plain('ana')): GlDiscussion[] => [
    { id: 'd', notes: [diff(401, SECRET, BOT, { resolved: true, resolved_by: resolvedBy }), diff(402, 'Handled', reply)] },
  ];
  const app = (over: Rec = {}) => [{ id: 'singleton', history_start: '2026-01-01T00:00:00Z', gitlab_host: HOST, gitlab_account: 'reader', ...over }];
  const run = async (config: Rec, ds: GlDiscussion[]) => {
    const s = setup(
      { repos: [{ ...PROJECT }], app_config: app(config) },
      { '/projects/77/merge_requests?': () => jsonRes([mr(1)]), '/projects/77/merge_requests/1/discussions': () => jsonRes(ds) },
    );
    await runSync(s.ctx, { type: 'backfill', deadline: NOW + 300_000 });
    return s;
  };
  it.each(['project_42_bot_a1b2c3', 'group_7_bot_z9y8', 'service_account_9_ab12'])('maps the reserved name %s to a bot', (name) => {
    expect(discussionsToComments(REPO, mr(1), thread(plain(name)), []).map((c) => c.authorType)).toEqual(['Bot', 'Bot']);
  });
  it('keeps look-alike names and ordinary users as users', () => {
    for (const name of ['project_42_botanist', 'xproject_42_bot_a', 'ana']) {
      expect(discussionsToComments(REPO, mr(1), thread(plain(name)), []).map((c) => c.authorType)).toEqual(['Bot', 'User']);
    }
  });
  it('stores a reserved-name reply as other_bot and does not count it as a developer reply', async () => {
    const s = await run({}, thread(plain('project_42_bot_a1b2c3'), plain('group_7_bot_z9y8')));
    expect(s.db.rows('comments').find((c) => c.github_id === 402)).toMatchObject({ role: 'other_bot' });
    expect(s.db.rows('threads')[0]).toMatchObject({ first_dev_reply_at: null, resolved_by_kind: 'aikido' });
  });
  it('a listed scanner account named service_account_ stays a scanner of its tool', async () => {
    const s = await run({ gitlab_scanner_accounts: [{ username: 'service_account_project_1_ab12', tool: 'snyk' }] }, thread(plain('service_account_project_1_ab12')));
    expect(s.db.rows('comments').find((c) => c.github_id === 402)).toMatchObject({ role: 'aikido' });
  });
  it('a listed non-developer account is other_bot and an unlisted user is a developer', async () => {
    const listed = await run({ non_developer_accounts: ['ci-helper'] }, thread(plain('CI-Helper'), plain('ci-helper')));
    expect(listed.db.rows('comments').find((c) => c.github_id === 402)).toMatchObject({ role: 'other_bot' });
    expect(listed.db.rows('threads')[0]).toMatchObject({ first_dev_reply_at: null, resolved_by_kind: 'aikido' });
    const unlisted = await run({}, thread(plain('ci-helper')));
    expect(unlisted.db.rows('comments').find((c) => c.github_id === 402)).toMatchObject({ role: 'dev' });
    expect(unlisted.db.rows('threads')[0]).toMatchObject({ resolved_by_kind: 'person' });
  });
  it('re-reading from a reset cursor after the account leaves the non-developer list restores the developer role', async () => {
    const s = setup(
      { repos: [{ ...PROJECT }], app_config: app({ non_developer_accounts: ['ci-helper'] }) },
      { '/projects/77/merge_requests?': () => jsonRes([mr(1, { user_notes_count: 2 })]), '/projects/77/merge_requests/1/discussions': () => jsonRes(thread(plain('ci-helper'), plain('ci-helper'))) },
    );
    await runSync(s.ctx, { type: 'backfill', deadline: NOW + 300_000 });
    expect(s.db.rows('comments').find((c) => c.github_id === 402)).toMatchObject({ role: 'other_bot' });
    s.db.rows('app_config')[0]!.non_developer_accounts = [];
    s.db.rows('repos')[0]!.cursor = null;
    await runSync(s.ctx, { type: 'reconcile', deadline: NOW + 300_000 });
    expect(s.db.rows('comments').find((c) => c.github_id === 402)).toMatchObject({ role: 'dev' });
    expect(s.db.rows('threads')[0]).toMatchObject({ resolved_by_kind: 'person' });
  });
  it('an invalid stored list is read as empty', async () => {
    const s = await run({ non_developer_accounts: 'ci-helper' }, thread(plain('ci-helper')));
    expect(s.db.rows('comments').find((c) => c.github_id === 402)).toMatchObject({ role: 'dev' });
  });
});
describe('GitLab sync checkpoints and time budget', () => {
  const day = (n: number) => `2026-01-${String(n).padStart(2, '0')}T00:00:00Z`;
  const withStamp = (iid: number, stamp: string) => mr(iid, { updated_at: stamp });
  const hit = (iid: number) => ({ id: `d${iid}`, notes: [diff(1000 + iid, SECRET)] });
  /** Merge requests filtered like GitLab does: updated_after is inclusive, oldest first. */
  const listOf = (all: GlMergeRequest[]) => (u: URL) => {
    const after = u.searchParams.get('updated_after') ?? '';
    return jsonRes(all.filter((m) => m.updated_at >= after));
  };
  /** Each discussion request advances the fake clock by `stepMs` and records the saved cursor it sees. */
  function harness(all: GlMergeRequest[], stepMs: number, extra: Record<string, (url: URL) => Response> = {}) {
    let clock = NOW;
    const read: number[] = [];
    const seen: (unknown | null)[] = [];
    const discussionsOf = (u: URL) => {
      const iid = Number(/merge_requests\/(\d+)\/discussions/.exec(u.pathname)![1]);
      read.push(iid);
      seen.push(s.db.rows('repos')[0]!.cursor ?? null);
      clock += stepMs;
      return jsonRes([hit(iid)]);
    };
    // Keys must replace the ones setup() defines for MR 1 and 2, because the first matching prefix wins.
    const perMr = Object.fromEntries(all.map((m) => [`/projects/77/merge_requests/${m.iid}/discussions`, discussionsOf]));
    const s = setup({ repos: [{ ...PROJECT }] }, { '/projects/77/merge_requests?': listOf(all), ...perMr, ...extra });
    s.ctx.now = () => clock;
    s.ctx.gitlab = async () => createGitlabClient({ fetch: s.gl.fetch, baseUrl: HOST, token: TOKEN, sleep: async () => undefined, now: () => clock });
    const run = () => runSync(s.ctx, { type: 'backfill', deadline: clock + 300_000 });
    return { s, read, seen, run, cursor: () => s.db.rows('repos')[0]!.cursor };
  }

  it('keeps the cursor at the last stored merge request when the budget stops a page, and resumes from it', async () => {
    const all = Array.from({ length: 8 }, (_, i) => withStamp(i + 1, day(i + 1)));
    const h = harness(all, 10_000);
    const first = await h.run();
    // 75 s slice, 10 s guard: MR 7 is read at 60 s but its comments are stored at 70 s, past the guard, so it is not stored.
    expect(h.read).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(first.repos[0]).toMatchObject({ status: 'partial', error: { code: 'time_budget' }, mergeRequests: 6 });
    expect(h.s.db.rows('repos')[0]).toMatchObject({ sync_state: 'pending', last_error: 'time_budget', cursor: day(6) });
    h.read.length = 0;
    await h.run();
    // Only the inclusive boundary (6) is read again, never the earlier ones.
    expect(h.read).toEqual([6, 7, 8]);
    expect(h.s.db.rows('repos')[0]).toMatchObject({ sync_state: 'done', cursor: day(8) });
    expect(h.s.db.rows('pull_requests').map((p) => p.number).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('saves the cursor every CHECKPOINT_MRS merge requests', async () => {
    expect(CHECKPOINT_MRS).toBe(5);
    const all = Array.from({ length: 11 }, (_, i) => withStamp(i + 1, day(i + 1)));
    const h = harness(all, 1000);
    await h.run();
    // The cursor a request sees is the one saved before it: still unset through MR 5, day(5) for MR 6..10, day(10) for MR 11.
    expect(h.seen.slice(0, 5).every((c) => c === null)).toBe(true);
    expect(h.seen.slice(5, 10)).toEqual(Array(5).fill(day(5)));
    expect(h.seen[10]).toBe(day(10));
    expect(h.cursor()).toBe(day(11));
  });

  it('never moves the cursor backwards and does not skip merge requests that share the boundary updated_at', async () => {
    const all = [1, 2, 3, 4, 5, 6].map((i) => withStamp(i, day(i < 4 ? i : 4)));
    const h = harness(all, 14_000);
    await h.run();
    expect(h.read).toEqual([1, 2, 3, 4, 5]);
    expect(h.cursor()).toBe(day(4));
    h.read.length = 0;
    await h.run();
    // MR 6 shares the boundary timestamp: it is read in the next run along with the boundary ones.
    expect(h.read).toEqual([4, 5, 6]);
    expect(h.cursor()).toBe(day(4));
    expect(h.s.db.rows('pull_requests').map((p) => p.number).sort()).toEqual([1, 2, 3, 4, 5, 6]);
    // A run over older data never lowers a saved cursor.
    h.s.db.rows('repos')[0]!.sync_state = 'pending';
    await h.run();
    expect(h.cursor()).toBe(day(4));
  });

  it('turns a 429 whose wait does not fit into a resumable stop that keeps the cursor', async () => {
    const all = [1, 2, 3].map((i) => withStamp(i, day(i)));
    const h = harness(all, 1000, {
      '/projects/77/merge_requests/3/discussions': () => new Response('{}', { status: 429, headers: { 'retry-after': '600' } }),
    });
    const out = (await h.run()).repos[0]!;
    expect(out).toMatchObject({ status: 'partial', error: { code: 'time_budget' }, mergeRequests: 2 });
    expect(h.cursor()).toBe(day(2));
  });

  it('logs how many merge requests the run stored and the waits the client made, without secrets', async () => {
    const all = [1, 2, 3].map((i) => withStamp(i, day(i)));
    const h = harness(all, 1000);
    await h.run();
    const ev = h.s.logs.find((l) => l.event === 'repo_synced')!;
    expect(ev).toMatchObject({ provider: 'gitlab', repo: REPO, status: 'ok', mergeRequests: 3, retries: 0, waitedMs: 0 });
    expect(JSON.stringify(h.s.logs)).not.toContain(TOKEN);
    expect(h.s.db.rows('sync_runs')[0]!.progress).toMatchObject({ mergeRequests: 3, retries: 0, waitedMs: 0 });
  });
  it('reports retries and waits in the result and in sync_runs.progress', async () => {
    const all = [1, 2].map((i) => withStamp(i, day(i)));
    let failed = false;
    const flaky = (u: URL) => {
      if (!failed) {
        failed = true;
        return new Response('{}', { status: 503 });
      }
      return listOf(all)(u);
    };
    const h = harness(all, 1000, { '/projects/77/merge_requests?': flaky });
    const out = await h.run();
    expect(out.repos[0]).toMatchObject({ status: 'ok', mergeRequests: 2, retries: 1, waitedMs: 1000 });
    expect(h.s.db.rows('sync_runs')[0]!.progress).toMatchObject({ mergeRequests: 2, retries: 1, waitedMs: 1000 });
    expect(h.s.logs.find((l) => l.event === 'repo_synced')).toMatchObject({ retries: 1, waitedMs: 1000 });
  });
});
describe('GitLab skip of merge requests without notes', () => {
  const day = (n: number) => `2026-01-${String(n).padStart(2, '0')}T00:00:00Z`;
  const counted = (iid: number, count: unknown, stamp = day(iid)) => mr(iid, { updated_at: stamp, user_notes_count: count });
  const hit = (iid: number) => ({ id: `d${iid}`, notes: [diff(1000 + iid, SECRET)] });
  const listOf = (all: GlMergeRequest[]) => (u: URL) => {
    const after = u.searchParams.get('updated_after') ?? '';
    return jsonRes(all.filter((m) => m.updated_at >= after));
  };
  function harness(all: GlMergeRequest[], stepMs = 1000) {
    let clock = NOW;
    const read: number[] = [];
    const seen: Record<number, unknown> = {};
    const discussionsOf = (u: URL) => {
      const iid = Number(/merge_requests\/(\d+)\/discussions/.exec(u.pathname)![1]);
      read.push(iid);
      seen[iid] = s.db.rows('repos')[0]!.cursor ?? null;
      clock += stepMs;
      return jsonRes([hit(iid)]);
    };
    const perMr = Object.fromEntries(all.map((m) => [`/projects/77/merge_requests/${m.iid}/discussions`, discussionsOf]));
    const s = setup({ repos: [{ ...PROJECT }] }, { '/projects/77/merge_requests?': listOf(all), ...perMr });
    s.ctx.now = () => clock;
    s.ctx.gitlab = async () => createGitlabClient({ fetch: s.gl.fetch, baseUrl: HOST, token: TOKEN, sleep: async () => undefined, now: () => clock });
    const run = () => runSync(s.ctx, { type: 'backfill', deadline: clock + 300_000 });
    const lastProgress = () => s.db.rows('sync_runs').at(-1)!.progress as Rec;
    return { s, read, seen, run, lastProgress, cursor: () => s.db.rows('repos')[0]!.cursor };
  }

  it('skips the discussions request when the count is 0, and still advances the cursor', async () => {
    const h = harness([counted(1, 0)]);
    const out = (await h.run()).repos[0]!;
    expect(h.read).toEqual([]);
    expect(out).toMatchObject({ status: 'ok', mergeRequests: 1, skippedEmpty: 1 });
    expect(h.s.db.rows('repos')[0]).toMatchObject({ sync_state: 'done', cursor: day(1) });
    expect(h.s.db.rows('pull_requests')).toEqual([]);
    expect(h.lastProgress()).toMatchObject({ mergeRequests: 1, skippedEmpty: 1 });
  });
  it('fetches the discussions when the count is above 0', async () => {
    const h = harness([counted(1, 3)]);
    const out = (await h.run()).repos[0]!;
    expect(h.read).toEqual([1]);
    expect(out).toMatchObject({ mergeRequests: 1, skippedEmpty: 0 });
    expect(h.s.db.rows('comments')).toHaveLength(1);
  });
  it.each([
    ['missing', undefined],
    ['null', null],
    ['a string', '0'],
    ['negative', -1],
    ['a fraction', 1.5],
    ['NaN', Number.NaN],
    ['an object', {}],
  ])('fetches the discussions when the count is %s', async (_name, value) => {
    expect(hasNoUserNotes(counted(1, value))).toBe(false);
    const h = harness([counted(1, value)]);
    const out = (await h.run()).repos[0]!;
    expect(h.read).toEqual([1]);
    expect(out).toMatchObject({ skippedEmpty: 0 });
  });
  it('handles a mixed page: only merge requests that may have notes are fetched', async () => {
    const all = [counted(1, 0), counted(2, 2), counted(3, undefined), counted(4, 0), counted(5, 1), counted(6, 0)];
    const h = harness(all);
    const out = (await h.run()).repos[0]!;
    expect(h.read).toEqual([2, 3, 5]);
    expect(out).toMatchObject({ status: 'ok', mergeRequests: 6, skippedEmpty: 3 });
    expect(h.cursor()).toBe(day(6));
    expect(h.s.db.rows('pull_requests').map((p) => p.number).sort()).toEqual([2, 3, 5]);
  });
  it('saves the cursor every CHECKPOINT_MRS merge requests when most are skipped', async () => {
    const all = Array.from({ length: 11 }, (_, i) => counted(i + 1, i + 1 === 6 || i + 1 === 11 ? 1 : 0));
    const h = harness(all);
    await h.run();
    expect(h.read).toEqual([6, 11]);
    expect(h.seen[6]).toBe(day(5));
    expect(h.seen[11]).toBe(day(10));
    expect(h.cursor()).toBe(day(11));
  });
  it('reads again the merge requests that share the boundary updated_at, skipped or not', async () => {
    const all = [counted(1, 0), counted(2, 1), counted(3, 0, day(4)), counted(4, 2, day(4))];
    const h = harness(all);
    await h.run();
    expect(h.cursor()).toBe(day(4));
    h.read.length = 0;
    await h.run();
    expect(h.read).toEqual([4]);
    expect(h.lastProgress()).toMatchObject({ mergeRequests: 2, skippedEmpty: 1 });
    expect(h.cursor()).toBe(day(4));
  });
  it('keeps the last stored cursor when the time budget stops a run with skipped merge requests', async () => {
    const all = [counted(1, 0), counted(2, 0), ...[3, 4, 5, 6, 7, 8, 9].map((i) => counted(i, 1))];
    const h = harness(all, 14_000);
    const out = (await h.run()).repos[0]!;
    expect(out).toMatchObject({ status: 'partial', error: { code: 'time_budget' }, skippedEmpty: 2 });
    expect(h.read).toEqual([3, 4, 5, 6, 7]);
    expect(h.cursor()).toBe(day(6));
  });
  it('logs skippedEmpty', async () => {
    const h = harness([counted(1, 0), counted(2, 0)]);
    await h.run();
    expect(h.s.logs.find((l) => l.event === 'repo_synced')).toMatchObject({ mergeRequests: 2, skippedEmpty: 2 });
  });
});
describe('GitLab client deadline and timeout', () => {
  const limited = (headers: Record<string, string>) => new Response('{}', { status: 429, headers });
  it('does not sleep for a 429 whose Retry-After exceeds the remaining time', async () => {
    const sleeps: number[] = [];
    const fetch = (async () => limited({ 'retry-after': '30' })) as unknown as typeof globalThis.fetch;
    const gl = createGitlabClient({ fetch, baseUrl: HOST, token: TOKEN, sleep: async (ms) => void sleeps.push(ms), now: () => NOW }).withBudget(NOW + 10_000);
    await expect(gl.get('/x')).rejects.toThrow('time_budget');
    expect(sleeps).toEqual([]);
    expect(gl.stats()).toEqual({ retries: 0, waitedMs: 0 });
  });
  it('sleeps when the wait fits, and counts the retry and the wait', async () => {
    const sleeps: number[] = [];
    let n = 0;
    const fetch = (async () => (n++ === 0 ? limited({ 'retry-after': '5' }) : jsonRes({ ok: true }))) as unknown as typeof globalThis.fetch;
    const gl = createGitlabClient({ fetch, baseUrl: HOST, token: TOKEN, sleep: async (ms) => void sleeps.push(ms), now: () => NOW }).withBudget(NOW + 10_000);
    await expect(gl.get('/x')).resolves.toEqual({ ok: true });
    expect(sleeps).toEqual([5000]);
    expect(gl.stats()).toEqual({ retries: 1, waitedMs: 5000 });
  });
  it('applies the deadline to 5xx backoff too', async () => {
    const sleeps: number[] = [];
    const fetch = (async () => new Response('{}', { status: 503 })) as unknown as typeof globalThis.fetch;
    const gl = createGitlabClient({ fetch, baseUrl: HOST, token: TOKEN, sleep: async (ms) => void sleeps.push(ms), now: () => NOW }).withBudget(NOW + 1500);
    await expect(gl.get('/x')).rejects.toThrow('time_budget');
    expect(sleeps).toEqual([1000]);
  });
  it('sends a timeout signal and retries a timed-out request as a transient failure', async () => {
    const signals: unknown[] = [];
    let n = 0;
    const fetch = (async (_u: unknown, init?: RequestInit) => {
      signals.push(init?.signal);
      if (n++ === 0) throw new DOMException('timed out', 'TimeoutError');
      return jsonRes({ ok: true });
    }) as unknown as typeof globalThis.fetch;
    const gl = createGitlabClient({ fetch, baseUrl: HOST, token: TOKEN, sleep: async () => undefined, now: () => NOW });
    await expect(gl.get('/x')).resolves.toEqual({ ok: true });
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
    expect(gl.stats()).toEqual({ retries: 1, waitedMs: 1000 });
  });
  it('gives up with gitlab_timeout after the usual number of attempts', async () => {
    let n = 0;
    const fetch = (async () => {
      n++;
      throw new DOMException('timed out', 'TimeoutError');
    }) as unknown as typeof globalThis.fetch;
    const gl = createGitlabClient({ fetch, baseUrl: HOST, token: TOKEN, sleep: async () => undefined, now: () => NOW });
    await expect(gl.get('/x')).rejects.toMatchObject({ code: 'gitlab_timeout' });
    expect(n).toBe(5);
  });
});
