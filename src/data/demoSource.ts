import { datasetToRows, generateDemoDataset, resolveTools, type DemoOptions } from '@aikido-insights/domain';
import { createDataSource } from './createDataSource';
import type { AdminApi, DataSource, RepoSetting } from './types';

const CONNECT_DISABLED = 'Connecting GitHub is disabled in demo mode.';

/** In-memory admin API over the synthetic repos. GitHub connection is unavailable. */
function createDemoAdmin(repos: RepoSetting[]): AdminApi {
  const settings = { tools: resolveTools(null), demoMode: true };
  return {
    async listRepoSettings() {
      return repos.map((r) => ({ ...r }));
    },
    async setRepoIncluded(fullName, included) {
      const repo = repos.find((r) => r.fullName === fullName);
      if (repo) repo.included = included;
    },
    async getGithubStatus() {
      return { configured: false, connected: false, installations: [] };
    },
    async startGithubConnect() {
      throw new Error(CONNECT_DISABLED);
    },
    async completeGithubConnect() {
      throw new Error(CONNECT_DISABLED);
    },
    async addPublicRepo() {
      throw new Error(CONNECT_DISABLED);
    },
    async removePublicRepo() {
      throw new Error(CONNECT_DISABLED);
    },
    async syncRepos() {
      throw new Error(CONNECT_DISABLED);
    },
    async startBackfill() {
      throw new Error(CONNECT_DISABLED);
    },
    async getAdminSettings() {
      return { tools: settings.tools.map((t) => ({ ...t })), demoMode: settings.demoMode };
    },
    async setTools(tools) {
      settings.tools = tools.map((t) => ({ ...t }));
    },
    async setDemoMode(on) {
      settings.demoMode = on;
    },
    async listSyncRuns() {
      return [];
    },
  };
}

/** In-memory source with synthetic data; needs no credentials. */
export function createDemoSource(options: DemoOptions = {}): DataSource {
  const ds = generateDemoDataset(options);
  const rows = datasetToRows(ds);
  const repos: RepoSetting[] = ds.repos.map((r) => ({
    fullName: r.fullName,
    source: 'demo',
    external: false,
    archived: r.archived,
    included: r.included,
    accessState: 'ok',
    lastSyncAt: r.lastSyncOkAt,
    syncState: 'done',
    lastError: null,
  }));
  return createDataSource({
    mode: 'demo',
    loadRows: async () => rows,
    loadSnapshots: async () => [],
    loadAppConfig: async () => ({ demoMode: true }),
    admin: createDemoAdmin(repos),
  });
}
