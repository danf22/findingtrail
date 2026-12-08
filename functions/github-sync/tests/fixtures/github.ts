/** Anonymized GitHub payloads: fake logins, fake repo, invented comment text. */
const PULL = (n: number) => `https://api.github.com/repos/acme/a/pulls/${n}`;
export const BOT = { login: 'aikido-security[bot]', type: 'Bot' };
export const DEV = { login: 'dev-one', type: 'User' };
export const inlineRoot = (id: number, pr: number, body: string, created: string, extra: Record<string, unknown> = {}) => ({
  id,
  pull_request_url: PULL(pr),
  user: BOT,
  body,
  created_at: created,
  updated_at: created,
  in_reply_to_id: null,
  path: 'src/app.ts',
  line: 10,
  html_url: `https://github.com/acme/a/pull/${pr}#discussion_r${id}`,
  ...extra,
});
export const inlineReply = (id: number, pr: number, rootId: number, body: string, created: string, extra: Record<string, unknown> = {}) => ({
  ...inlineRoot(id, pr, body, created),
  user: DEV,
  in_reply_to_id: rootId,
  path: 'src/app.ts',
  ...extra,
});
export const issueComment = (id: number, num: number, kind: 'pull' | 'issues', user: typeof BOT, body: string, created: string) => ({
  id,
  issue_url: `https://api.github.com/repos/acme/a/issues/${num}`,
  html_url: `https://github.com/acme/a/${kind}/${num}#issuecomment-${id}`,
  user,
  body,
  created_at: created,
  updated_at: created,
});
export const pull = (n: number, state: 'open' | 'merged' | 'closed') => ({
  number: n,
  title: `PR ${n}`,
  user: DEV,
  state: state === 'open' ? 'open' : 'closed',
  merged_at: state === 'merged' ? '2026-01-20T00:00:00Z' : null,
  closed_at: state === 'open' ? null : '2026-01-20T00:00:00Z',
  created_at: '2026-01-09T00:00:00Z',
  html_url: `https://github.com/acme/a/pull/${n}`,
  base: { ref: 'main' },
});
export const reviewThread = (rootId: number, opts: { resolved?: boolean; by?: string; outdated?: boolean } = {}) => ({
  isResolved: opts.resolved === true,
  isOutdated: opts.outdated === true,
  resolvedBy: opts.by ? { login: opts.by } : null,
  comments: { nodes: [{ databaseId: rootId }] },
});
export const BODY_SECRET = 'High severity: hardcoded secret in config';
export const BODY_SAST = 'Medium: possible injection in query builder';
