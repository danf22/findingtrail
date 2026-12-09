export type AuthorRole = 'aikido' | 'dev' | 'other_bot';
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info' | 'unknown';
/** Finding type: a value configurable through rules, or 'unknown'. */
export type FindingType = string;
export type ThreadKind = 'inline' | 'conversation';

export interface GithubComment {
  id: number;
  kind: ThreadKind;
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
