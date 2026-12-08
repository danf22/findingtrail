import { cpus, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import {
  aggregateSnapshots,
  applyFilters,
  buildSnapshots,
  datasetToRows,
  generateDemoDataset,
  type ThreadFilters,
} from '@aikido-insights/domain';
import { createDataSource } from '../../src/data/createDataSource';

const TARGET_COMMENTS = 50_000;
const RUNS = 15;
const LIMIT_MS = 2000;

/** Calibra prCount hasta alcanzar el mínimo de comentarios. */
function buildDataset() {
  let prCount = 2000;
  for (;;) {
    const ds = generateDemoDataset({ prCount });
    if (ds.comments.length >= TARGET_COMMENTS) return { ds, prCount };
    prCount = Math.ceil(prCount * (TARGET_COMMENTS / Math.max(1, ds.comments.length)) * 1.05);
  }
}

const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil(p * xs.length) - 1)];
const fmt = (n: number) => n.toFixed(1);

async function measure(fn: () => Promise<unknown> | unknown) {
  await fn(); // calentamiento
  const times: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const t0 = performance.now();
    await fn();
    times.push(performance.now() - t0);
  }
  return { median: pct(times, 0.5), p95: pct(times, 0.95), max: Math.max(...times) };
}

const { ds, prCount } = buildDataset();
const rows = datasetToRows(ds);
const source = createDataSource({
  mode: 'demo',
  loadRows: async () => rows,
  loadSnapshots: async () => [],
  loadAppConfig: async () => ({ demoMode: true }),
});
const repo = ds.repos[0].fullName;
const common: [string, ThreadFilters][] = [
  ['sin filtros', {}],
  ['repo', { repo }],
  ['severidad crítica', { severity: 'critica' }],
  ['no resueltos', { resolved: false }],
  ['texto libre', { text: 'secreto' }],
  ['repo + severidad + no resueltos', { repo, severity: 'alta', resolved: false }],
  ['rango de fechas + tipo', { from: '2024-11-01', to: '2024-12-31', type: 'sast' }],
];

console.log(`Dataset: ${ds.comments.length} comentarios, ${ds.threads.length} hilos, ${ds.pullRequests.length} PR (prCount=${prCount})`);
console.log(`Entorno: node ${process.version}, ${cpus()[0]?.model ?? 'cpu'} x${cpus().length}, ${(totalmem() / 2 ** 30).toFixed(0)} GiB RAM, ${process.platform}/${process.arch}`);
console.log(`Corridas por medición: ${RUNS} (más 1 de calentamiento). Umbral: ${LIMIT_MS} ms\n`);

const results: { name: string; match: number; median: number; p95: number }[] = [];
for (const [name, filters] of common) {
  const match = applyFilters(rows, filters).length;
  const r = await measure(() => source.listThreadRows(filters, { page: 0, pageSize: 25 }));
  results.push({ name: `listado: ${name}`, match, median: r.median, p95: r.p95 });
}
const snaps = buildSnapshots(rows.map((r) => r.thread));
const rs = await measure(() => buildSnapshots(rows.map((r) => r.thread)));
results.push({ name: 'dashboard: buildSnapshots', match: snaps.length, median: rs.median, p95: rs.p95 });
const ra = await measure(() => aggregateSnapshots(snaps, { repo }));
results.push({ name: 'dashboard: aggregateSnapshots (repo)', match: snaps.length, median: ra.median, p95: ra.p95 });
const rb = await measure(() => aggregateSnapshots(snaps, {}));
results.push({ name: 'dashboard: aggregateSnapshots (todos)', match: snaps.length, median: rb.median, p95: rb.p95 });

console.log('| Operación | Resultados | Mediana (ms) | p95 (ms) |');
console.log('|---|---:|---:|---:|');
for (const r of results) console.log(`| ${r.name} | ${r.match} | ${fmt(r.median)} | ${fmt(r.p95)} |`);

const slow = results.filter((r) => r.p95 >= LIMIT_MS);
console.log(slow.length ? `\nFALLA: ${slow.map((s) => s.name).join(', ')} superan ${LIMIT_MS} ms` : `\nOK: todas las operaciones p95 < ${LIMIT_MS} ms`);
if (slow.length) process.exitCode = 1;
