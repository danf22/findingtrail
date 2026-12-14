import type { Severity } from '../types';
import type { ReplyClassification, ReplyLabel } from '../ai/types';
/** Flat thread as served by the data layer (without comments). */
export interface RowThread {
  id: string;
  repo: string;
  prNumber: number;
  kind: 'inline' | 'conversation' | 'pull_request';
  /** Scanner tool that opened the thread ('aikido', 'snyk', ...). */
  tool: string;
  path: string | null;
  line: number | null;
  findingType: string;
  severity: Severity;
  resolved: boolean;
  resolvedBy: string | null;
  resolvedByKind: 'aikido' | 'person' | null;
  outdated: boolean;
  firstDevReplyAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
}
/**
 * GitHub only lets inline review threads be resolved; conversation comments have no resolution state. A
 * pull_request thread (AWS Continuum) counts as resolved when its PR is merged.
 */
export const isResolvable = (t: Pick<RowThread, 'kind'>): boolean => t.kind === 'inline' || t.kind === 'pull_request';
export interface RowPullRequest {
  repo: string;
  number: number;
  title: string;
  author: string;
  state: 'open' | 'merged' | 'closed';
  url: string;
  createdAt: string;
  mergedAt: string | null;
  closedAt: string | null;
  mergedWithOpenFinding: boolean;
}
export interface RowComment {
  githubId: number;
  author: string;
  role: 'aikido' | 'dev' | 'other_bot';
  body: string;
  createdAt: string;
  deleted: boolean;
  url: string;
}
/** Thread + PR + comments: the unit shown by the explorer and the export. */
export interface ThreadRow {
  thread: RowThread;
  pr: RowPullRequest | null;
  comments: RowComment[];
  /** Label of the dev replies of this thread (AI or admin correction). Absent until classified. */
  classification?: ReplyClassification | null;
}
export const CODE_HOSTS = ['github', 'gitlab'] as const;
export type CodeHost = (typeof CODE_HOSTS)[number];
/** GitLab repos are stored with their host in front (gitlab.com/group/project): three or more parts. */
export const repoHost = (repo: string): CodeHost => (repo.split('/').length > 2 ? 'gitlab' : 'github');
export interface ThreadFilters {
  repo?: string;
  /** Scanner tool id ('aikido', 'snyk', ...): exact match. */
  tool?: string;
  /** Inclusive date YYYY-MM-DD (UTC) on thread creation. */
  from?: string;
  /** Inclusive date YYYY-MM-DD (UTC). */
  to?: string;
  type?: string;
  severity?: Severity;
  /** Only resolvable (inline) threads match; conversation threads are excluded whenever this is set. */
  resolved?: boolean;
  hasDevReply?: boolean;
  prAuthor?: string;
  /** Login of a dev who commented in the thread. */
  devResponder?: string;
  prState?: 'open' | 'merged' | 'closed';
  /** Free-text search: all words must appear. */
  text?: string;
  /** Open threads of merged PRs with an open finding. */
  mergedWithOpenFinding?: boolean;
  /** Excludes threads that are not security findings (`NON_FINDING_TYPES`). Dashboard metrics and their drill-downs set it. */
  findingsOnly?: boolean;
  /** Reply classification label (AI or admin). */
  classification?: ReplyLabel;
  /** Threads with a developer reply that has no classification yet (setup guide counts). Not in URLs. */
  unclassified?: boolean;
  /** Code host of the repository: GitHub (owner/repo) or GitLab (host/group/project). */
  host?: CodeHost;
  /** PR number (together with repo). */
  pr?: number;
}
