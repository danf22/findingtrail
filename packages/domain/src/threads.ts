import { classifyAuthor } from './authors';
import type { GithubComment, Thread, ThreadComment } from './types';

const byDate = (a: GithubComment, b: GithubComment) =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id - b.id;

function withRole(c: GithubComment, pattern?: string): ThreadComment {
  return { ...c, role: classifyAuthor(c.author, c.authorType, pattern) };
}

function firstDevReply(comments: ThreadComment[]): string | null {
  const dev = comments.find((c) => c.role === 'dev' && !c.deleted);
  return dev ? dev.createdAt : null;
}

/** One thread per Aikido root comment, with the comments whose in_reply_to_id points to that root. */
export function buildInlineThreads(comments: GithubComment[], botPattern?: string): Thread[] {
  const inline = comments.filter((c) => c.kind === 'inline');
  const roots = inline.filter(
    (c) => !c.inReplyToId && classifyAuthor(c.author, c.authorType, botPattern) === 'aikido',
  );
  return roots.sort(byDate).map((root) => {
    const replies = inline.filter((c) => c.inReplyToId === root.id && c.repo === root.repo);
    const all = [root, ...replies].sort(byDate).map((c) => withRole(c, botPattern));
    return {
      id: `${root.repo}#${root.prNumber}:inline:${root.id}`,
      repo: root.repo,
      prNumber: root.prNumber,
      kind: 'inline',
      path: root.path ?? null,
      line: root.line ?? null,
      comments: all,
      firstDevReplyAt: firstDevReply(all),
      approximate: false,
    };
  });
}

/** One thread per PR: Aikido comments and dev comments posted after the first Aikido comment. */
export function buildConversationThreads(comments: GithubComment[], botPattern?: string): Thread[] {
  const groups = new Map<string, GithubComment[]>();
  for (const c of comments.filter((x) => x.kind === 'conversation')) {
    const key = `${c.repo}#${c.prNumber}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const threads: Thread[] = [];
  for (const [key, list] of groups) {
    const sorted = [...list].sort(byDate);
    const first = sorted.find((c) => classifyAuthor(c.author, c.authorType, botPattern) === 'aikido');
    if (!first) continue;
    const included = sorted
      .map((c) => withRole(c, botPattern))
      .filter((c) => c.role === 'aikido' || byDate(first, c) <= 0);
    threads.push({
      id: `${key}:conversation`,
      repo: first.repo,
      prNumber: first.prNumber,
      kind: 'conversation',
      path: null,
      line: null,
      comments: included,
      firstDevReplyAt: firstDevReply(included),
      approximate: true,
    });
  }
  return threads;
}
