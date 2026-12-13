/**
 * End-to-end check of the github-sync Lambda against the local backend (`aws amplifygen3 local run`).
 * GitHub is mocked; the backend, RLS, the service_role SigV4 path (placeholder credentials locally) and
 * the user-token admin check are real. Exits 0 when every assertion passes.
 *
 *   aws amplifygen3 local run   # in one terminal
 *   npx tsx scripts/local-github-sync-check.ts
 */
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createClient } from '@aws-amplifygen3/backend-client-js';
import { createHandler, type Deps } from '../functions/github-sync/src/handler';
import { fakeFetch, jsonRes, keys } from '../functions/github-sync/src/testing/fakeGithub';
import {
  BODY_SAST,
  BODY_SECRET,
  inlineReply,
  inlineRoot,
  issueComment,
  pull,
  reviewThread,
  BOT,
} from '../functions/github-sync/tests/fixtures/github';

const URL_ = process.env.AMPLIFY_BACKEND_URL ?? (JSON.parse(readFileSync('amplify.local.json', 'utf8')) as { local: { endpoint: string } }).local.endpoint;
const KEY = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? 'hpk_v1.local';
const PASSWORD = `E2e-${randomBytes(9).toString('hex')}`;
const WEBHOOK_SECRET = randomBytes(16).toString('hex');
const REPO = 'e2e-org/api';
const INSTALLATION = 4242;
// The real service_role client signs with the credential chain; locally any credentials are accepted.
process.env.AWS_ACCESS_KEY_ID = 'local';
process.env.AWS_SECRET_ACCESS_KEY = 'local';
process.env.AWS_REGION ??= 'us-east-1';

let failures = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || detail === undefined ? '' : ` -> ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
}
const cli = (args: string[], input?: string) =>
  execFileSync('aws', ['amplifygen3', 'local', ...args], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
const sql = (q: string) => cli(['db', 'query', q, '--output', 'json']);

function ensureUser(email: string, admin: boolean) {
  try {
    cli(['backend', 'user', 'delete', '--email', email, '--yes']);
  } catch {
    // did not exist
  }
  cli(['backend', 'user', 'create', '--email', email, '--email-verified'], PASSWORD);
  if (admin) sql(`insert into public.admins (user_id) select id from auth."user" where email = '${email}' on conflict do nothing`);
}
function cleanup() {
  sql(`delete from public.comments where thread_id like '${REPO}#%'`);
  sql(`delete from public.threads where repo = '${REPO}'`);
  sql(`delete from public.pull_requests where repo = '${REPO}'`);
  sql(`delete from public.sync_runs where repo in ('${REPO}', '-')`);
  sql(`delete from public.repos where full_name like 'e2e-org/%'`);
  sql(`delete from public.github_installations where installation_id = ${INSTALLATION}`);
  sql(`delete from public.webhook_deliveries where delivery_id like 'e2e-%'`);
}
async function tokenFor(email: string): Promise<string> {
  const c = createClient(URL_, KEY) as any;
  const r = await c.auth.signIn.email({ email, password: PASSWORD });
  if (r.error) throw new Error('sign-in failed');
  return (await c.auth.token()).data.token as string;
}
const asUser = (token: string) => createClient(URL_, KEY, { webTokenProvider: () => token }) as any;

// ---- mocked GitHub ----
let inlinePage: unknown[][] = [];
let resolved = false;
const gh = fakeFetch({
  'POST /app/installations/4242/access_tokens': () => jsonRes({ token: 'inst', expires_at: new Date(Date.now() + 3_600_000).toISOString() }, { status: 201 }),
  'GET /app/installations/4242': () => jsonRes({ id: INSTALLATION, account: { login: 'e2e-org', type: 'Organization' }, repository_selection: 'selected' }),
  'GET /installation/repositories': () => jsonRes({ total_count: 2, repositories: [{ id: 1, full_name: REPO }, { id: 2, full_name: 'e2e-org/other', archived: true }] }),
  [`GET /repos/${REPO}/pulls/comments?`]: (_c, n) =>
    jsonRes(inlinePage[Math.min(n, inlinePage.length) - 1] ?? [], n < inlinePage.length ? { headers: { link: `<https://api.github.com/repos/${REPO}/pulls/comments?page=${n + 1}>; rel="next"` } } : {}),
  [`GET /repos/${REPO}/issues/comments?`]: () =>
    jsonRes([issueComment(201, 7, 'pull', BOT, 'Summary', '2026-01-10T00:00:00Z'), issueComment(202, 9, 'issues', BOT, 'plain issue', '2026-01-10T00:00:00Z')]),
  [`GET /repos/${REPO}/pulls/7`]: () => jsonRes(pull(7, 'merged')),
  [`GET /repos/${REPO}/pulls/8`]: () => jsonRes(pull(8, 'open')),
  'POST /graphql': () =>
    jsonRes({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [reviewThread(101, { resolved, by: resolved ? 'dev-one' : undefined })] } } } } }),
});
const deps: Deps = {
  secrets: async () => ({ appId: '99', privateKey: keys.privateKey, webhookSecret: WEBHOOK_SECRET }),
  service: async () => (await import('../functions/github-sync/src/db')).serviceDb(URL_),
  user: async (t) => (await import('../functions/github-sync/src/db')).userDb(URL_, KEY, t),
  fetch: gh.fetch,
  appSlug: 'e2e-app',
  now: Date.now,
  log: () => undefined,
};
const handler = createHandler(deps);
const call = (method: string, path: string, token?: string, body?: unknown) =>
  handler({ requestContext: { http: { method, path } }, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
const json = (r: { body: string }) => JSON.parse(r.body) as Record<string, any>;
let seq = 0;
const hook = (event: string, payload: unknown, opts: { secret?: string; id?: string } = {}) => {
  const body = JSON.stringify(payload);
  return handler({
    requestContext: { http: { method: 'POST', path: '/webhook' } },
    headers: {
      'x-hub-signature-256': `sha256=${createHmac('sha256', opts.secret ?? WEBHOOK_SECRET).update(body).digest('hex')}`,
      'x-github-event': event,
      'x-github-delivery': opts.id ?? `e2e-${++seq}`,
    },
    body,
  });
};

async function main() {
  ensureUser('e2e-admin@example.test', true);
  ensureUser('e2e-viewer@example.test', false);
  cleanup();
  const admin = await tokenFor('e2e-admin@example.test');
  const viewer = await tokenFor('e2e-viewer@example.test');
  const adb = asUser(admin);
  const rows = async (table: string, col: string, val: string) => ((await adb.from(table).select('*').eq(col, val)).data ?? []) as Record<string, any>[];

  check('no token -> 401', (await call('GET', '/connect/status')).statusCode === 401);
  check('non-admin -> 403', (await call('POST', '/connect/start', viewer)).statusCode === 403);

  const start = json(await call('POST', '/connect/start', admin));
  const state = new URL(start.url).searchParams.get('state')!;
  check('connect/start returns install URL', start.url.startsWith('https://github.com/apps/e2e-app/installations/new?state='));
  const done = await call('POST', '/connect/complete', admin, { installationId: INSTALLATION, state });
  check('connect/complete -> 200 with repo count', done.statusCode === 200 && json(done).repositories === 2, done.body);
  check('installation stored (service_role write, admin read)', (await rows('github_installations', 'installation_id', String(INSTALLATION))).length === 1);

  const sync = await call('POST', '/repos/sync', admin);
  check('repos/sync -> 200', sync.statusCode === 200, sync.body);
  const repo = (await rows('repos', 'full_name', REPO))[0];
  check('new repo is not included and source=github', repo?.included === false && repo?.source === 'github' && repo?.access_state === 'ok', repo);

  const nothing = json(await call('POST', '/sync/backfill', admin, {}));
  check('backfill ingests nothing before the admin selects a repo', nothing.repos.length === 0);

  const vup = await asUser(viewer).from('repos').update({ included: true }).eq('full_name', REPO).select('full_name');
  check('viewer cannot include a repo', !(vup.data ?? []).length, vup.error ?? vup.data);
  const aup = await adb.from('repos').update({ included: true }).eq('full_name', REPO).select('full_name');
  check('admin includes a repo', (aup.data ?? []).length === 1, aup.error);

  inlinePage = [
    [inlineRoot(101, 7, BODY_SECRET, '2026-01-10T00:00:00Z'), inlineReply(102, 7, 101, 'Will fix', '2026-01-11T00:00:00Z')],
    [inlineRoot(103, 8, BODY_SAST, '2026-01-12T00:00:00Z')],
  ];
  const bf = json(await call('POST', '/sync/backfill', admin, {}));
  check('backfill ok for the included repo', bf.status === 'ok' && bf.repos.length === 1 && bf.repos[0].status === 'ok', bf);
  const counts = async () => ({
    threads: (await rows('threads', 'repo', REPO)).length,
    comments: (await rows('comments', 'thread_id', `${REPO}#7:inline:101`)).length + (await rows('comments', 'thread_id', `${REPO}#8:inline:103`)).length + (await rows('comments', 'thread_id', `${REPO}#7:conversation`)).length,
    prs: (await rows('pull_requests', 'repo', REPO)).length,
  });
  const first = await counts();
  check('threads, comments and PRs written', first.threads === 3 && first.comments === 4 && first.prs === 2, first);
  const t101 = (await rows('threads', 'id', `${REPO}#7:inline:101`))[0];
  check('finding parsed and reply time set', t101?.finding_type === 'secrets' && t101?.severity === 'high' && t101?.first_dev_reply_at !== null, t101);
  check('PR 7 merged with an open finding (conversation excluded, 101 open)', (await rows('pull_requests', 'number', '7'))[0]?.merged_with_open_finding === true);
  const run1 = (await rows('sync_runs', 'repo', REPO))[0];
  check('sync run recorded without bodies', run1?.status === 'ok' && !JSON.stringify(run1).includes('hardcoded'), run1);
  await call('POST', '/sync/backfill', admin, {});
  const second = await counts();
  check('second backfill leaves identical counts', JSON.stringify(first) === JSON.stringify(second), second);
  check('cursor stored', typeof (await rows('repos', 'full_name', REPO))[0]?.cursor === 'string');

  const bad = await hook('pull_request_review_comment', { action: 'created', repository: { full_name: REPO } }, { secret: 'wrong' });
  check('webhook with a bad signature -> 401', bad.statusCode === 401);
  check('rejection not stored', !(await rows('sync_runs', 'repo', '-')).some((r) => r.type === 'webhook_rejected'));

  const reply = inlineReply(110, 7, 101, 'Second reply', '2026-01-14T00:00:00Z');
  const created = { action: 'created', repository: { full_name: REPO }, comment: reply, pull_request: pull(7, 'merged') };
  check('signed webhook processed', (await hook('pull_request_review_comment', created, { id: 'e2e-dup' })).statusCode === 202);
  check('webhook comment stored', (await rows('comments', 'github_id', '110')).length === 1);
  const dup = await hook('pull_request_review_comment', { ...created, comment: { ...reply, body: 'changed' } }, { id: 'e2e-dup' });
  check('replayed delivery is a no-op', dup.statusCode === 200 && (await rows('comments', 'github_id', '110'))[0]?.body === 'Second reply');

  await hook('pull_request_review_comment', { ...created, action: 'deleted' });
  check('deleted event soft-deletes', (await rows('comments', 'github_id', '110'))[0]?.deleted === true);
  await hook('pull_request_review_thread', { action: 'resolved', repository: { full_name: REPO }, pull_request: pull(7, 'merged'), thread: { comments: [{ id: 101 }] }, sender: { login: 'dev-one' } });
  check('resolved event flips the thread', (await rows('threads', 'id', `${REPO}#7:inline:101`))[0]?.resolved === true);
  resolved = true;
  const rec = await handler({ source: 'aws.scheduler' });
  check('scheduled reconcile ok and only the included repo synced', rec.statusCode === 200 && json(rec).repos.every((r: { repo: string }) => r.repo === REPO), rec.body);
  check('GraphQL resolution kept after reconcile', (await rows('threads', 'id', `${REPO}#7:inline:101`))[0]?.resolved_by === 'dev-one');
  check('no call to the excluded repo', !gh.calls.some((c) => c.url.includes('e2e-org/other/')));
}

try {
  await main();
} catch (e) {
  failures++;
  console.log(`FAIL unexpected error: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
} finally {
  try {
    cleanup();
  } catch {
    console.log('WARN cleanup failed');
  }
}
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
