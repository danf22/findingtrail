import { isGitlabReservedBot, type GithubComment, type GitlabScannerAccount } from '@findingtrail/domain';
import { capBody, type ApiPull } from '../sync/map';
import type { ThreadState } from '../sync/resolution';

/** Subset of the GitLab REST payloads the sync reads. Bodies are never logged. */
export interface GlUser {
  username?: string;
  bot?: boolean;
}
export interface GlMergeRequest {
  iid: number;
  title?: string | null;
  description?: string | null;
  state?: string;
  author?: GlUser | null;
  created_at?: string | null;
  updated_at: string;
  merged_at?: string | null;
  closed_at?: string | null;
  web_url?: string | null;
  target_branch?: string | null;
  source_branch?: string | null;
  /** Number of non-system notes, present in the list response. Read as untrusted: see hasNoUserNotes. */
  user_notes_count?: unknown;
}
export interface GlNote {
  id: number;
  type?: string | null;
  body?: string | null;
  author?: GlUser | null;
  created_at: string;
  updated_at?: string | null;
  system?: boolean;
  resolvable?: boolean;
  resolved?: boolean;
  resolved_by?: GlUser | null;
  position?: { new_path?: string | null; old_path?: string | null; new_line?: number | null; old_line?: number | null } | null;
}
export interface GlDiscussion {
  id: string;
  individual_note?: boolean;
  notes: GlNote[];
}
export interface GlProject {
  id: number;
  path_with_namespace: string;
  archived?: boolean;
  visibility?: string;
  web_url?: string;
}

/** Repo name of a GitLab project: host and path, so it never collides with a GitHub owner/repo. */
export function gitlabRepoName(baseUrl: string, project: Pick<GlProject, 'path_with_namespace'>): string {
  return `${new URL(baseUrl).host}${new URL(baseUrl).pathname.replace(/\/+$/, '')}/${project.path_with_namespace}`;
}

/** The fields of a merge request that FindingTrail stores, in the shape the GitHub sync already uses. */
export function mergeRequestToPull(mr: GlMergeRequest): ApiPull {
  const merged = mr.state === 'merged';
  return {
    number: mr.iid,
    title: mr.title ?? null,
    body: mr.description ?? null,
    user: { login: mr.author?.username ?? '', type: mr.author?.bot ? 'Bot' : 'User' },
    state: mr.state === 'opened' ? 'open' : 'closed',
    // Very old merged merge requests have no merged_at: the last update is the closest time GitLab gives.
    merged_at: merged ? (mr.merged_at ?? mr.closed_at ?? mr.updated_at) : null,
    closed_at: mr.state === 'opened' ? null : (mr.closed_at ?? mr.merged_at ?? mr.updated_at),
    created_at: mr.created_at ?? null,
    html_url: mr.web_url ?? null,
    base: { ref: mr.target_branch ?? null },
    head: { ref: mr.source_branch ?? null },
  };
}

/**
 * Usernames (lower case) of the accounts the admin listed as scanners. Only an exact username counts: GitLab usernames
 * are unique, and a pattern would let anyone register a look-alike name and have it read as a scanner.
 */
const listed = (accounts: GitlabScannerAccount[]) => new Set(accounts.map((a) => a.username.toLowerCase()));
const isListed = (set: Set<string>, u: GlUser | null | undefined) => Boolean(u?.username) && set.has(u!.username!.toLowerCase());
const user = (note: GlNote, accounts: Set<string>) => ({
  author: note.author?.username ?? '',
  // GitLab does not flag project and group access token bots or service accounts as bots: their reserved names do.
  authorType: note.author?.bot || isListed(accounts, note.author) || isGitlabReservedBot(note.author?.username ?? '') ? 'Bot' : 'User',
});

/**
 * Comments of one merge request. A discussion on the diff (`DiffNote`) is an inline thread: the first note is
 * the root, the rest reply to it. Every other note (overview comments and their replies) is a conversation
 * comment. System notes ("added 2 commits") are dropped. An author in `scannerAccounts` is read as a bot even when
 * GitLab does not flag it (the tool comes from `withGitlabAccounts`, not from the bot pattern).
 */
export function discussionsToComments(repo: string, mr: GlMergeRequest, discussions: GlDiscussion[], scannerAccounts: GitlabScannerAccount[] = []): GithubComment[] {
  const accounts = listed(scannerAccounts);
  const out: GithubComment[] = [];
  const url = (n: GlNote) => (mr.web_url ? `${mr.web_url}#note_${n.id}` : undefined);
  for (const d of discussions) {
    const notes = d.notes.filter((n) => !n.system);
    if (!notes.length) continue;
    const root = notes[0]!;
    const inline = root.type === 'DiffNote';
    for (const n of notes) {
      const isRoot = n.id === root.id;
      out.push({
        id: n.id,
        kind: inline ? 'inline' : 'conversation',
        repo,
        prNumber: mr.iid,
        ...user(n, accounts),
        body: capBody(n.body),
        createdAt: n.created_at,
        updatedAt: n.updated_at ?? n.created_at,
        inReplyToId: inline && !isRoot ? root.id : null,
        path: inline && isRoot ? (root.position?.new_path ?? root.position?.old_path ?? null) : null,
        line: inline && isRoot ? (root.position?.new_line ?? root.position?.old_line ?? null) : null,
        url: url(n),
      });
    }
  }
  return out;
}

/** Resolution of the diff discussions, keyed by the root note id (the id of the inline thread). */
export function discussionStates(discussions: GlDiscussion[]): Map<number, ThreadState> {
  const out = new Map<number, ThreadState>();
  for (const d of discussions) {
    const root = d.notes.find((n) => !n.system);
    if (!root || root.type !== 'DiffNote' || root.resolvable === false) continue;
    out.set(root.id, { resolved: root.resolved === true, outdated: false, resolvedBy: root.resolved ? (root.resolved_by?.username ?? null) : null });
  }
  return out;
}
