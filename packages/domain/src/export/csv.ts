import { maskSecrets } from '../masking';
import type { ThreadRow } from '../query/types';

export const CSV_COLUMNS = [
  'repo',
  'pr',
  'pr_url',
  'tipo_hilo',
  'rol',
  'autor',
  'fecha',
  'archivo',
  'linea',
  'hilo_id',
  'tipo_hallazgo',
  'severidad',
  'resuelto',
  'comentario_url',
  'texto',
] as const;

const BOM = '\uFEFF';

/** Neutraliza fórmulas de hoja de cálculo (CSV injection) con un apóstrofo inicial. */
export function neutralizeCell(value: string): string {
  // Tab/CR iniciales, o un disparador (= + - @) tras espacios/caracteres de control.
  return /^[\t\r]|^[\s\u0000-\u001f]*[=+\-@]/.test(value) ? `'${value}` : value;
}

/** Escapa una celda según RFC 4180. */
export function csvCell(value: string): string {
  const safe = neutralizeCell(value);
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Una fila por comentario; UTF-8 con BOM; texto enmascarado. */
export function buildCsv(rows: ThreadRow[]): string {
  const lines: string[] = [CSV_COLUMNS.join(',')];
  for (const { thread, pr, comments } of rows) {
    for (const c of comments) {
      const cells = [
        thread.repo,
        String(thread.prNumber),
        pr?.url ?? '',
        thread.kind,
        c.role,
        c.author,
        c.createdAt,
        thread.path ?? '',
        thread.line === null ? '' : String(thread.line),
        thread.id,
        thread.findingType,
        thread.severity,
        thread.resolved ? 'si' : 'no',
        c.url,
        maskSecrets(c.body),
      ];
      lines.push(cells.map(csvCell).join(','));
    }
  }
  return BOM + lines.join('\r\n') + '\r\n';
}
