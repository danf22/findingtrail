import { buildCsv, type ThreadFilters, type ThreadRow } from '@aikido-insights/domain';

/** Vigencia de la URL prefirmada (R8.2: 5 minutos como máximo). */
export const URL_EXPIRES_IN_SECONDS = 300;
export const ALLOWED_GROUPS = ['admin', 'viewer'] as const;

export interface AuditEntry {
  user: string;
  action: 'export';
  params: string;
  createdAt: string;
}

export interface ExportDeps {
  /** Hilos ya filtrados con `applyFilters`. */
  listRows(filters: ThreadFilters): Promise<ThreadRow[]>;
  putObject(key: string, body: string): Promise<void>;
  presign(key: string, expiresIn: number): Promise<string>;
  writeAudit(entry: AuditEntry): Promise<void>;
  now(): Date;
  randomId(): string;
}

export interface ExportEvent {
  arguments?: { filters?: string | null };
  identity?: { username?: string; sub?: string; groups?: string[] | null } | null;
}

export interface ExportResult {
  url: string;
  expiresInSeconds: number;
  rows: number;
}

export class ExportError extends Error {}

const FILTER_KEYS: (keyof ThreadFilters)[] = [
  'repo', 'from', 'to', 'type', 'severity', 'resolved', 'hasDevReply', 'prAuthor',
  'devResponder', 'prState', 'text', 'mergedWithOpenFinding', 'pr',
];

/** Acepta solo claves de filtro conocidas; descarta el resto. */
export function parseFilters(raw: string | null | undefined): ThreadFilters {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ExportError('Filtros inválidos.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new ExportError('Filtros inválidos.');
  const out: Record<string, unknown> = {};
  for (const k of FILTER_KEYS) if ((parsed as Record<string, unknown>)[k] !== undefined) out[k] = (parsed as Record<string, unknown>)[k];
  return out as ThreadFilters;
}

/** Nunca registra ni devuelve texto de comentarios. */
export async function runExport(event: ExportEvent, deps: ExportDeps): Promise<ExportResult> {
  const user = event.identity?.username ?? event.identity?.sub;
  const groups = event.identity?.groups ?? [];
  if (!user || !groups.some((g) => (ALLOWED_GROUPS as readonly string[]).includes(g))) {
    throw new ExportError('No autorizado.');
  }
  const filters = parseFilters(event.arguments?.filters);
  const rows = await deps.listRows(filters);
  const now = deps.now();
  const key = `exports/${now.toISOString().slice(0, 10)}/${deps.randomId()}.csv`;
  // La auditoría va primero: si falla, no se sube el CSV ni se entrega URL.
  await deps.writeAudit({ user, action: 'export', params: JSON.stringify(filters), createdAt: now.toISOString() });
  await deps.putObject(key, buildCsv(rows));
  const url = await deps.presign(key, URL_EXPIRES_IN_SECONDS);
  return { url, expiresInSeconds: URL_EXPIRES_IN_SECONDS, rows: rows.length };
}
