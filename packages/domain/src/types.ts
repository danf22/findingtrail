/**
 * Author role. 'aikido' is the stored value for a bot of any configured scanner tool (Aikido, Snyk, Wiz, ...), i.e.
 * a generic "scanner bot"; it is kept so existing rows need no data migration. The UI shows the tool name instead.
 */
export type AuthorRole = 'aikido' | 'dev' | 'other_bot';
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info' | 'unknown';
/** Finding type: a value configurable through rules, or 'unknown'. */
export type FindingType = string;
/** 'pull_request': one thread per PR of a PR-level tool (AWS Continuum), rooted in the PR description. */
export type ThreadKind = 'inline' | 'conversation' | 'pull_request';
/** Kind of a stored GitHub comment. Comments inside a pull_request thread stay 'conversation'. */
export type CommentKind = 'inline' | 'conversation';

export interface GithubComment {
  id: number;
  kind: CommentKind;
  repo: string;
  prNumber: number;
  /** GitHub login */
  author: string;
  /** GitHub user.type: 'User' | 'Bot' | ... */
  authorType: string;
  body: string;
  createdAt: string;
  updatedAt?: string;
  inReplyToId?: number | null;
  path?: string | null;
  line?: number | null;
  url?: string;
  deleted?: boolean;
}

export interface ThreadComment extends GithubComment {
  role: AuthorRole;
}

export interface Thread {
  id: string;
  repo: string;
  prNumber: number;
  kind: ThreadKind;
  /** Id of the scanner tool that opened the thread ('aikido', 'snyk', ...). */
  tool: string;
  path: string | null;
  line: number | null;
  comments: ThreadComment[];
  /** First reply from a dev (not deleted); null if there is none. */
  firstDevReplyAt: string | null;
  /** true for conversation threads: the association is approximate. */
  approximate: boolean;
}

export interface FindingRule<T extends string> {
  value: T;
  /** Regular expression (case-insensitive). */
  pattern: string;
}

export interface ParserRules {
  types: FindingRule<string>[];
  severities: FindingRule<Exclude<Severity, 'unknown' | 'info'>>[];
}

export interface ParsedFinding {
  type: FindingType;
  severity: Severity;
}
