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
/** Single point that masks the text reaching the UI. */
export function maskRow(row: ThreadRow): ThreadRow {
  return { ...row, comments: row.comments.map((c) => ({ ...c, body: maskSecrets(c.body) })) };
}
export function toThreadDetail(row: ThreadRow): ThreadDetail {
  return { row: maskRow(row), approximate: row.thread.kind === 'conversation' };
}
export interface DataLoader {
  mode: DataMode;
  loadRows(): Promise<ThreadRow[]>;
  /** Empty if the source has no computed snapshots; they are then derived from the rows. */
  loadSnapshots(): Promise<MetricsSnapshot[]>;
  loadAppConfig(): Promise<AppSettings>;
  /** Direct load of a thread; if missing, it is looked up among the rows. */
  loadThread?(id: string): Promise<ThreadRow | null>;
  /** Remote export; if missing, the CSV is generated locally with the filters. */
  exportCsv?(filters: ThreadFilters): Promise<ExportResult>;
}
/** Filters and paginates on the client (design §4); sources only provide rows. */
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
      return { kind: 'download', filename: 'aikido-threads.csv', csv: buildCsv(await all(filters)) };
    },
  };
}
