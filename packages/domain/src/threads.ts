import type { AuthorRules } from './author-rules';
import { classifyAuthor } from './authors';
import { continuumTitle } from './continuum';
import { DEFAULT_TOOLS, isPullRequestTool, legacyTools, matchTool, type ToolConfig } from './tools';
import type { GithubComment, Thread, ThreadComment } from './types';

const byDate = (a: GithubComment, b: GithubComment) =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id - b.id;

/** `tools` is the tool list, or (legacy) a single Aikido bot pattern. */
const toToolList = (tools: ToolConfig[] | string): ToolConfig[] => (typeof tools === 'string' ? legacyTools(tools) : tools);

function withRole(c: GithubComment, tools: ToolConfig[], rules?: AuthorRules): ThreadComment {
  return { ...c, role: classifyAuthor(c.author, c.authorType, tools, rules) };
}

function firstDevReply(comments: ThreadComment[]): string | null {
  const dev = comments.find((c) => c.role === 'dev' && !c.deleted);
  return dev ? dev.createdAt : null;
}

/** Synthetic comment ids are negative, so they cannot collide with GitHub ids. PR descriptions: -(1e13 + pull id). */
export const PR_ROOT_ID_BASE = 1e13;
/** Submitted reviews: -(2e13 + review id). */
export const REVIEW_ID_BASE = 2e13;
export const pullRequestRootId = (pullId: number): number => -(PR_ROOT_ID_BASE + pullId);
export const reviewCommentId = (reviewId: number): number => -(REVIEW_ID_BASE + reviewId);
export const isPullRequestRootId = (id: number): boolean => id <= -PR_ROOT_ID_BASE && id > -REVIEW_ID_BASE;
/** Id of the thread of a PR-level tool on a PR. */
export const pullRequestThreadId = (repo: string, prNumber: number, tool: string): string => `${repo}#${prNumber}:pull_request:${tool}`;
/** Id of the conversation thread of a tool on a PR. Aikido keeps the legacy id `repo#pr:conversation`. */
export function conversationThreadId(repo: string, prNumber: number, tool: string): string {
  return tool === 'aikido' ? `${repo}#${prNumber}:conversation` : `${repo}#${prNumber}:conversation:${tool}`;
}

/** One thread per scanner-tool root comment, with the comments whose in_reply_to_id points to that root. */
export function buildInlineThreads(comments: GithubComment[], tools: ToolConfig[] | string = DEFAULT_TOOLS, rules?: AuthorRules): Thread[] {
  const list = toToolList(tools);
  const inline = comments.filter((c) => c.kind === 'inline');
  const roots = inline.filter((c) => !c.inReplyToId && matchTool(c.author, list, c.authorType));
  return roots.sort(byDate).map((root) => {
    const replies = inline.filter((c) => c.inReplyToId === root.id && c.repo === root.repo);
    const all = [root, ...replies].sort(byDate).map((c) => withRole(c, list, rules));
    return {
      id: `${root.repo}#${root.prNumber}:inline:${root.id}`,
      repo: root.repo,
      prNumber: root.prNumber,
      kind: 'inline',
      tool: matchTool(root.author, list, root.authorType)!.id,
      path: root.path ?? null,
      line: root.line ?? null,
      comments: all,
      firstDevReplyAt: firstDevReply(all),
      approximate: false,
    };
  });
}

/**
 * One thread per PR and tool: the tool's bot comments, plus every other comment (dev or other bot) posted after the
 * tool's latest comment and before another tool speaks. A comment lands in exactly one thread (`comments.github_id`
 * is a primary key); comments before any tool comment are dropped.
 */
export function buildConversationThreads(comments: GithubComment[], tools: ToolConfig[] | string = DEFAULT_TOOLS, rules?: AuthorRules): Thread[] {
  const list = toToolList(tools);
  const prs = new Map<string, GithubComment[]>();
  for (const c of comments.filter((x) => x.kind === 'conversation')) {
    const key = `${c.repo}#${c.prNumber}`;
    prs.set(key, [...(prs.get(key) ?? []), c]);
  }
  const threads: Thread[] = [];
  for (const prComments of prs.values()) {
    const groups = new Map<string, GithubComment[]>();
    let current: string | null = null;
    for (const c of [...prComments].sort(byDate)) {
      const tool = matchTool(c.author, list, c.authorType);
      // Comments of a PR-level tool belong to its pull_request thread (buildPullRequestThreads).
      if (tool && isPullRequestTool(tool.id)) continue;
      if (tool) current = tool.id;
      if (current === null) continue;
      groups.set(current, [...(groups.get(current) ?? []), c]);
    }
    for (const [toolId, group] of groups) {
      const included = group.map((c) => withRole(c, list, rules));
      const first = group[0]!;
      threads.push({
        id: conversationThreadId(first.repo, first.prNumber, toolId),
        repo: first.repo,
        prNumber: first.prNumber,
        kind: 'conversation',
        tool: toolId,
        path: null,
        line: null,
        comments: included,
        firstDevReplyAt: firstDevReply(included),
        approximate: true,
      });
    }
  }
  return threads;
}

/** The PR fields buildPullRequestThreads needs. `id` is the GitHub pull request id (not the number). */
export interface PullRequestInput {
  id: number;
  repo: string;
  number: number;
  title: string;
  /** PR description; may be empty or null. */
  body: string | null;
  author: string;
  authorType: string;
  createdAt: string;
  url?: string;
}
/**
 * One thread per PR opened by a PR-level tool (AWS Continuum). The root comment is synthesised from the PR
 * description (or the cleaned title when it is empty); `comments` are the issue comments, reviews and review
 * comments of those PRs, all of kind 'conversation'.
 */
export function buildPullRequestThreads(
  pulls: PullRequestInput[],
  comments: GithubComment[],
  tools: ToolConfig[] | string = DEFAULT_TOOLS,
  rules?: AuthorRules,
): Thread[] {
  const list = toToolList(tools);
  const out: Thread[] = [];
  for (const pr of pulls) {
    const tool = matchTool(pr.author, list, pr.authorType);
    if (!tool || !isPullRequestTool(tool.id)) continue;
    const root: GithubComment = {
      id: pullRequestRootId(pr.id),
      kind: 'conversation',
      repo: pr.repo,
      prNumber: pr.number,
      author: pr.author,
      authorType: pr.authorType,
      body: pr.body && pr.body.trim() ? pr.body : continuumTitle(pr.title),
      createdAt: pr.createdAt,
      url: pr.url,
    };
    const rest = comments.filter((c) => c.repo === pr.repo && c.prNumber === pr.number && c.id !== root.id).sort(byDate);
    const all = [root, ...rest].map((c) => withRole(c, list, rules));
    out.push({
      id: pullRequestThreadId(pr.repo, pr.number, tool.id),
      repo: pr.repo,
      prNumber: pr.number,
      kind: 'pull_request',
      tool: tool.id,
      path: null,
      line: null,
      comments: all,
      firstDevReplyAt: firstDevReply(all),
      approximate: false,
    });
  }
  return out;
}
