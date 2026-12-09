import { maskSecrets } from '../masking';
import type { ThreadRow } from '../query/types';

export const CSV_COLUMNS = [
  'repo',
  'pr',
  'pr_url',
  'thread_kind',
  'tool',
  'role',
  'author',
  'date',
  'file',
  'line',
  'thread_id',
  'finding_type',
  'severity',
  'resolved',
  'comment_url',
  'text',
] as const;

const BOM = '\uFEFF';

/** Neutralizes spreadsheet formulas (CSV injection) with a leading apostrophe. */
export function neutralizeCell(value: string): string {
  // Leading tab/CR, or a trigger (= + - @) after spaces/control characters.
  return /^[\t\r]|^[\s\u0000-\u001f]*[=+\-@]/.test(value) ? `'${value}` : value;
}

/** Escapes a cell according to RFC 4180. */
export function csvCell(value: string): string {
  const safe = neutralizeCell(value);
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** One row per comment; UTF-8 with BOM; masked text. */
export function buildCsv(rows: ThreadRow[]): string {
  const lines: string[] = [CSV_COLUMNS.join(',')];
  for (const { thread, pr, comments } of rows) {
    for (const c of comments) {
      const cells = [
        thread.repo,
        String(thread.prNumber),
        pr?.url ?? '',
        thread.kind,
        thread.tool,
        c.role,
        c.author,
        c.createdAt,
        thread.path ?? '',
        thread.line === null ? '' : String(thread.line),
        thread.id,
        thread.findingType,
        thread.severity,
        thread.resolved ? 'yes' : 'no',
        c.url,
        maskSecrets(c.body),
      ];
      lines.push(cells.map(csvCell).join(','));
    }
  }
  return BOM + lines.join('\r\n') + '\r\n';
}
