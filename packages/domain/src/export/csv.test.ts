import { describe, expect, it } from 'vitest';
import { applyFilters } from '../query/filters';
import type { ThreadRow } from '../query/types';
import { buildCsv, CSV_COLUMNS, neutralizeCell } from './csv';

const base: ThreadRow = {
  thread: {
    id: 't1', repo: 'org/a', prNumber: 3, kind: 'inline', tool: 'snyk', path: 'src/x.ts', line: 10,
    findingType: 'sast', severity: 'high', resolved: false, resolvedBy: null, resolvedByKind: null,
    outdated: false, firstDevReplyAt: null, resolvedAt: null, createdAt: '2025-01-02T00:00:00.000Z',
  },
  pr: {
    repo: 'org/a', number: 3, title: 't', author: 'dev1', state: 'open', url: 'https://github.com/org/a/pull/3',
    createdAt: '2025-01-01T00:00:00.000Z', mergedAt: null, closedAt: null, mergedWithOpenFinding: false,
  },
  comments: [
    { githubId: 1, author: 'aikido[bot]', role: 'aikido', body: 'hello', createdAt: '2025-01-02T00:00:00.000Z', deleted: false, url: 'https://github.com/org/a/pull/3#c1' },
  ],
};
const withBody = (body: string, author = 'dev1'): ThreadRow => ({
  ...base,
  comments: [{ ...base.comments[0], body, author }],
});
const lines = (csv: string) => csv.replace(/^\uFEFF/, '').split('\r\n');

describe('buildCsv', () => {
  it('starts with a BOM and uses the exact R8 columns', () => {
    const csv = buildCsv([base]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(lines(csv)[0]).toBe(
      'repo,pr,pr_url,thread_kind,tool,role,author,date,file,line,thread_id,finding_type,severity,resolved,comment_url,text',
    );
    expect(CSV_COLUMNS).toHaveLength(16);
  });
  it('writes the tool id of the thread in the tool column', () => {
    const header = lines(buildCsv([base]))[0].split(',');
    expect(header[header.indexOf('thread_kind') + 1]).toBe('tool');
    expect(lines(buildCsv([base]))[1].split(',')[header.indexOf('tool')]).toBe('snyk');
  });
  it('emits one row per comment', () => {
    const row = { ...base, comments: [base.comments[0], { ...base.comments[0], githubId: 2 }] };
    expect(lines(buildCsv([row]))).toHaveLength(4); // header + 2 + trailing empty
  });
  it('neutralizes formulas', () => {
    expect(neutralizeCell('=cmd|x')).toBe("'=cmd|x");
    for (const p of ['+1', '-1', '@a', '\tx', '\rx']) expect(neutralizeCell(p).startsWith("'")).toBe(true);
    expect(neutralizeCell('normal')).toBe('normal');
    expect(lines(buildCsv([withBody('=HYPERLINK("x")')]))[1]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(lines(buildCsv([withBody('x', '=evil')]))[1]).toContain(",'=evil,");
  });
  it('neutralizes formulas preceded by spaces, tab or CR', () => {
    for (const p of ['  =1+1', ' +1', '\t=cmd', '\r=cmd', ' \t -1', '\n@a', '\u0001=x']) {
      expect(neutralizeCell(p)).toBe(`'${p}`);
    }
    expect(neutralizeCell('  text = normal')).toBe('  text = normal');
    expect(lines(buildCsv([withBody('  =HYPERLINK("x")')]))[1]).toContain(`"'  =HYPERLINK(""x"")"`);
  });
  it('escapes quotes and line breaks', () => {
    const csv = buildCsv([withBody('a "b"\nc,d')]);
    expect(csv).toContain('"a ""b""\nc,d"');
  });
  it('masks credentials', () => {
    const secret = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
    const csv = buildCsv([withBody(`token ghp_${'a'.repeat(36)} and aws_secret_access_key=${secret}`)]);
    expect(csv).not.toContain('ghp_');
    expect(csv).not.toContain(secret);
    expect(csv).toContain('[REDACTED]');
  });
  it('respects the filters applied before exporting', () => {
    const other = { ...base, thread: { ...base.thread, id: 't2', severity: 'low' as const } };
    const csv = buildCsv(applyFilters([base, other], { severity: 'high' }));
    expect(csv).toContain('t1');
    expect(csv).not.toContain('t2');
  });
});

describe('buildCsv pull_request threads', () => {
  it('writes the tool and the pull_request kind', () => {
    const row: ThreadRow = { ...base, thread: { ...base.thread, kind: 'pull_request', tool: 'continuum', path: null, line: null } };
    const cells = lines(buildCsv([row]))[1]!;
    expect(cells).toContain('continuum');
    expect(cells).toContain('pull_request');
  });
});
