import {
  buildPullRequestThreads,
  classifyAuthor,
  isPullRequestTool,
  matchTool,
  parseToolComment,
  toResolverKind,
  toolById,
  type AuthorRules,
  type GithubComment,
  type Thread,
  type ToolConfig,
} from '@findingtrail/domain';
import type { Ctx } from '../context';
import { authorRulesOf, type SyncEnv } from './config';
import { ok, upsertBatches } from './db';
import { NEW_THREAD_DEFAULTS, getPull } from './ingest';
import {
  capBody,
  mapInlineAsConversation,
  mapIssue,
  mapReview,
  prRow,
  type ApiInlineComment,
  type ApiIssueComment,
  type ApiPull,
  type ApiReview,
} from './map';
import { savePullRequests } from './resolution';
type Rec = Record<string, unknown>;
/** Pages (of 100 pull requests) read per repository per run: the 1000 most recently updated. */
export const MAX_PULL_PAGES = 10;
const PAGE_SIZE = 100;
const isToolPull = (p: ApiPull, tools: ToolConfig[]): boolean => {
  const tool = matchTool(p.user?.login ?? '', tools, p.user?.type ?? 'User');
  return Boolean(tool && isPullRequestTool(tool.id));
};
/**
 * Pull requests of PR-level tools (AWS Continuum) updated since `since`. They carry no comments, so the comment
 * feeds never list them: the pulls list, newest update first, is the only way to find them.
 */
export async function listToolPulls(env: SyncEnv, repo: string, since: string | null): Promise<ApiPull[]> {
  const out: ApiPull[] = [];
  for (let page = 1; page <= MAX_PULL_PAGES; page++) {
    env.guard();
    const items = await env.gh.request<ApiPull[]>('GET', `/repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=${PAGE_SIZE}&page=${page}`);
    if (!Array.isArray(items) || items.length === 0) break;
    let reachedCursor = false;
    for (const p of items) {
      if (since && (p.updated_at ?? '') < since) {
        reachedCursor = true;
        continue;
      }
      if (isToolPull(p, env.tools)) out.push(p);
    }
    if (reachedCursor || items.length < PAGE_SIZE) break;
  }
  return out;
}
/** A merged PR is resolved by its merge; an open or closed-unmerged PR is not resolved (the PR state says which). */
export function pullRequestResolution(p: ApiPull, tools: ToolConfig[], rules?: AuthorRules): Rec {
  if (!p.merged_at) return { resolved: false, resolved_state: 'open', resolved_by: null, resolved_by_kind: null, resolved_at: null };
  const by = p.merged_by?.login ?? null;
  return {
    resolved: true,
    resolved_state: 'resolved',
    resolved_by: by,
    resolved_by_kind: by ? toResolverKind(classifyAuthor(by, p.merged_by?.type ?? 'User', tools, rules)) : null,
    resolved_at: p.merged_at,
  };
}
const inlineRootIds = (stored: Rec[]): Set<number> =>
  new Set(stored.filter((t) => t.kind === 'inline').map((t) => Number(/:inline:(\d+)$/.exec(String(t.id))?.[1])));
function threadRow(t: Thread, existing: Rec | undefined, p: ApiPull, env: SyncEnv): Rec {
  const root = t.comments[0]!;
  const finding = parseToolComment(t.tool, root.body, toolById(env.tools, t.tool)?.rules, null);
  return {
    ...NEW_THREAD_DEFAULTS,
    ...existing,
    id: t.id,
    repo: t.repo,
    pr_number: t.prNumber,
    kind: t.kind,
    tool: t.tool,
    path: null,
    line: null,
    finding_type: finding.type,
    severity: finding.severity,
    first_dev_reply_at: t.firstDevReplyAt,
    created_at: root.createdAt,
    ...pullRequestResolution(p, env.tools, authorRulesOf(env)),
  };
}
/**
 * Builds and stores the pull_request thread of each given PR (idempotent upserts): the description as root comment,
 * then issue comments, submitted reviews and inline review comments. Bodies are never logged.
 */
export async function syncPullRequestThreads(ctx: Ctx, env: SyncEnv, repo: string, pulls: ApiPull[]): Promise<{ threads: number; comments: number }> {
  const result = { threads: 0, comments: 0 };
  const prs = new Map<number, Rec>();
  for (const listed of pulls) {
    if (typeof listed.id !== 'number') continue;
    env.guard();
    // The list endpoint has no merged_by.
    let p = listed;
    if (p.merged_at && !p.merged_by) p = (await getPull(env, repo, p.number)) ?? p;
    const n = p.number;
    const stored = (await ok(ctx.service.from('threads').select('*').eq('repo', repo).eq('pr_number', n))) ?? [];
    const roots = inlineRootIds(stored);
    const issue = await env.gh.paginate<ApiIssueComment>(`/repos/${repo}/issues/${n}/comments?per_page=100`);
    const reviews = await env.gh.paginate<ApiReview>(`/repos/${repo}/pulls/${n}/reviews?per_page=100`);
    const inline = await env.gh.paginate<ApiInlineComment>(`/repos/${repo}/pulls/${n}/comments?per_page=100`);
    const comments = [
      ...issue.map((c) => mapIssue(repo, c)),
      ...reviews.map((r) => mapReview(repo, n, r)),
      // A reply inside a stored scanner thread already lives in that thread.
      ...inline.filter((c) => !roots.has(c.in_reply_to_id ?? c.id)).map((c) => mapInlineAsConversation(repo, c)),
    ].filter((c): c is GithubComment => c !== null);
    const threads = buildPullRequestThreads(
      [
        {
          id: p.id!,
          repo,
          number: n,
          title: p.title ?? '',
          body: p.body ?? null,
          author: p.user?.login ?? '',
          authorType: p.user?.type ?? 'User',
          createdAt: p.created_at ?? '',
          url: p.html_url ?? undefined,
        },
      ],
      comments,
      env.tools,
      authorRulesOf(env),
    );
    if (!threads.length) continue;
    const byId = new Map(stored.map((t) => [String(t.id), t]));
    await upsertBatches(ctx.service, 'threads', threads.map((t) => threadRow(t, byId.get(t.id), p, env)), 'id');
    const rows = threads.flatMap((t) =>
      t.comments.map((c) => ({
        github_id: c.id,
        thread_id: t.id,
        author: c.author,
        role: c.role,
        body: capBody(c.body),
        created_at: c.createdAt,
        updated_at: c.updatedAt ?? c.createdAt,
        deleted: c.deleted === true,
        url: c.url ?? null,
      })),
    );
    await upsertBatches(ctx.service, 'comments', rows, 'github_id');
    result.threads += threads.length;
    result.comments += rows.length;
    prs.set(n, prRow(repo, p));
  }
  if (prs.size > 0) await savePullRequests(ctx, repo, prs);
  return result;
}
