import {
  applyFilters,
  buildCsv,
  buildSnapshots,
  type InsightsRun,
  maskSecrets,
  type MetricsSnapshot,
  type ThreadFilters,
  type ThreadRow,
} from '@findingtrail/domain';
import type { AdminApi, AppSettings, ChatApi, DashboardsApi, DataMode, DataSource, Page, PageRequest, ThreadDetail } from './types';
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
  /** AI runs, newest first; sources without AI data return none. */
  loadInsightsRuns?(): Promise<InsightsRun[]>;
  /** Direct load of a thread; if missing, it is looked up among the rows. */
  loadThread?(id: string): Promise<ThreadRow | null>;
  /** Records the export before the CSV is produced; if it throws, no file is generated. */
  auditExport?(filters: ThreadFilters): Promise<void>;
  /** Repos with their origin; with it, rows of `source='demo'` repos are hidden while demo mode is off. */
  loadRepoSources?(): Promise<{ fullName: string; source: string }[]>;
  admin?: AdminApi;
  chat?: ChatApi;
  dashboards?: DashboardsApi;
}
/** Filters and paginates on the client (design §4); sources only provide rows. */
export function createDataSource(loader: DataLoader): DataSource {
  let cache: Promise<ThreadRow[]> | null = null;
  let hiddenCache: Promise<Set<string>> | null = null;
  let configCache: Promise<AppSettings> | null = null;
  const reset = () => {
    cache = null;
    hiddenCache = null;
    configCache = null;
  };
  /** Repos whose data is hidden: demo-sourced repos while "Show demo data" is off. */
  const hidden = () => {
    hiddenCache ??= (async () => {
      if (!loader.loadRepoSources) return new Set<string>();
      const [config, repos] = await Promise.all([loader.loadAppConfig(), loader.loadRepoSources()]);
      return config.demoMode ? new Set<string>() : new Set(repos.filter((r) => r.source === 'demo').map((r) => r.fullName));
    })().catch((e) => {
      hiddenCache = null;
      throw e;
    });
    return hiddenCache;
  };
  const rows = () => {
    cache ??= Promise.all([loader.loadRows(), hidden()])
      .then(([all, hide]) => (hide.size ? all.filter((r) => !hide.has(r.thread.repo)) : all))
      .catch((e) => {
        cache = null;
        throw e;
      });
    return cache;
  };
  // A change of included repos or demo mode alters what the rows are, so cached rows are dropped.
  const admin: AdminApi | undefined = loader.admin && {
    ...loader.admin,
    async setRepoIncluded(fullName, included) {
      await loader.admin!.setRepoIncluded(fullName, included);
      reset();
    },
    async setTools(tools) {
      await loader.admin!.setTools(tools);
      reset();
    },
    async setDemoMode(on) {
      await loader.admin!.setDemoMode(on);
      reset();
    },
    async setCostSettings(cost) {
      await loader.admin!.setCostSettings(cost);
      configCache = null;
    },
    async syncRepos() {
      const r = await loader.admin!.syncRepos();
      reset();
      return r;
    },
    async startBackfill(repos) {
      const r = await loader.admin!.startBackfill(repos);
      reset();
      return r;
    },
    // Applying roles changes stored comments and threads, so cached rows are dropped even when a pass fails.
    async applyRoles(next) {
      try {
        return await loader.admin!.applyRoles(next);
      } finally {
        reset();
      }
    },
    // Classification changes the rows (each carries its label), so cached rows are dropped.
    async classifyReplies() {
      try {
        return await loader.admin!.classifyReplies();
      } finally {
        reset();
      }
    },
    async correctClassification(threadId, label) {
      await loader.admin!.correctClassification(threadId, label);
      reset();
    },
    async generateInsights(scope) {
      try {
        return await loader.admin!.generateInsights(scope);
      } finally {
        reset();
      }
    },
  };
  const all = async (filters: ThreadFilters = {}) => applyFilters(await rows(), filters).map(maskRow);
  return {
    mode: loader.mode,
    admin,
    chat: loader.chat,
    dashboards: loader.dashboards,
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
      const hide = await hidden();
      const loaded = loader.loadThread ? await loader.loadThread(id) : null;
      const direct = loaded && !hide.has(loaded.thread.repo) ? loaded : null;
      const row = direct ?? (await rows()).find((r) => r.thread.id === id) ?? null;
      return row ? toThreadDetail(row) : null;
    },
    async getSnapshots(filters) {
      const hide = await hidden();
      const stored = (await loader.loadSnapshots()).filter((s) => !hide.has(s.repo));
      const snapshots = stored.length > 0 ? stored : buildSnapshots((await rows()).map((r) => r.thread));
      return filters.repo ? snapshots.filter((s) => s.repo === filters.repo) : snapshots;
    },
    // Read by every widget and screen that shows a cost: one request until a setting changes.
    getAppConfig: () => (configCache ??= loader.loadAppConfig().catch((e) => {
      configCache = null;
      throw e;
    })),
    listInsightsRuns: async () => (loader.loadInsightsRuns ? loader.loadInsightsRuns() : []),
    async exportCsv(filters) {
      await loader.auditExport?.(filters);
      return { kind: 'download', filename: 'findingtrail-threads.csv', csv: buildCsv(await all(filters)) };
    },
  };
}
