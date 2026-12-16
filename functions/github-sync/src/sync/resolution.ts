import { classifyAuthor, toResolverKind, type AuthorRules, type ToolConfig } from '@findingtrail/domain';
import type { Ctx } from '../context';
import { authorRulesOf, type SyncEnv } from './config';
import { ok, upsertBatches } from './db';
type Rec = Record<string, unknown>;
interface ReviewThreadsPage {
  repository: {
    pullRequest: {
      reviewThreads: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: {
          isResolved: boolean;
          isOutdated: boolean;
          resolvedBy: { login: string } | null;
          comments: { nodes: { databaseId: number | null }[] };
        }[];
      };
    } | null;
  } | null;
}
const QUERY = `query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor}nodes{isResolved isOutdated resolvedBy{login}comments(first:1){nodes{databaseId}}}}}}}`;
export interface ThreadState {
  resolved: boolean;
  outdated: boolean;
  resolvedBy: string | null;
}
/** Review-thread state of a PR from GraphQL, keyed by the root comment's database id. */
export async function fetchReviewThreads(env: SyncEnv, repo: string, pr: number): Promise<Map<number, ThreadState>> {
  const [owner, name] = repo.split('/') as [string, string];
  const out = new Map<number, ThreadState>();
  let after: string | null = null;
  for (;;) {
    const data: ReviewThreadsPage = await env.gh.graphql<ReviewThreadsPage>(QUERY, { owner, name, number: pr, after });
    const page = data.repository?.pullRequest?.reviewThreads;
    if (!page) return out;
    for (const n of page.nodes) {
      const rootId = n.comments.nodes[0]?.databaseId;
      if (typeof rootId === 'number') out.set(rootId, { resolved: n.isResolved, outdated: n.isOutdated, resolvedBy: n.resolvedBy?.login ?? null });
    }
    if (!page.pageInfo.hasNextPage) return out;
    after = page.pageInfo.endCursor;
  }
}
/** Writes a thread's resolution fields only when they changed, so reruns are no-ops. */
export async function applyResolution(
  ctx: Ctx,
  row: Rec,
  s: ThreadState,
  tools: ToolConfig[],
  rules?: AuthorRules,
): Promise<boolean> {
  // Stored as 'aikido' (any bot) or 'person': the only values the app reads. A legacy 'dev' differs, so it is corrected.
  const kind = s.resolvedBy ? toResolverKind(classifyAuthor(s.resolvedBy, 'User', tools, rules)) : null;
  const want = {
    resolved: s.resolved,
    resolved_state: s.resolved ? 'resolved' : 'open',
    resolved_by: s.resolved ? s.resolvedBy : null,
    resolved_by_kind: s.resolved ? kind : null,
    outdated: s.outdated,
  };
  const same = (Object.keys(want) as (keyof typeof want)[]).every((k) => (row[k] ?? null) === want[k]);
  if (same) return false;
  // GitHub does not expose when a thread was resolved: the time of the sync that saw it is used.
  const resolvedAt = s.resolved ? ((row.resolved_at as string | null) ?? new Date(ctx.now()).toISOString()) : null;
  await ok(ctx.service.from('threads').update({ ...want, resolved_at: resolvedAt }).eq('id', String(row.id)));
  return true;
}
/** Refreshes resolution of the inline threads of the given PRs. */
export async function refreshResolution(ctx: Ctx, env: SyncEnv, repo: string, prs: Iterable<number>): Promise<void> {
  for (const pr of prs) {
    env.guard();
    const rows = (await ok(ctx.service.from('threads').select('*').eq('repo', repo).eq('pr_number', pr))) ?? [];
    // Resolution exists only for inline review threads: skip the GraphQL call for conversation-only PRs.
    if (!rows.some((r) => r.kind === 'inline')) continue;
    const states = await fetchReviewThreads(env, repo, pr);
    for (const row of rows) {
      if (row.kind !== 'inline') continue;
      const rootId = Number(/:inline:(\d+)$/.exec(String(row.id))?.[1]);
      const s = states.get(rootId);
      if (s) await applyResolution(ctx, row, s, env.tools, authorRulesOf(env));
    }
  }
}
/** Saves PR rows with `merged_with_open_finding` = merged and at least one unresolved Aikido inline thread. */
export async function savePullRequests(ctx: Ctx, repo: string, prs: Map<number, Rec>): Promise<void> {
  const rows: Rec[] = [];
  for (const [pr, row] of prs) {
    const threads = (await ok(ctx.service.from('threads').select('*').eq('repo', repo).eq('pr_number', pr))) ?? [];
    // Conversation threads have no resolution state, so only inline threads can be "open".
    const open = threads.some((t) => t.kind === 'inline' && t.resolved !== true);
    rows.push({ ...row, merged_with_open_finding: row.state === 'merged' && open });
  }
  await upsertBatches(ctx.service, 'pull_requests', rows, 'repo,number');
}
