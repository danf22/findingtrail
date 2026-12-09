import type { InsightsRun, MetricsSnapshot, ReplyLabel, ThreadFilters, ThreadRow, ToolConfig } from '@findingtrail/domain';
export type DataMode = 'demo' | 'amplify';
export interface PageRequest {
  /** Base 0. */
  page: number;
  pageSize: number;
}
export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}
export interface ThreadDetail {
  row: ThreadRow;
  /** true for conversation threads: the comment-to-thread association is approximate. */
  approximate: boolean;
}
/** Export result: the CSV is always generated on the client (in backend mode after the audit entry is written). */
export type ExportResult = { kind: 'download'; filename: string; csv: string };

export interface AppSettings {
  demoMode: boolean;
}
export type AccessState = 'ok' | 'no_access';
export type RepoSyncState = 'pending' | 'running' | 'done' | 'error';
/** A repository as the admin sees it. */
export interface RepoSetting {
  fullName: string;
  source: 'demo' | 'github';
  /** Public repository outside the App installation, added by an admin. */
  external: boolean;
  archived: boolean;
  included: boolean;
  accessState: AccessState;
  lastSyncAt: string | null;
  syncState: RepoSyncState | null;
  lastError: string | null;
}
export interface GithubInstallationInfo {
  installationId: number;
  account: string | null;
  repositorySelection: string | null;
  suspended: boolean;
}
export interface GithubStatus {
  /** false when no GitHub sync endpoint was configured at build time (connect is unavailable). */
  configured: boolean;
  connected: boolean;
  installations: GithubInstallationInfo[];
}
export interface AdminSettings {
  tools: ToolConfig[];
  demoMode: boolean;
}
export interface SyncRunInfo {
  id: string;
  type: string;
  repo: string;
  startedAt: string;
  status: string | null;
}
export interface BackfillResult {
  status: 'ok' | 'partial';
  remaining: string[];
}
export interface AiSettings {
  modelId: string;
  maxTokens: number;
  scheduleEnabled: boolean;
}
export interface AiTestResult {
  modelId: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
}
export interface ClassifyResult {
  status: 'ok' | 'partial';
  classified: number;
  remaining: number;
}
/** Scope of an insights run. Dates are YYYY-MM-DD. */
export interface InsightsScope {
  repo?: string;
  from?: string;
  to?: string;
}
export interface GenerateResult {
  status: 'succeeded' | 'partial';
}
/** Admin capabilities. Only the signed-in admin UI calls them; the Lambda and RLS enforce it again. */
export interface AdminApi {
  listRepoSettings(): Promise<RepoSetting[]>;
  setRepoIncluded(fullName: string, included: boolean): Promise<void>;
  getGithubStatus(): Promise<GithubStatus>;
  /** Returns the GitHub URL where the admin installs the App. */
  startGithubConnect(): Promise<string>;
  completeGithubConnect(installationId: number, state: string): Promise<{ account: string | null; repositories: number }>;
  /** Adds a public `owner/repo` outside the installation; resolves with its canonical name. */
  addPublicRepo(repo: string): Promise<string>;
  removePublicRepo(repo: string): Promise<void>;
  syncRepos(): Promise<{ accessible: number; added: number; lost: number }>;
  startBackfill(repos?: string[]): Promise<BackfillResult>;
  getAdminSettings(): Promise<AdminSettings>;
  setTools(tools: ToolConfig[]): Promise<void>;
  setDemoMode(on: boolean): Promise<void>;
  listSyncRuns(): Promise<SyncRunInfo[]>;
  getAiSettings(): Promise<AiSettings>;
  setAiSettings(settings: AiSettings): Promise<void>;
  /** Tiny model call to check access; defaults to the saved model. */
  testModel(modelId?: string): Promise<AiTestResult>;
  generateInsights(scope: InsightsScope): Promise<GenerateResult>;
  classifyReplies(): Promise<ClassifyResult>;
  correctClassification(threadId: string, label: ReplyLabel): Promise<void>;
}
/** Single contract used by the UI and the tests; implemented by demoSource and postgrestSource. */
export interface DataSource {
  readonly mode: DataMode;
  /** Present when the source supports admin actions. */
  readonly admin?: AdminApi;
  listRepos(): Promise<string[]>;
  listThreadRows(filters: ThreadFilters, page: PageRequest): Promise<Page<ThreadRow>>;
  /** All rows matching the filters (dashboard and export). */
  listAllThreadRows(filters?: ThreadFilters): Promise<ThreadRow[]>;
  getThread(id: string): Promise<ThreadDetail | null>;
  getSnapshots(filters: ThreadFilters): Promise<MetricsSnapshot[]>;
  getAppConfig(): Promise<AppSettings>;
  /** AI runs (insights and classify), newest first. */
  listInsightsRuns(): Promise<InsightsRun[]>;
  /** Exports the threads matching the active filters (R8). */
  exportCsv(filters: ThreadFilters): Promise<ExportResult>;
}
