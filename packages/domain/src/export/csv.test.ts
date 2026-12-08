import { describe, expect, it } from 'vitest';
import { applyFilters } from '../query/filters';
import type { ThreadRow } from '../query/types';
import { buildCsv, CSV_COLUMNS, neutralizeCell } from './csv';

const base: ThreadRow = {
  thread: {
    id: 't1', repo: 'org/a', prNumber: 3, kind: 'inline', path: 'src/x.ts', line: 10,
    findingType: 'sast', severity: 'alta', resolved: false, resolvedBy: null, resolvedByKind: null,
    outdated: false, firstDevReplyAt: null, resolvedAt: null, createdAt: '2025-01-02T00:00:00.000Z',
  },
  pr: {
    repo: 'org/a', number: 3, title: 't', author: 'dev1', state: 'open', url: 'https://github.com/org/a/pull/3',
    createdAt: '2025-01-01T00:00:00.000Z', mergedAt: null, closedAt: null, mergedWithOpenFinding: false,
  },
  comments: [
    { githubId: 1, author: 'aikido[bot]', role: 'aikido', body: 'hola', createdAt: '2025-01-02T00:00:00.000Z', deleted: false, url: 'https://github.com/org/a/pull/3#c1' },
  ],
};
const withBody = (body: string, author = 'dev1'): ThreadRow => ({
  ...base,
  comments: [{ ...base.comments[0], body, author }],
});
const lines = (csv: string) => csv.replace(/^\uFEFF/, '').split('\r\n');

describe('buildCsv', () => {
  it('empieza con BOM y usa las columnas exactas de R8', () => {
    const csv = buildCsv([base]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(lines(csv)[0]).toBe(
      'repo,pr,pr_url,tipo_hilo,rol,autor,fecha,archivo,linea,hilo_id,tipo_hallazgo,severidad,resuelto,comentario_url,texto',
    );
    expect(CSV_COLUMNS).toHaveLength(15);
  });
  it('genera una fila por comentario', () => {
    const row = { ...base, comments: [base.comments[0], { ...base.comments[0], githubId: 2 }] };
    expect(lines(buildCsv([row]))).toHaveLength(4); // cabecera + 2 + vacío final
  });
  it('neutraliza fórmulas', () => {
    expect(neutralizeCell('=cmd|x')).toBe("'=cmd|x");
    for (const p of ['+1', '-1', '@a', '\tx', '\rx']) expect(neutralizeCell(p).startsWith("'")).toBe(true);
    expect(neutralizeCell('normal')).toBe('normal');
    expect(lines(buildCsv([withBody('=HYPERLINK("x")')]))[1]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(lines(buildCsv([withBody('x', '=evil')]))[1]).toContain(",'=evil,");
  });
  it('neutraliza fórmulas precedidas de espacios, tab o CR', () => {
    for (const p of ['  =1+1', ' +1', '\t=cmd', '\r=cmd', ' \t -1', '\n@a', '\u0001=x']) {
      expect(neutralizeCell(p)).toBe(`'${p}`);
    }
    expect(neutralizeCell('  texto = normal')).toBe('  texto = normal');
    expect(lines(buildCsv([withBody('  =HYPERLINK("x")')]))[1]).toContain(`"'  =HYPERLINK(""x"")"`);
  });
  it('escapa comillas y saltos de línea', () => {
    const csv = buildCsv([withBody('a "b"\nc,d')]);
    expect(csv).toContain('"a ""b""\nc,d"');
  });
  it('enmascara credenciales', () => {
    const secret = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
    const csv = buildCsv([withBody(`token ghp_${'a'.repeat(36)} y aws_secret_access_key=${secret}`)]);
    expect(csv).not.toContain('ghp_');
    expect(csv).not.toContain(secret);
    expect(csv).toContain('[REDACTED]');
  });
  it('respeta los filtros aplicados antes de exportar', () => {
    const other = { ...base, thread: { ...base.thread, id: 't2', severity: 'baja' as const } };
    const csv = buildCsv(applyFilters([base, other], { severity: 'alta' }));
    expect(csv).toContain('t1');
    expect(csv).not.toContain('t2');
  });
});
