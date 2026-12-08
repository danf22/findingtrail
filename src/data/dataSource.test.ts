import { describe, expect, it } from 'vitest';
import { generateDemoDataset } from '@aikido-insights/domain';
import { createAmplifySource } from './amplifySource';
import { createDataSource } from './createDataSource';
import { createDemoSource } from './demoSource';
import { fakeAmplifyClient } from './fakeClient';
import { detectMode } from './mode';
import type { DataSource } from './types';
const ds = generateDemoDataset();
const makers: [string, () => DataSource][] = [
  ['demoSource', () => createDemoSource()],
  ['amplifySource (cliente simulado)', () => createAmplifySource(fakeAmplifyClient(ds))],
];
describe.each(makers)('contrato DataSource: %s', (_name, make) => {
  it('lista repos', async () => {
    expect(await make().listRepos()).toEqual(ds.repos.map((r) => r.fullName).sort());
  });
  it('pagina de forma consistente', async () => {
    const s = make();
    const p0 = await s.listThreadRows({}, { page: 0, pageSize: 25 });
    expect(p0.total).toBe(ds.threads.length);
    expect(p0.items).toHaveLength(25);
    expect(p0.pageCount).toBe(Math.ceil(ds.threads.length / 25));
    const ids = new Set<string>();
    for (let p = 0; p < p0.pageCount; p++) {
      (await s.listThreadRows({}, { page: p, pageSize: 25 })).items.forEach((r) => ids.add(r.thread.id));
    }
    expect(ids.size).toBe(ds.threads.length);
    expect((await s.listThreadRows({}, { page: 999, pageSize: 25 })).page).toBe(p0.pageCount - 1);
  });
  it('filtra', async () => {
    const s = make();
    const page = await s.listThreadRows({ severity: 'critica', resolved: false }, { page: 0, pageSize: 500 });
    expect(page.total).toBe(ds.threads.filter((t) => t.severity === 'critica' && !t.resolved).length);
    expect(page.items.every((r) => r.thread.severity === 'critica' && !r.thread.resolved)).toBe(true);
  });
  it('devuelve el detalle con comentarios en orden', async () => {
    const s = make();
    const id = ds.threads[3].id;
    const d = await s.getThread(id);
    expect(d?.row.thread.id).toBe(id);
    expect(d?.row.pr?.number).toBe(ds.threads[3].prNumber);
    expect(d?.row.comments).toHaveLength(ds.comments.filter((c) => c.threadId === id).length);
    expect(d?.row.comments.map((c) => c.githubId)).toEqual(
      ds.comments.filter((c) => c.threadId === id).map((c) => c.githubId),
    );
    expect(d?.approximate).toBe(false);
    expect(await s.getThread('no-existe')).toBeNull();
  });
  it('deriva snapshots y devuelve la configuración', async () => {
    const s = make();
    const snaps = await s.getSnapshots({});
    expect(snaps.reduce((n, x) => n + x.threadsTotal, 0)).toBe(ds.threads.length);
    expect((await s.getSnapshots({ repo: ds.repos[0].fullName })).every((x) => x.repo === ds.repos[0].fullName)).toBe(true);
    expect((await s.getAppConfig()).demoMode).toBe(true);
  });
});
describe('enmascarado en la capa de datos', () => {
  const secret = 'AKIA' + 'ABCDEFGHIJKLMNOP';
  const leaky = { ...ds, comments: ds.comments.map((c, i) => (i === 0 ? { ...c, body: `clave ${secret}` } : c)) };
  const tid = ds.comments[0].threadId;
  const sources: [string, DataSource][] = [
    ['demo', createDataSource({
      mode: 'demo',
      loadRows: async () => (await import('@aikido-insights/domain')).datasetToRows(leaky),
      loadSnapshots: async () => [],
      loadAppConfig: async () => ({ demoMode: true }),
    })],
    ['amplify', createAmplifySource(fakeAmplifyClient(leaky))],
  ];
  it.each(sources)('%s: el detalle y el listado muestran [REDACTED]', async (_n, s) => {
    const d = await s.getThread(tid);
    const bodies = d!.row.comments.map((c) => c.body).join('\n');
    expect(bodies).toContain('[REDACTED]');
    expect(bodies).not.toContain(secret);
    const rows = await s.listAllThreadRows();
    expect(JSON.stringify(rows)).not.toContain(secret);
  });
});
describe('errores y modo', () => {
  it('propaga el error de carga y permite reintentar', async () => {
    let fail = true;
    const s = createDataSource({
      mode: 'demo',
      loadRows: async () => {
        if (fail) throw new Error('x');
        return [];
      },
      loadSnapshots: async () => [],
      loadAppConfig: async () => ({ demoMode: true }),
    });
    await expect(s.listRepos()).rejects.toThrow();
    fail = false;
    expect(await s.listRepos()).toEqual([]);
  });
  it('amplifySource falla con errores del cliente', async () => {
    await expect(createAmplifySource(fakeAmplifyClient(ds, { failList: true })).listRepos()).rejects.toThrow();
  });
  it('detectMode', () => {
    expect(detectMode(false, undefined)).toBe('demo');
    expect(detectMode(true, undefined)).toBe('amplify');
    expect(detectMode(true, 'demo')).toBe('demo');
  });
});
