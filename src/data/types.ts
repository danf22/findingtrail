import type { ChatEvent, ChatMode, ChatQuota, CostSettings, DashboardDraft, DashboardSpec, GitlabScannerAccount, InsightsRun, MetricsSnapshot, ReplyLabel, ThreadFilters, ThreadRow, ToolConfig } from '@findingtrail/domain';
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
  /** Cost assumptions for the false-positive estimate; the defaults when absent. */
  cost?: CostSettings;
}
/** `not_public`: a public repository GitHub no longer shows (deleted or made private). */
export type AccessState = 'ok' | 'no_access' | 'not_public';
export type RepoSyncState = 'pending' | 'running' | 'done' | 'error';
/** A repository as the admin sees it. */
export interface RepoSetting {
  fullName: string;
  source: 'demo' | 'github' | 'gitlab';
  /** Public repository outside the App installation, added by an admin. */
  external: boolean;
  archived: boolean;
  included: boolean;
  accessState: AccessState;
  lastSyncAt: string | null;
  syncState: RepoSyncState | null;
  lastError: string | null;
  /** Backfill checkpoint: pull requests updated before this time are already synced. */
  cursor: string | null;
}
export interface GitlabStatus {
  /** false when the deployment has no GitLab support (no sync endpoint, or the demo). */
  configured: boolean;
  connected: boolean;
  host: string | null;
  account: string | null;
}
export interface SlackStatus {
  /** false when the deployment has no sync endpoint (or the demo): the webhook cannot be stored. */
  available: boolean;
  /** true when a valid webhook is stored. The URL itself is never returned. */
  connected: boolean;
  /** Last 4 characters of the webhook token, to tell two webhooks apart. */
  last4: string | null;
  connectedAt: string | null;
}
export interface SlackSettings {
  enabled: boolean;
  newFinding: boolean;
  minSeverity: 'critical' | 'high';
  mergedOpen: boolean;
  noReply: boolean;
  noReplyHours: number;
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
  /** Oldest pull request date the backfill reads; null means the full history. */
  historyStart?: string | null;
  /** GitLab usernames read as scanners although GitLab does not flag them as bots. */
  gitlabAccounts?: GitlabScannerAccount[];
  /** Usernames (GitHub or GitLab) whose comments never count as developer replies. */
  nonDevelopers?: string[];
}
export interface SyncRunInfo {
  id: string;
  type: string;
  repo: string;
  startedAt: string;
  status: string | null;
  /** Counts the run stored in `progress`; absent for runs that did not report them (and in demo mode). */
  progress?: { mergeRequests?: number; skippedEmpty?: number; comments?: number };
}
export interface BackfillResult {
  status: 'ok' | 'partial';
  remaining: string[];
}
/** One pass of the author-rules task over stored comments. `next` is the resume point of a partial pass. */
export interface RoleResult {
  status: 'ok' | 'partial';
  checked: number;
  changed: number;
  removed: number;
  next: unknown;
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
  /** Threads not yet classified and still worth trying; skipped ones are not counted. */
  remaining: number;
  /** Threads skipped in this call (guardrail refusals, oversized or unreadable output). */
  skipped: number;
  /** Threads the guardrail refused on their own in this call. */
  blocked: number;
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
export interface ChatConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}
export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  /** true for demo-mode answers: templated from sample data, no model call. */
  sample?: boolean;
  /** true when the guardrail blocked this turn. */
  blocked?: boolean;
}
export interface ChatSendInput {
  conversationId?: string;
  text: string;
  /** The dashboard draft the user is refining; sent so the assistant can change it. */
  draft?: DashboardDraft;
  /** `dashboards` on the Metrics page: the assistant only builds dashboards. */
  mode?: ChatMode;
}
/** Chat assistant for any signed-in user. Rows are read under RLS; sending streams NDJSON events from the chat Lambda. */
export interface ChatApi {
  /** true when answers are templated sample answers (demo mode). */
  readonly sample: boolean;
  listConversations(): Promise<ChatConversation[]>;
  getMessages(conversationId: string): Promise<ChatMessage[]>;
  deleteConversation(id: string): Promise<void>;
  getUsage(): Promise<ChatQuota>;
  /**
   * Sends one question and reports events as they arrive. Resolves after `done` or `error`.
   * Rejects with a short user-facing message on request failures; rejects with an AbortError when `signal` aborts.
   */
  sendMessage(input: ChatSendInput, onEvent: (event: ChatEvent) => void, signal?: AbortSignal): Promise<void>;
}
/** A dashboard saved by its owner; `mine` is false for dashboards published by someone else. */
export interface SavedDashboard {
  id: string;
  ownerId: string;
  title: string;
  spec: DashboardSpec;
  published: boolean;
  mine: boolean;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}
/** Saved dashboards. Ownership, publishing and the per-user cap are enforced by RLS and triggers; errors carry user-facing messages only. */
export interface DashboardsApi {
  /** true for the in-memory demo implementation (nothing is stored in a database). */
  readonly sample: boolean;
  /** Own dashboards plus published ones, newest first. */
  list(): Promise<SavedDashboard[]>;
  create(draft: DashboardDraft): Promise<SavedDashboard>;
  update(id: string, changes: { title?: string; spec?: DashboardSpec }): Promise<void>;
  remove(id: string): Promise<void>;
  /** Admins only. */
  setPublished(id: string, published: boolean): Promise<void>;
}
export interface GuardrailInfo {
  configured: boolean;
  id: string;
  version: string;
  tier: string;
}
export interface ChatAdminUsage {
  messagesToday: number;
  usersToday: number;
  inputTokens30d: number;
  outputTokens30d: number;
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
  /** Applies the current author rules to stored comments (no GitLab calls). Repeat with `next` while the status is partial. */
  applyRoles(next?: unknown): Promise<RoleResult>;
  getAdminSettings(): Promise<AdminSettings>;
  setTools(tools: ToolConfig[]): Promise<void>;
  /** Replaces the list of GitLab scanner accounts. A changed list makes the next sync re-read the GitLab projects. */
  setGitlabScannerAccounts(accounts: GitlabScannerAccount[]): Promise<void>;
  /** Replaces the list of accounts that are not developers. A changed list does not re-read GitLab: `applyRoles` recomputes the stored comments. */
  setNonDeveloperAccounts(accounts: string[]): Promise<void>;
  setDemoMode(on: boolean): Promise<void>;
  listSyncRuns(): Promise<SyncRunInfo[]>;
  getAiSettings(): Promise<AiSettings>;
  setAiSettings(settings: AiSettings): Promise<void>;
  /** Tiny model call to check access; defaults to the saved model. */
  testModel(modelId?: string): Promise<AiTestResult>;
  generateInsights(scope: InsightsScope): Promise<GenerateResult>;
  classifyReplies(): Promise<ClassifyResult>;
  correctClassification(threadId: string, label: ReplyLabel): Promise<void>;
  /** Assistant messages allowed per user per UTC day. */
  getChatLimit(): Promise<number>;
  setChatLimit(limit: number): Promise<void>;
  /** Assistant messages allowed from all users together per UTC day (global spend ceiling). */
  getChatGlobalLimit(): Promise<number>;
  setChatGlobalLimit(limit: number): Promise<void>;
  getChatUsage(): Promise<ChatAdminUsage>;
  /** Read-only guardrail the model calls must pass; null in demo mode (no model, no guardrail). */
  getGuardrail(): Promise<GuardrailInfo | null>;
  setCostSettings(cost: CostSettings): Promise<void>;
  getGitlabStatus(): Promise<GitlabStatus>;
  /** Checks and stores a read-only GitLab token for the host (default https://gitlab.com). */
  connectGitlab(host: string, token: string): Promise<{ host: string; account: string }>;
  /** Mirrors the projects the token can read into the repository list, not included. */
  syncGitlabProjects(): Promise<{ accessible: number; added: number; lost: number }>;
  /** Adds one project by path or URL, included; resolves with its repo name. */
  addGitlabProject(project: string): Promise<string>;
  getSlackStatus(): Promise<SlackStatus>;
  /** Validates and stores the Slack incoming webhook URL. The URL is never read back. */
  connectSlack(url: string): Promise<SlackStatus>;
  /** Sends one fixed test message to the stored webhook. */
  testSlack(): Promise<void>;
  /** Deletes the stored webhook and switches notifications off. */
  disconnectSlack(): Promise<void>;
  getSlackSettings(): Promise<SlackSettings>;
  setSlackSettings(settings: SlackSettings): Promise<void>;
}
/** Single contract used by the UI and the tests; implemented by demoSource and postgrestSource. */
export interface DataSource {
  readonly mode: DataMode;
  /** Present when the source supports admin actions. */
  readonly admin?: AdminApi;
  /** Present when the chat assistant is available (demo mode, or a backend with a chat URL). */
  readonly chat?: ChatApi;
  /** Present when dashboards can be saved (demo mode, or a signed-in backend). */
  readonly dashboards?: DashboardsApi;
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
