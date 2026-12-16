import {
  DEFAULT_AI_MAX_TOKENS,
  DEFAULT_COST,
  DEFAULT_CHAT_DAILY_LIMIT,
  DEFAULT_CHAT_GLOBAL_DAILY_LIMIT,
  MAX_CHAT_DAILY_LIMIT,
  MAX_CHAT_GLOBAL_DAILY_LIMIT,
  MIN_CHAT_GLOBAL_DAILY_LIMIT,
  MAX_DASHBOARDS_PER_USER,
  parseDashboardDraft,
  MIN_CHAT_DAILY_LIMIT,
  demoChatReply,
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
  type CostSettings,
  type DemoOptions,
  type InsightsRun,
  type ReplyClassification,
  type ThreadRow,
} from '@findingtrail/domain';
import { quotaMessage } from './chatClient';
import { createDataSource } from './createDataSource';
import type { AdminApi, AiSettings, ChatApi, ChatConversation, ChatMessage, DashboardsApi, DataSource, RepoSetting, SavedDashboard } from './types';

interface DemoAi {
  classes: Map<string, ReplyClassification>;
  runs: InsightsRun[];
  rows(): ThreadRow[];
}
interface DemoChatState {
  limit: number;
  globalLimit: number;
  used: number;
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const abortError = () => new DOMException('Aborted', 'AbortError');
/** Splits an answer into small pieces so the demo streams like the live assistant. */
function chunks(text: string, size = 24): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}
/** In-memory assistant: deterministic templated answers over the demo rows. No model is called. */
function createDemoChat(rows: () => ThreadRow[], state: DemoChatState): ChatApi {
  const conversations: (ChatConversation & { messages: ChatMessage[] })[] = [];
  let counter = 0;
  const nextId = (kind: string) => `demo-${kind}-${++counter}`;
  return {
    sample: true,
    async listConversations() {
      return conversations
        .map(({ messages: _m, ...c }) => ({ ...c }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
    },
    async getMessages(id) {
      return (conversations.find((c) => c.id === id)?.messages ?? []).map((m) => ({ ...m }));
    },
    async deleteConversation(id) {
      const i = conversations.findIndex((c) => c.id === id);
      if (i >= 0) conversations.splice(i, 1);
    },
    async getUsage() {
      return { used: state.used, limit: state.limit };
    },
    async sendMessage(input, onEvent, signal) {
      if (signal?.aborted) throw abortError();
      if (state.used >= state.limit) throw new Error(quotaMessage(state.limit));
      const now = new Date();
      let conv = conversations.find((c) => c.id === input.conversationId);
      if (!conv) {
        conv = { id: nextId('conv'), title: input.text.slice(0, 60), createdAt: now.toISOString(), updatedAt: now.toISOString(), messages: [] };
        conversations.push(conv);
      }
      state.used += 1;
      conv.messages.push({ id: nextId('msg'), role: 'user', content: input.text, createdAt: now.toISOString() });
      onEvent({ type: 'meta', conversationId: conv.id, quota: { used: state.used, limit: state.limit } });
      const reply = demoChatReply(input.text, rows(), now, input.draft, input.mode);
      for (const name of reply.tools) {
        await sleep(10);
        if (signal?.aborted) throw abortError();
        onEvent({ type: 'tool', name });
      }
      for (const text of chunks(reply.answer)) {
        await sleep(8);
        if (signal?.aborted) throw abortError();
        onEvent({ type: 'delta', text });
      }
      if (reply.dashboard) onEvent({ type: 'dashboard', draft: reply.dashboard });
      const id = nextId('msg');
      const done = new Date().toISOString();
      conv.messages.push({ id, role: 'assistant', content: reply.answer, createdAt: done, sample: true });
      conv.updatedAt = done;
      if (reply.followUps.length) onEvent({ type: 'followups', items: reply.followUps });
      onEvent({ type: 'done', messageId: id, usage: { inputTokens: 0, outputTokens: 0, toolCalls: reply.tools.length }, quota: { used: state.used, limit: state.limit } });
    },
  };
}
/** In-memory dashboards. The demo user acts as an admin so saving and sharing can be tried; the caps match the database. */
function createDemoDashboards(): DashboardsApi {
  const items: SavedDashboard[] = [];
  let counter = 0;
  const find = (id: string) => items.find((d) => d.id === id);
  return {
    sample: true,
    async list() {
      return [...items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id)).map((d) => ({ ...d }));
    },
    async create(draft) {
      const parsed = parseDashboardDraft(draft);
      if (!parsed.ok) throw new Error('Could not save the dashboard.');
      if (items.length >= MAX_DASHBOARDS_PER_USER) throw new Error(`You reached the limit of ${MAX_DASHBOARDS_PER_USER} dashboards. Delete one first.`);
      const now = new Date().toISOString();
      const saved: SavedDashboard = {
        id: `demo-dashboard-${++counter}`,
        ownerId: 'demo-user',
        title: parsed.draft.title,
        spec: parsed.draft.spec,
        published: false,
        mine: true,
        createdAt: now,
        updatedAt: now,
        publishedAt: null,
      };
      items.push(saved);
      return { ...saved };
    },
    async update(id, changes) {
      const d = find(id);
      if (!d) return;
      const title = changes.title ?? d.title;
      const spec = changes.spec ?? d.spec;
      const parsed = parseDashboardDraft({ title, spec });
      if (!parsed.ok) throw new Error('Could not save the dashboard.');
      d.title = parsed.draft.title;
      d.spec = parsed.draft.spec;
      d.updatedAt = new Date().toISOString();
    },
    async remove(id) {
      const i = items.findIndex((d) => d.id === id);
      if (i >= 0) items.splice(i, 1);
    },
    async setPublished(id, published) {
      const d = find(id);
      if (!d) return;
      d.published = published;
      d.publishedAt = published ? new Date().toISOString() : null;
      d.updatedAt = new Date().toISOString();
    },
  };
}
const CONNECT_DISABLED = 'Connecting GitHub is disabled in demo mode.';

/** In-memory admin API over the synthetic repos. GitHub connection is unavailable. */
function createDemoAdmin(repos: RepoSetting[], ai: DemoAi, chat: DemoChatState, cost: { value: CostSettings }): AdminApi {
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
      return { status: 'ok', classified: 0, remaining: 0, skipped: 0, blocked: 0 };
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
    async applyRoles() {
      throw new Error(CONNECT_DISABLED);
    },
    async getAdminSettings() {
      return { tools: settings.tools.map((t) => ({ ...t })), demoMode: settings.demoMode, gitlabAccounts: [], nonDevelopers: [] };
    },
    async setTools(tools) {
      settings.tools = tools.map((t) => ({ ...t }));
    },
    async setGitlabScannerAccounts() {
      throw new Error('GitLab is not available in demo mode.');
    },
    async setNonDeveloperAccounts() {
      throw new Error('The list cannot be changed in demo mode.');
    },
    async setDemoMode(on) {
      settings.demoMode = on;
    },
    async listSyncRuns() {
      return [];
    },
    async getChatLimit() {
      return chat.limit;
    },
    async setChatLimit(limit) {
      chat.limit = Math.min(MAX_CHAT_DAILY_LIMIT, Math.max(MIN_CHAT_DAILY_LIMIT, Math.round(limit)));
    },
    async getChatGlobalLimit() {
      return chat.globalLimit;
    },
    async setChatGlobalLimit(limit) {
      chat.globalLimit = Math.min(MAX_CHAT_GLOBAL_DAILY_LIMIT, Math.max(MIN_CHAT_GLOBAL_DAILY_LIMIT, Math.round(limit)));
    },
    // Demo mode has no model, so there is no guardrail either.
    // The demo has no sync endpoint, so GitLab is not available in it.
    async getGitlabStatus() {
      return { configured: false, connected: false, host: null, account: null };
    },
    async connectGitlab() {
      throw new Error('GitLab is not available in demo mode.');
    },
    async syncGitlabProjects() {
      throw new Error('GitLab is not available in demo mode.');
    },
    async addGitlabProject() {
      throw new Error('GitLab is not available in demo mode.');
    },
    // The demo has no sync endpoint and no database row, so Slack is not available in it.
    async getSlackStatus() {
      return { available: false, connected: false, last4: null, connectedAt: null };
    },
    async connectSlack() {
      throw new Error('Slack notifications are not available in demo mode.');
    },
    async testSlack() {
      throw new Error('Slack notifications are not available in demo mode.');
    },
    async disconnectSlack() {
      throw new Error('Slack notifications are not available in demo mode.');
    },
    async getSlackSettings() {
      return { enabled: false, newFinding: true, minSeverity: 'high' as const, mergedOpen: true, noReply: true, noReplyHours: 48 };
    },
    async setSlackSettings() {
      throw new Error('Slack notifications are not available in demo mode.');
    },
    async setCostSettings(next) {
      cost.value = { ...next };
    },
    async getGuardrail() {
      return null;
    },
    // Sample numbers: nothing is measured in demo mode.
    async getChatUsage() {
      return { messagesToday: chat.used, usersToday: chat.used > 0 ? 1 : 0, inputTokens30d: 0, outputTokens30d: 0 };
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
    cursor: null,
  }));
  const chat: DemoChatState = { limit: DEFAULT_CHAT_DAILY_LIMIT, globalLimit: DEFAULT_CHAT_GLOBAL_DAILY_LIMIT, used: 0 };
  // Cost assumptions live in memory, like every demo setting.
  const cost = { value: { ...DEFAULT_COST } };
  return createDataSource({
    mode: 'demo',
    chat: createDemoChat(() => ai.rows(), chat),
    dashboards: createDemoDashboards(),
    loadRows: async () => ai.rows(),
    loadInsightsRuns: async () => ai.runs.map((r) => ({ ...r })),
    loadSnapshots: async () => [],
    loadAppConfig: async () => ({ demoMode: true, cost: { ...cost.value } }),
    admin: createDemoAdmin(repos, ai, chat, cost),
  });
}
