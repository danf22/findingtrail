export type AuthorRole = 'aikido' | 'dev' | 'otro_bot';
export type Severity = 'critica' | 'alta' | 'media' | 'baja' | 'desconocido';
/** Tipo de hallazgo: valor configurable por reglas, o 'desconocido'. */
export type FindingType = string;
export type ThreadKind = 'inline' | 'conversacion';

export interface GithubComment {
  id: number;
  kind: ThreadKind;
  repo: string;
  prNumber: number;
  /** login de GitHub */
  author: string;
  /** user.type de GitHub: 'User' | 'Bot' | ... */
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
  /** Primera respuesta de un dev (no borrada); null si no hay. */
  firstDevReplyAt: string | null;
  /** true en hilos de conversación: la asociación es aproximada. */
  approximate: boolean;
}

export interface FindingRule<T extends string> {
  value: T;
  /** Expresión regular (sin distinguir mayúsculas). */
  pattern: string;
}

export interface ParserRules {
  types: FindingRule<string>[];
  severities: FindingRule<Exclude<Severity, 'desconocido'>>[];
}

export interface ParsedFinding {
  type: FindingType;
  severity: Severity;
}
