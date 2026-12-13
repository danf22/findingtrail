import { classifyAuthor } from './authors';
import { DEFAULT_TOOLS, legacyTools, matchTool, type ToolConfig } from './tools';
import type { GithubComment, Thread, ThreadComment } from './types';

const byDate = (a: GithubComment, b: GithubComment) =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id - b.id;

/** `tools` is the tool list, or (legacy) a single Aikido bot pattern. */
const toToolList = (tools: ToolConfig[] | string): ToolConfig[] => (typeof tools === 'string' ? legacyTools(tools) : tools);

function withRole(c: GithubComment, tools: ToolConfig[]): ThreadComment {
  return { ...c, role: classifyAuthor(c.author, c.authorType, tools) };
}

function firstDevReply(comments: ThreadComment[]): string | null {
  const dev = comments.find((c) => c.role === 'dev' && !c.deleted);
  return dev ? dev.createdAt : null;
}

/** Id of the conversation thread of a tool on a PR. Aikido keeps the legacy id `repo#pr:conversation`. */
export function conversationThreadId(repo: string, prNumber: number, tool: string): string {
  return tool === 'aikido' ? `${repo}#${prNumber}:conversation` : `${repo}#${prNumber}:conversation:${tool}`;
}

/** One thread per scanner-tool root comment, with the comments whose in_reply_to_id points to that root. */
export function buildInlineThreads(comments: GithubComment[], tools: ToolConfig[] | string = DEFAULT_TOOLS): Thread[] {
  const list = toToolList(tools);
  const inline = comments.filter((c) => c.kind === 'inline');
  const roots = inline.filter((c) => !c.inReplyToId && matchTool(c.author, list, c.authorType));
  return roots.sort(byDate).map((root) => {
    const replies = inline.filter((c) => c.inReplyToId === root.id && c.repo === root.repo);
    const all = [root, ...replies].sort(byDate).map((c) => withRole(c, list));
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
export function buildConversationThreads(comments: GithubComment[], tools: ToolConfig[] | string = DEFAULT_TOOLS): Thread[] {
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
      if (tool) current = tool.id;
      if (current === null) continue;
      groups.set(current, [...(groups.get(current) ?? []), c]);
    }
    for (const [toolId, group] of groups) {
      const included = group.map((c) => withRole(c, list));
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
