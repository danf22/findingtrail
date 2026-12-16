import {
  buildConversationThreads,
  buildInlineThreads,
  dependabotBumps,
  dependabotEcosystem,
  matchTool,
  parseToolComment,
  toolById,
  withPrTitleSeverity,
  type GithubComment,
  type ParsedFinding,
  type Thread,
} from '@findingtrail/domain';
import type { Ctx } from '../context';
import { GithubError } from '../github/client';
import { dependabotAdvisoryFinding } from './advisories';
import { authorRulesOf, type SyncEnv } from './config';
import { ok, upsertBatches } from './db';
import {
  conversationThreadId,
  inlineThreadId,
  mapInline,
  mapIssue,
  prRow,
  type ApiInlineComment,
  type ApiIssueComment,
  type ApiPull,
} from './map';
type Rec = Record<string, unknown>;
export interface IngestInput {
  inline: ApiInlineComment[];
  issue: ApiIssueComment[];
  /** PR payloads already in hand (webhooks, GitLab); other PRs are fetched once. */
  pulls?: Map<number, ApiPull>;
  /** Comments already mapped (GitLab): every thread root is in the list, so nothing is fetched from GitHub. */
  comments?: GithubComment[];
  /**
   * Called after each pull request is stored, in processing order. `safeSince` is a timestamp such that every
   * comment of the input updated before it is already stored, so it can be saved as the resume cursor.
   */
  onPullRequestDone?: (pr: number, row: Rec | null, safeSince: string | null) => Promise<void>;
}
export interface IngestResult {
  comments: number;
  threads: number;
  /** PRs that now have at least one Aikido thread, with their metadata row. */
  prs: Map<number, Rec>;
  /** Latest `updated_at` in the delta (for the incremental cursor). */
  maxUpdated: string | null;
}
const rootOf = (c: GithubComment) => c.inReplyToId ?? c.id;
/**
 * Rebuilds a comment from the stored row. The author type is not stored, so any bot role ('aikido' or 'other_bot')
 * maps back to 'Bot': rows synced before bot-ness was required keep their tool until their comment is fetched again.
 */
function fromRow(row: Rec, repo: string, pr: number, kind: 'inline' | 'conversation', rootId: number | null, root: Rec | undefined): GithubComment {
  const id = Number(row.github_id);
  const isRoot = kind === 'inline' && id === rootId;
  return {
    id,
    kind,
    repo,
    prNumber: pr,
    author: String(row.author ?? ''),
    authorType: row.role === 'other_bot' || row.role === 'aikido' ? 'Bot' : 'User',
    body: String(row.body ?? ''),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? row.created_at ?? ''),
    deleted: row.deleted === true,
    url: typeof row.url === 'string' ? row.url : undefined,
    inReplyToId: kind === 'inline' && !isRoot ? rootId : null,
    path: isRoot ? ((root?.path as string | null | undefined) ?? null) : null,
    line: isRoot ? ((root?.line as number | null | undefined) ?? null) : null,
  };
}
export const NEW_THREAD_DEFAULTS = { resolved: false, resolved_state: 'open', resolved_by: null, resolved_by_kind: null, outdated: false, resolved_at: null, classification: null };
function threadRow(t: Thread, existing: Rec | undefined, env: SyncEnv, prTitle: string | null, prBody: string | null, dependabot: ParsedFinding | null): Rec {
  const first = t.comments.find((c) => c.role === 'aikido') ?? t.comments[0]!;
  const parsed = parseToolComment(t.tool, first.body, toolById(env.tools, t.tool)?.rules, t.path);
  const finding =
    t.tool === 'aikido' ? withPrTitleSeverity(parsed, prTitle, prBody) : t.tool === 'dependabot' && dependabot ? dependabot : parsed;
  return {
    ...NEW_THREAD_DEFAULTS,
    ...existing,
    id: t.id,
    repo: t.repo,
    pr_number: t.prNumber,
    kind: t.kind,
    tool: t.tool,
    path: t.path,
    line: t.line,
    finding_type: finding.type,
    severity: finding.severity,
    first_dev_reply_at: t.firstDevReplyAt,
    created_at: first.createdAt,
  };
}
/**
 * Turns a delta of GitHub comments into thread, comment and PR rows (idempotent upserts).
 * A touched thread is rebuilt from its stored comments plus the delta, so partial deltas never shrink a thread.
 */
/** The pull request, or null when GitHub answers 404 (the PR was deleted). */
export async function getPull(env: SyncEnv, repo: string, pr: number): Promise<ApiPull | null> {
  try {
    return await env.gh.request<ApiPull>('GET', `/repos/${repo}/pulls/${pr}`);
  } catch (e) {
    if (e instanceof GithubError && e.status === 404) return null;
    throw e;
  }
}
export async function ingestComments(ctx: Ctx, repo: string, input: IngestInput, env: SyncEnv): Promise<IngestResult> {
  const delta = [
    ...input.inline.map((c) => mapInline(repo, c)),
    ...input.issue.map((c) => mapIssue(repo, c)),
    ...(input.comments ?? []),
  ].filter((c): c is GithubComment => c !== null);
  let maxUpdated: string | null = null;
  for (const u of [...input.inline, ...input.issue].map((c) => c.updated_at ?? c.created_at).concat((input.comments ?? []).map((c) => c.updatedAt ?? c.createdAt))) {
    if (!maxUpdated || u > maxUpdated) maxUpdated = u;
  }
  const byPr = new Map<number, GithubComment[]>();
  for (const c of delta) byPr.set(c.prNumber, [...(byPr.get(c.prNumber) ?? []), c]);
  // Pull requests in order of their earliest updated comment: after PR k is stored, every comment updated before
  // the earliest comment of PR k+1 belongs to PRs 1..k, so that timestamp is a safe resume point.
  const firstUpdated = (list: GithubComment[]) => list.reduce((m, c) => { const u = c.updatedAt ?? c.createdAt; return u < m ? u : m; }, '9999');
  const order = [...byPr.entries()].map(([pr, list]) => ({ pr, list, first: firstUpdated(list) })).sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : a.pr - b.pr));
  const result: IngestResult = { comments: 0, threads: 0, prs: new Map(), maxUpdated };
  for (let i = 0; i < order.length; i++) {
    const { pr, list } = order[i]!;
    const safeSince = order[i + 1]?.first ?? null;
    const done = async (row: Rec | null) => input.onPullRequestDone?.(pr, row, safeSince);
    env.guard();
    const storedThreads = (await ok(ctx.service.from('threads').select('*').eq('repo', repo).eq('pr_number', pr))) ?? [];
    const threadById = new Map(storedThreads.map((t) => [String(t.id), t]));
    const rootIds = new Set(list.filter((c) => c.kind === 'inline').map(rootOf));
    const hasConversation = list.some((c) => c.kind === 'conversation');
    const touched = new Set<string>();
    const merged = new Map<number, GithubComment>();
    const load = async (tid: string, kind: 'inline' | 'conversation', rootId: number | null) => {
      touched.add(tid);
      const rows = (await ok(ctx.service.from('comments').select('*').eq('thread_id', tid))) ?? [];
      for (const row of rows) {
        const c = fromRow(row, repo, pr, kind, rootId, threadById.get(tid));
        merged.set(c.id, c);
      }
    };
    for (const rootId of rootIds) await load(inlineThreadId(repo, pr, rootId), 'inline', rootId);
    if (hasConversation) {
      // A new comment can belong to any tool's thread: reload every stored conversation thread of the PR.
      const stored = storedThreads.filter((t) => t.kind === 'conversation').map((t) => String(t.id));
      for (const tid of stored.length ? stored : [conversationThreadId(repo, pr)]) await load(tid, 'conversation', null);
    }
    for (const c of list) merged.set(c.id, c);
    for (const rootId of rootIds) {
      if (merged.has(rootId)) continue;
      // The root is older than the delta and not stored: fetch it, or drop its replies if it is gone.
      try {
        const raw = await env.gh.request<ApiInlineComment>('GET', `/repos/${repo}/pulls/comments/${rootId}`);
        const c = mapInline(repo, raw);
        if (c) merged.set(c.id, c);
      } catch (e) {
        if (!(e instanceof GithubError && e.status === 404)) throw e;
      }
    }
    const all = [...merged.values()];
    // A PR with a pull_request thread keeps its human conversation comments there: one comment, one thread.
    const hasPrThread = storedThreads.some((t) => t.kind === 'pull_request');
    const conversationInput = hasPrThread ? all.filter((c) => c.kind !== 'conversation' || matchTool(c.author, env.tools, c.authorType)) : all;
    const threads = [
      ...buildInlineThreads(all, env.tools, authorRulesOf(env)).filter((t) => t.prNumber === pr),
      ...buildConversationThreads(conversationInput, env.tools, authorRulesOf(env)).filter((t) => t.prNumber === pr),
    ].filter((t) => touched.has(t.id) || (t.kind === 'conversation' && hasConversation));
    if (!threads.length) {
      await done(null);
      continue;
    }
    const pull = input.pulls?.get(pr) ?? (await getPull(env, repo, pr));
    if (!pull) {
      // GitHub can remove a pull request (spam, account deletion) while its issue and comments remain.
      ctx.log({ event: 'pull_request_gone', repo, pr });
      await done(null);
      continue;
    }
    // Dependabot comments say nothing about risk; the PR body lists the bumps, and GitHub's advisories say what they fix.
    const dependabot = threads.some((t) => t.tool === 'dependabot')
      ? await dependabotAdvisoryFinding(env.gh, dependabotBumps(pull.title, pull.body), dependabotEcosystem(pull.head?.ref), env.guard, (e) => ctx.log({ ...e, repo, pr }))
      : null;
    await upsertBatches(ctx.service, 'threads', threads.map((t) => threadRow(t, threadById.get(t.id), env, pull.title ?? null, pull.body ?? null, dependabot)), 'id');
    const commentRows = threads.flatMap((t) =>
      t.comments.map((c) => ({
        github_id: c.id,
        thread_id: t.id,
        author: c.author,
        role: c.role,
        body: c.body,
        created_at: c.createdAt,
        updated_at: c.updatedAt ?? c.createdAt,
        deleted: c.deleted === true,
        url: c.url ?? null,
      })),
    );
    await upsertBatches(ctx.service, 'comments', commentRows, 'github_id');
    result.threads += threads.length;
    result.comments += commentRows.length;
    const row = prRow(repo, pull);
    result.prs.set(pr, row);
    await done(row);
  }
  return result;
}
