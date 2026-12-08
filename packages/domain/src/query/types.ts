import type { Severity } from '../types';
/** Hilo plano tal como lo sirve la capa de datos (sin comentarios). */
export interface RowThread {
  id: string;
  repo: string;
  prNumber: number;
  kind: 'inline' | 'conversacion';
  path: string | null;
  line: number | null;
  findingType: string;
  severity: Severity;
  resolved: boolean;
  resolvedBy: string | null;
  resolvedByKind: 'aikido' | 'persona' | null;
  outdated: boolean;
  firstDevReplyAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
}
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
  role: 'aikido' | 'dev' | 'otro_bot';
  body: string;
  createdAt: string;
  deleted: boolean;
  url: string;
}
/** Hilo + PR + comentarios: la unidad que muestran el explorador y el export. */
export interface ThreadRow {
  thread: RowThread;
  pr: RowPullRequest | null;
  comments: RowComment[];
}
export interface ThreadFilters {
  repo?: string;
  /** Fecha inclusiva YYYY-MM-DD (UTC) sobre la creación del hilo. */
  from?: string;
  /** Fecha inclusiva YYYY-MM-DD (UTC). */
  to?: string;
  type?: string;
  severity?: Severity;
  resolved?: boolean;
  hasDevReply?: boolean;
  prAuthor?: string;
  /** Login de un dev que comentó en el hilo. */
  devResponder?: string;
  prState?: 'open' | 'merged' | 'closed';
  /** Búsqueda de texto libre: todas las palabras deben aparecer. */
  text?: string;
  /** Hilos abiertos de PRs mergeados con hallazgo abierto. */
  mergedWithOpenFinding?: boolean;
  /** Número de PR (junto con repo). */
  pr?: number;
}
