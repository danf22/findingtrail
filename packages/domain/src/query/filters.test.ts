import { describe, expect, it } from 'vitest';
import { datasetToRows } from '../demo/rows';
import { generateDemoDataset } from '../demo/generate';
import { applyFilters, searchText } from './filters';
import { filtersFromSearch, filtersToSearch } from './serialize';
const rows = datasetToRows(generateDemoDataset());
describe('applyFilters', () => {
  it('sin filtros devuelve todo', () => {
    expect(applyFilters(rows, {})).toHaveLength(rows.length);
  });
  it('repo', () => {
    const repo = rows[0].thread.repo;
    const out = applyFilters(rows, { repo });
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((r) => r.thread.repo === repo)).toBe(true);
  });
  it('fechas inclusivas', () => {
    const day = rows[5].thread.createdAt.slice(0, 10);
    const out = applyFilters(rows, { from: day, to: day });
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((r) => r.thread.createdAt.startsWith(day))).toBe(true);
    expect(applyFilters(rows, { from: '2999-01-01' })).toHaveLength(0);
  });
  it('tipo y severidad', () => {
    const t = rows[0].thread;
    expect(applyFilters(rows, { type: t.findingType }).every((r) => r.thread.findingType === t.findingType)).toBe(true);
    const sev = applyFilters(rows, { severity: 'critica' });
    expect(sev.length).toBeGreaterThan(0);
    expect(sev.every((r) => r.thread.severity === 'critica')).toBe(true);
  });
  it('resuelto y respuesta de dev', () => {
    const open = applyFilters(rows, { resolved: false });
    const done = applyFilters(rows, { resolved: true });
    expect(open.length + done.length).toBe(rows.length);
    const replied = applyFilters(rows, { hasDevReply: true });
    const noReply = applyFilters(rows, { hasDevReply: false });
    expect(replied.length + noReply.length).toBe(rows.length);
    expect(replied.every((r) => r.thread.firstDevReplyAt !== null)).toBe(true);
  });
  it('autor del PR, estado del PR y dev que respondió', () => {
    const author = rows[0].pr!.author;
    expect(applyFilters(rows, { prAuthor: author }).every((r) => r.pr?.author === author)).toBe(true);
    expect(applyFilters(rows, { prState: 'merged' }).every((r) => r.pr?.state === 'merged')).toBe(true);
    const dev = rows.flatMap((r) => r.comments).find((c) => c.role === 'dev')!.author;
    const out = applyFilters(rows, { devResponder: dev });
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((r) => r.comments.some((c) => c.role === 'dev' && c.author === dev))).toBe(true);
  });
  it('mergeado con hallazgo abierto solo cuenta hilos abiertos', () => {
    const out = applyFilters(rows, { mergedWithOpenFinding: true });
    expect(out.every((r) => r.pr?.state === 'merged' && !r.thread.resolved)).toBe(true);
  });
  it('texto libre exige todas las palabras y es insensible a mayúsculas', () => {
    expect(applyFilters(rows, { text: 'SQL injection' }).length).toBeGreaterThan(0);
    expect(applyFilters(rows, { text: 'sql zzzzinexistente' })).toHaveLength(0);
  });
  it('la búsqueda se hace sobre el texto enmascarado', () => {
    const row = {
      ...rows[0],
      comments: [{ ...rows[0].comments[0], body: 'clave AKIAABCDEFGHIJKLMNOP aquí' }],
    };
    expect(searchText(row, 'AKIAABCDEFGHIJKLMNOP')).toBe(false);
    expect(searchText(row, 'redacted')).toBe(true);
  });
  it('combina filtros', () => {
    const out = applyFilters(rows, { severity: 'alta', resolved: false });
    expect(out.every((r) => r.thread.severity === 'alta' && !r.thread.resolved)).toBe(true);
  });
});
describe('serialización de filtros', () => {
  it('ida y vuelta', () => {
    const f = { repo: 'a/b', severity: 'alta' as const, resolved: false, hasDevReply: true, pr: 7, text: 'x y', prState: 'merged' as const };
    expect(filtersFromSearch(filtersToSearch(f))).toEqual(f);
  });
  it('ignora valores inválidos', () => {
    expect(filtersFromSearch('severity=zzz&prState=zzz&pr=abc&resolved=2')).toEqual({});
  });
});
