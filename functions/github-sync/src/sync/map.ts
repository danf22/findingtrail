import { conversationThreadId as toolConversationThreadId, reviewCommentId, type GithubComment } from '@findingtrail/domain';
/** Subset of the GitHub REST/webhook comment payloads that the sync reads. Bodies are never logged. */
export interface ApiUser {
  login?: string;
  type?: string;
}
export interface ApiInlineComment {
  id: number;
  pull_request_url?: string;
  user?: ApiUser | null;
  body?: string | null;
  created_at: string;
  updated_at?: string;
  in_reply_to_id?: number | null;
  path?: string | null;
  line?: number | null;
  original_line?: number | null;
  html_url?: string;
}
export interface ApiIssueComment {
  id: number;
  issue_url?: string;
  html_url?: string;
  user?: ApiUser | null;
  body?: string | null;
  created_at: string;
  updated_at?: string;
}
export interface ApiReview {
  id: number;
  user?: ApiUser | null;
  body?: string | null;
  /** APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED or PENDING. */
  state?: string;
  submitted_at?: string | null;
  html_url?: string;
}
export interface ApiPull {
  /** GitHub pull request id (not the number). */
  id?: number;
  number: number;
  title?: string | null;
  /** Description; read only to find an AutoFix severity, never stored. */
  body?: string | null;
  user?: ApiUser | null;
  state?: string;
  merged_at?: string | null;
  closed_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  merged_by?: ApiUser | null;
  html_url?: string | null;
  base?: { ref?: string | null } | null;
  /** Read only to tell a Dependabot PR's ecosystem (`dependabot/npm_and_yarn/...`); never stored. */
  head?: { ref?: string | null } | null;
}
/**
 * Longest comment body stored. GitHub allows 65,536 characters per comment, but some PR comments (for example
 * pasted logs) are larger; a few of those in one batch made the backend reject the write. The start of the
 * comment, where scanners put the title and severity, is kept.
 */
export const MAX_BODY_CHARS = 20_000;
export const TRUNCATED_NOTE = '\n\n[comment truncated by FindingTrail]';
export function capBody(body: string | null | undefined): string {
  const b = body ?? '';
  return b.length > MAX_BODY_CHARS ? b.slice(0, MAX_BODY_CHARS) + TRUNCATED_NOTE : b;
}
const lastNumber = (url: string | undefined): number | null => {
  const n = Number(/\/(\d+)$/.exec(url ?? '')?.[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
export function mapInline(repo: string, c: ApiInlineComment): GithubComment | null {
  const prNumber = lastNumber(c.pull_request_url);
  if (prNumber === null) return null;
  return {
    id: c.id,
    kind: 'inline',
    repo,
    prNumber,
    author: c.user?.login ?? '',
    authorType: c.user?.type ?? 'User',
    body: capBody(c.body),
    createdAt: c.created_at,
    updatedAt: c.updated_at ?? c.created_at,
    inReplyToId: c.in_reply_to_id ?? null,
    path: c.path ?? null,
    line: c.line ?? c.original_line ?? null,
    url: c.html_url,
  };
}
/** Issue comments on plain issues are dropped: only those whose URL points to a pull request count. */
export function mapIssue(repo: string, c: ApiIssueComment): GithubComment | null {
  if (!c.html_url?.includes('/pull/')) return null;
  const prNumber = lastNumber(c.issue_url);
  if (prNumber === null) return null;
  return {
    id: c.id,
    kind: 'conversation',
    repo,
    prNumber,
    author: c.user?.login ?? '',
    authorType: c.user?.type ?? 'User',
    body: capBody(c.body),
    createdAt: c.created_at,
    updatedAt: c.updated_at ?? c.created_at,
    inReplyToId: null,
    url: c.html_url,
  };
}
/** A submitted review as a conversation comment of the PR thread. PENDING reviews are drafts and are skipped. */
export function mapReview(repo: string, prNumber: number, r: ApiReview): GithubComment | null {
  const state = (r.state ?? '').toUpperCase();
  if (state === 'PENDING' || !r.submitted_at) return null;
  const body = r.body?.trim() ? r.body : `[review: ${state.toLowerCase() || 'commented'}]`;
  const id = reviewCommentId(r.id);
  return {
    id,
    kind: 'conversation',
    repo,
    prNumber,
    author: r.user?.login ?? '',
    authorType: r.user?.type ?? 'User',
    body: capBody(body),
    createdAt: r.submitted_at,
    updatedAt: r.submitted_at,
    inReplyToId: null,
    url: r.html_url,
  };
}
/** An inline review comment as a conversation comment of the PR thread of a PR-level tool. */
export function mapInlineAsConversation(repo: string, c: ApiInlineComment): GithubComment | null {
  const m = mapInline(repo, c);
  return m ? { ...m, kind: 'conversation', inReplyToId: null, path: null, line: null } : null;
}
export const inlineThreadId = (repo: string, pr: number, rootId: number) => `${repo}#${pr}:inline:${rootId}`;
export const conversationThreadId = (repo: string, pr: number, tool = 'aikido') => toolConversationThreadId(repo, pr, tool);
export function prRow(repo: string, p: ApiPull) {
  const merged = Boolean(p.merged_at);
  return {
    repo,
    number: p.number,
    title: p.title ?? null,
    author: p.user?.login ?? null,
    state: merged ? 'merged' : p.state === 'closed' ? 'closed' : 'open',
    base_ref: p.base?.ref ?? null,
    created_at: p.created_at ?? null,
    merged_at: p.merged_at ?? null,
    closed_at: p.closed_at ?? null,
    url: p.html_url ?? null,
  };
}
