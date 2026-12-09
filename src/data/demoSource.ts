import {
  DEFAULT_AI_MAX_TOKENS,
  DEFAULT_AI_MODEL_ID,
  DEMO_MODEL_ID,
  buildDemoReport,
  buildDevTracking,
  buildToolAggregates,
  datasetToRows,
  demoClassify,
  demoRuns,
  generateDemoDataset,
  resolveTools,
  withClassifications,
  type DemoOptions,
  type InsightsRun,
  type ReplyClassification,
  type ThreadRow,
} from '@findingtrail/domain';
import { createDataSource } from './createDataSource';
import type { AdminApi, AiSettings, DataSource, RepoSetting } from './types';

interface DemoAi {
  classes: Map<string, ReplyClassification>;
  runs: InsightsRun[];
  rows(): ThreadRow[];
}
const CONNECT_DISABLED = 'Connecting GitHub is disabled in demo mode.';

/** In-memory admin API over the synthetic repos. GitHub connection is unavailable. */
function createDemoAdmin(repos: RepoSetting[], ai: DemoAi): AdminApi {
  const settings = { tools: resolveTools(null), demoMode: true };
  let aiSettings: AiSettings = { modelId: DEFAULT_AI_MODEL_ID, maxTokens: DEFAULT_AI_MAX_TOKENS, scheduleEnabled: false };
  return {
    async getAiSettings() {
      return { ...aiSettings };
    },
    async setAiSettings(next) {
      aiSettings = { ...next };
    },
    // Sample flows: nothing leaves the browser and no model is called.
    async testModel(modelId) {
      return { modelId: modelId ?? aiSettings.modelId, latencyMs: 0, inputTokens: 0, outputTokens: 0 };
    },
    async generateInsights(scope) {
      const rows = ai.rows();
      const filters = { ...(scope.repo ? { repo: scope.repo } : {}), ...(scope.from ? { from: scope.from } : {}), ...(scope.to ? { to: scope.to } : {}) };
      const now = new Date();
      ai.runs.unshift({
        id: `demo-run-${ai.runs.length + 1}-${now.getTime()}`,
        kind: 'insights',
        trigger: 'manual',
        modelId: DEMO_MODEL_ID,
        status: 'succeeded',
        createdAt: now.toISOString(),
        finishedAt: now.toISOString(),
        inputTokens: null,
        outputTokens: null,
        latencyMs: 0,
        errorCode: null,
        filters,
        report: buildDemoReport(buildToolAggregates(rows, filters), buildDevTracking(rows, filters, now)),
        stats: { sample: true },
      });
      return { status: 'succeeded' };
    },
    async classifyReplies() {
      return { status: 'ok', classified: 0, remaining: 0 };
    },
    async correctClassification(threadId, label) {
      const current = ai.classes.get(threadId);
      ai.classes.set(threadId, {
        label,
        confidence: 1,
        source: 'admin',
        modelId: current?.modelId ?? null,
        classifiedAt: current?.classifiedAt ?? null,
        correctedBy: 'demo-admin',
        correctedAt: new Date().toISOString(),
      });
    },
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
  const base = datasetToRows(ds);
  const ai: DemoAi = { classes: demoClassify(base), runs: demoRuns(base), rows: () => withClassifications(base, ai.classes) };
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
    loadRows: async () => ai.rows(),
    loadInsightsRuns: async () => ai.runs.map((r) => ({ ...r })),
    loadSnapshots: async () => [],
    loadAppConfig: async () => ({ demoMode: true }),
    admin: createDemoAdmin(repos, ai),
  });
}
