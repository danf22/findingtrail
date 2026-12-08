import {
  applyFilters,
  buildCsv,
  buildSnapshots,
  maskSecrets,
  type MetricsSnapshot,
  type ThreadFilters,
  type ThreadRow,
} from '@aikido-insights/domain';
import type { AppSettings, DataMode, DataSource, ExportResult, Page, PageRequest, ThreadDetail } from './types';
/** Único punto que enmascara el texto que llega a la UI. */
export function maskRow(row: ThreadRow): ThreadRow {
  return { ...row, comments: row.comments.map((c) => ({ ...c, body: maskSecrets(c.body) })) };
}
export function toThreadDetail(row: ThreadRow): ThreadDetail {
  return { row: maskRow(row), approximate: row.thread.kind === 'conversacion' };
}
export interface DataLoader {
  mode: DataMode;
  loadRows(): Promise<ThreadRow[]>;
  /** Vacío si el origen no tiene snapshots calculados; entonces se derivan de las filas. */
  loadSnapshots(): Promise<MetricsSnapshot[]>;
  loadAppConfig(): Promise<AppSettings>;
  /** Carga directa de un hilo; si falta, se busca entre las filas. */
  loadThread?(id: string): Promise<ThreadRow | null>;
  /** Export remoto; si falta, el CSV se genera localmente con los filtros. */
  exportCsv?(filters: ThreadFilters): Promise<ExportResult>;
}
/** Filtra y pagina en cliente (design §4); los orígenes solo aportan filas. */
export function createDataSource(loader: DataLoader): DataSource {
  let cache: Promise<ThreadRow[]> | null = null;
  const rows = () => {
    cache ??= loader.loadRows().catch((e) => {
      cache = null;
      throw e;
    });
    return cache;
  };
  const all = async (filters: ThreadFilters = {}) => applyFilters(await rows(), filters).map(maskRow);
  return {
    mode: loader.mode,
    async listRepos() {
      return [...new Set((await rows()).map((r) => r.thread.repo))].sort();
    },
    async listThreadRows(filters, { page, pageSize }: PageRequest): Promise<Page<ThreadRow>> {
      const matched = await all(filters);
      const pageCount = Math.max(1, Math.ceil(matched.length / pageSize));
      const p = Math.min(Math.max(0, page), pageCount - 1);
      return { items: matched.slice(p * pageSize, (p + 1) * pageSize), total: matched.length, page: p, pageSize, pageCount };
    },
    listAllThreadRows: all,
    async getThread(id) {
      const direct = loader.loadThread ? await loader.loadThread(id) : null;
      const row = direct ?? (await rows()).find((r) => r.thread.id === id) ?? null;
      return row ? toThreadDetail(row) : null;
    },
    async getSnapshots(filters) {
      const stored = await loader.loadSnapshots();
      const snapshots = stored.length > 0 ? stored : buildSnapshots((await rows()).map((r) => r.thread));
      return filters.repo ? snapshots.filter((s) => s.repo === filters.repo) : snapshots;
    },
    getAppConfig: () => loader.loadAppConfig(),
    async exportCsv(filters) {
      if (loader.exportCsv) return loader.exportCsv(filters);
      return { kind: 'download', filename: 'aikido-hilos.csv', csv: buildCsv(await all(filters)) };
    },
  };
}
