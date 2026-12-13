import type { DashboardDraft } from '../dashboards/spec';

export type ChatRole = 'user' | 'assistant';

export const CHAT_TOOL_NAMES = [
  'get_metrics_summary',
  'search_threads',
  'get_thread',
  'get_tool_aggregates',
  'get_developer_tracking',
  'get_latest_insights',
  'get_app_help',
  'make_app_link',
  'propose_dashboard',
] as const;
export type ChatToolName = (typeof CHAT_TOOL_NAMES)[number];
/**
 * `general` answers questions about the findings; `dashboards` is the dashboard builder on the Metrics page: it only
 * builds and changes dashboards, with the read tools it needs to pick widgets and propose_dashboard.
 */
export const CHAT_MODES = ['general', 'dashboards'] as const;
export type ChatMode = (typeof CHAT_MODES)[number];
export const isChatMode = (v: unknown): v is ChatMode => typeof v === 'string' && (CHAT_MODES as readonly string[]).includes(v);
export const DASHBOARD_MODE_TOOLS: readonly ChatToolName[] = ['get_metrics_summary', 'get_tool_aggregates', 'get_developer_tracking', 'get_app_help', 'propose_dashboard'];
export const isChatToolName = (v: unknown): v is ChatToolName => typeof v === 'string' && (CHAT_TOOL_NAMES as readonly string[]).includes(v);

export const MAX_CHAT_MESSAGE_CHARS = 2000;
/** Bounds of `app_config.chat_daily_limit` (messages per user per UTC day) and its default. */
export const MIN_CHAT_DAILY_LIMIT = 1;
export const MAX_CHAT_DAILY_LIMIT = 500;
export const DEFAULT_CHAT_DAILY_LIMIT = 30;
/** Bounds of `app_config.chat_global_daily_limit` (messages from all users together per UTC day) and its default. */
export const MIN_CHAT_GLOBAL_DAILY_LIMIT = 1;
export const MAX_CHAT_GLOBAL_DAILY_LIMIT = 10000;
export const DEFAULT_CHAT_GLOBAL_DAILY_LIMIT = 1000;

export interface ChatQuota {
  used: number;
  limit: number;
}

export interface ChatUsage {
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
}

/**
 * One event per line of the NDJSON body of `POST /chat/message`.
 * Order: `meta`, then any number of `tool` and `delta` (a `dashboard` proposal may follow a `tool` event, only after the guardrail passed the tool result), then `followups` (optional) and `done`; or `error` at any point.
 * `blocked` is terminal like `done`: the guardrail stopped the turn, the friendly assistant message is stored under `messageId`
 * and the quota use is kept.
 */
export type ChatEvent =
  | { type: 'meta'; conversationId: string; quota: ChatQuota }
  | { type: 'tool'; name: string }
  | { type: 'delta'; text: string }
  | { type: 'dashboard'; draft: DashboardDraft }
  | { type: 'followups'; items: string[] }
  | { type: 'done'; messageId: string; usage: ChatUsage; quota: ChatQuota }
  | { type: 'blocked'; messageId: string; direction: 'input' | 'output'; quota: ChatQuota }
  | { type: 'error'; code: ChatErrorCode };

export type ChatErrorCode =
  | 'model_access_denied'
  | 'throttled'
  | 'model_error'
  | 'invalid_tool_use'
  | 'turn_limit'
  | 'internal_error';

/** Body of the 4xx/5xx answers sent before streaming starts. */
export interface ChatErrorBody {
  error: 'unauthorized' | 'forbidden' | 'invalid_request' | 'not_found' | 'method_not_allowed' | 'quota_exceeded' | 'capacity_exceeded' | 'ai_unavailable' | 'internal_error';
  used?: number;
  limit?: number;
}
