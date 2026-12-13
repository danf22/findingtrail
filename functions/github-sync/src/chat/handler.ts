import { randomUUID } from 'node:crypto';
import type { Writable } from 'node:stream';
import {
  buildChatSystemPrompt,
  CHAT_TOOL_SPECS,
  DASHBOARD_MODE_TOOLS,
  isChatMode,
  type ChatMode,
  type ChatToolName,
  GUARDRAIL_ASSISTANT_BLOCKED_TEXT,
  hasGuardrailActivity,
  MAX_CHAT_MESSAGE_CHARS,
  maskSecrets,
  parseDashboardDraft,
  parseFollowUps,
  runTool,
  type ChatErrorBody,
  type ChatErrorCode,
  type ChatEvent,
  type ChatInsightsRun,
  type DashboardDraft,
  type InsightsReport,
  type ThreadRow,
} from '@findingtrail/domain';
import { isAiError } from '../ai/bedrock';
import { defaultGuardrailApplier, guardrailFromEnv, type GuardrailApplier } from '../ai/guardrail';
import { loadConfig, loadRows, type AiConfig } from '../ai/load';
import { bearerToken, tokenSubject } from '../auth';
import { serviceDb, userDb, type Db } from '../db';
import { ok } from '../sync/db';
import { defaultChatModel, type ChatModel } from './converse';
import { createChatStore, titleFrom, type ChatStore } from './store';
import { runChatTurn, TurnBlocked, TurnError, type TurnResult } from './turn';

export interface ChatEvent_ {
  requestContext?: { http?: { method?: string; path?: string }; requestId?: string };
  headers?: Record<string, string | undefined>;
  body?: string | null;
  isBase64Encoded?: boolean;
}
/** Subset of the Lambda context used for the time budget. */
export interface ChatContext {
  getRemainingTimeInMillis(): number;
}

export interface ChatData {
  rows: ThreadRow[];
  insightsRun: ChatInsightsRun | null;
}

export interface ChatDeps {
  /** Client acting as the user with the given bearer token (RLS applies). */
  user(token: string): Promise<Db>;
  service(): Promise<Db>;
  store(): Promise<ChatStore>;
  /** Absent when Bedrock is not configured: the route answers 503. */
  model?: ChatModel;
  /** Checks tool results with ApplyGuardrail. Absent when the guardrail is not configured: the route answers 503. */
  guard?: GuardrailApplier;
  /** Rows and latest insights as the caller sees them. Replaceable in tests. */
  data(userDb: Db, config: AiConfig): Promise<ChatData>;
  /** Sets the HTTP status and headers of the streamed response and returns the stream to write to. */
  start(stream: Writable, meta: { statusCode: number; headers: Record<string, string> }): Writable;
  now(): number;
  log(entry: Record<string, unknown>): void;
}

const DEFAULT_REMAINING_MS = 120_000;
const DEADLINE_MARGIN_MS = 15_000;
const MAX_TURN_MS = 100_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NDJSON = { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' };
const JSON_HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store' };

const DRAFT_LABEL = 'Current dashboard draft the user wants to change:';
/** The user's text plus, when refining, the draft as compact JSON. Both go through the guardrail; only the text is stored. */
const withDraft = (message: string, draft: DashboardDraft | null) => (draft ? `${message}\n\n${DRAFT_LABEL}\n${JSON.stringify(draft)}` : message);

function readBody(event: ChatEvent_): { message: string; conversationId: string | null; draft: DashboardDraft | null; mode: ChatMode } | null {
  try {
    const raw = Buffer.from(event.body ?? '', event.isBase64Encoded ? 'base64' : 'utf8').toString('utf8');
    const v = JSON.parse(raw) as unknown;
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
    const { message, conversationId, draft, mode } = v as Record<string, unknown>;
    if (mode !== undefined && !isChatMode(mode)) return null;
    if (typeof message !== 'string') return null;
    const text = message.trim();
    if (text.length < 1 || text.length > MAX_CHAT_MESSAGE_CHARS) return null;
    if (conversationId !== undefined && conversationId !== null && (typeof conversationId !== 'string' || !UUID.test(conversationId))) return null;
    let parsedDraft: DashboardDraft | null = null;
    if (draft !== undefined && draft !== null) {
      const d = parseDashboardDraft(draft);
      if (!d.ok) return null;
      parsedDraft = d.draft;
    }
    return { message: text, conversationId: (conversationId as string | null | undefined) ?? null, draft: parsedDraft, mode: (mode as ChatMode | undefined) ?? 'general' };
  } catch {
    return null;
  }
}

/** Errors Bedrock raises before it runs the model: nothing was billed. Any other failure may have billed tokens. */
const NOT_BILLED = new Set(['access_denied', 'throttled', 'invalid_request']);
/** Wraps the model to report when a call may have billed tokens (it finished, or failed for a reason that is not NOT_BILLED). */
function billingProbe(model: ChatModel, onBilled: () => void): ChatModel {
  return {
    async stream(request, onText) {
      try {
        const res = await model.stream(request, onText);
        onBilled();
        return res;
      } catch (e) {
        if (!(isAiError(e) && NOT_BILLED.has(e.code))) onBilled();
        throw e;
      }
    },
  };
}
const errorCode = (e: unknown): ChatErrorCode => {
  if (e instanceof TurnError) return e.code;
  if (isAiError(e)) return e.code === 'access_denied' ? 'model_access_denied' : e.code === 'throttled' ? 'throttled' : 'model_error';
  return 'internal_error';
};

export function createChatHandler(deps: ChatDeps) {
  return async (event: ChatEvent_, responseStream: Writable, context?: ChatContext): Promise<void> => {
    const correlationId = event.requestContext?.requestId ?? randomUUID();
    const log = (entry: Record<string, unknown>) => deps.log({ correlationId, ...entry });
    const sendJson = (statusCode: number, body: ChatErrorBody) => {
      const out = deps.start(responseStream, { statusCode, headers: JSON_HEADERS });
      out.write(JSON.stringify(body));
      out.end();
    };
    let out: Writable | null = null;
    let released: (() => Promise<void>) | null = null;
    // Set once a model call finished or failed in a way that may have billed tokens. A billed turn keeps its quota use.
    let modelBilled = false;
    try {
      const method = event.requestContext?.http?.method ?? '';
      const path = event.requestContext?.http?.path ?? '';
      if (path !== '/chat/message') return sendJson(404, { error: 'not_found' });
      if (method !== 'POST') return sendJson(405, { error: 'method_not_allowed' });
      const headers = Object.fromEntries(Object.entries(event.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
      const token = bearerToken(headers['authorization']);
      if (!token) return sendJson(401, { error: 'unauthorized' });
      const userClient = await deps.user(token);
      // Any user who may read the data may chat; there is no admin check. Self sign-up is open, so an account the read
      // gate refuses (another domain, or an unverified @amazon.com address) is refused here too, before any model call.
      const who = await userClient.rpc('whoami');
      if (who.error || !who.data) return sendJson(401, { error: 'unauthorized' });
      const whoData = (Array.isArray(who.data) ? who.data[0] : who.data) as { can_read?: unknown } | undefined;
      // Fail closed: only an explicit true passes (a missing or malformed field is refused).
      if (whoData?.can_read !== true) return sendJson(403, { error: 'forbidden' });
      const userId = tokenSubject(token);
      if (!userId) return sendJson(401, { error: 'unauthorized' });
      const body = readBody(event);
      if (!body) return sendJson(400, { error: 'invalid_request' });
      if (!deps.model || !deps.guard) return sendJson(503, { error: 'ai_unavailable' });

      const started = deps.now();
      const [service, store] = await Promise.all([deps.service(), deps.store()]);
      const config = await loadConfig({ service });
      const history = body.conversationId ? await store.loadHistory(userId, body.conversationId) : [];
      const reservation = await store.reserve(userId, body.conversationId, body.message);
      if (!reservation.allowed) {
        if (reservation.reason === 'not_found') return sendJson(404, { error: 'not_found' });
        if (reservation.reason === 'capacity_exceeded') {
          log({ event: 'chat_capacity_exceeded' });
          return sendJson(429, { error: 'capacity_exceeded' });
        }
        return sendJson(429, { error: 'quota_exceeded', used: reservation.used, limit: reservation.limit });
      }
      const reserved = reservation;
      released = () => store.release(userId, reserved.messageId);

      out = deps.start(responseStream, { statusCode: 200, headers: NDJSON });
      const write = (e: ChatEvent) => {
        try {
          out?.write(`${JSON.stringify(e)}\n`);
        } catch {
          // The client went away; the turn still finishes so the answer is saved.
        }
      };
      write({ type: 'meta', conversationId: reserved.conversationId, quota: { used: reserved.used, limit: reserved.limit } });

      const data = await deps.data(userClient, config);
      const now = new Date(deps.now());
      const deadline = Math.min(deps.now() + (context?.getRemainingTimeInMillis() ?? DEFAULT_REMAINING_MS) - DEADLINE_MARGIN_MS, started + MAX_TURN_MS);
      let turn: TurnResult;
      try {
        turn = await runChatTurn(
          {
            model: billingProbe(deps.model, () => (modelBilled = true)),
            modelId: config.modelId,
            maxTokens: config.maxTokens,
            system: buildChatSystemPrompt(body.mode),
            tools: body.mode === 'dashboards' ? CHAT_TOOL_SPECS.filter((t) => DASHBOARD_MODE_TOOLS.includes(t.toolSpec.name as ChatToolName)) : CHAT_TOOL_SPECS,
            // The dashboard builder only offers its tools; a call to any other one is refused, not run.
            runTool: (name, input) =>
              body.mode === 'dashboards' && !DASHBOARD_MODE_TOOLS.includes(name as ChatToolName)
                ? { ok: false, message: `${name} is not available in the dashboard builder`, invalid: true }
                : runTool(name, input, { rows: data.rows, insightsRun: data.insightsRun, now }),
            history,
            contextLine: `Today (UTC): ${now.toISOString().slice(0, 10)}`,
            userMessage: withDraft(body.message, body.draft),
            guard: deps.guard,
            deadline,
            now: deps.now,
          },
          (e) => write(e),
        );
      } catch (e) {
        if (!(e instanceof TurnBlocked)) throw e;
        const g = e.guardrail;
        const messageId = await store.saveAssistant({
          conversationId: reserved.conversationId,
          userId,
          content: GUARDRAIL_ASSISTANT_BLOCKED_TEXT,
          modelId: config.modelId,
          inputTokens: 0,
          outputTokens: 0,
          toolCalls: 0,
          title: body.conversationId ? undefined : titleFrom(body.message),
          guardrail: g,
        });
        // A blocked turn keeps its quota use: it limits repeated probing of the guardrail.
        released = null;
        write({ type: 'blocked', messageId, direction: e.direction, quota: { used: reserved.used, limit: reserved.limit } });
        // Counts and policy names only: never the question, tool results or blocked text.
        log({
          event: 'chat_guardrail',
          direction: e.direction,
          policies: Object.keys(g.policies),
          blockedInput: g.blockedInput,
          blockedOutput: g.blockedOutput,
          masked: g.masked,
          toolResultsWithheld: g.toolResultsWithheld,
          modelId: config.modelId,
          durationMs: deps.now() - started,
        });
        out.end();
        return;
      }

      const parsed = parseFollowUps(turn.text);
      const answer = maskSecrets(parsed.answer).trim();
      if (!answer) throw new TurnError('model_error');
      const messageId = await store.saveAssistant({
        conversationId: reserved.conversationId,
        userId,
        content: answer,
        modelId: config.modelId,
        inputTokens: turn.inputTokens,
        outputTokens: turn.outputTokens,
        toolCalls: turn.toolCalls,
        title: body.conversationId ? undefined : titleFrom(body.message),
        guardrail: hasGuardrailActivity(turn.guardrail) ? turn.guardrail : null,
      });
      released = null;
      if (parsed.followUps.length) write({ type: 'followups', items: parsed.followUps });
      write({
        type: 'done',
        messageId,
        usage: { inputTokens: turn.inputTokens, outputTokens: turn.outputTokens, toolCalls: turn.toolCalls },
        quota: { used: reserved.used, limit: reserved.limit },
      });
      // Counts and names only: never prompts, messages, tool inputs or comment text.
      log({ event: 'chat_turn', status: turn.bounded ? 'bounded' : 'ok', modelId: config.modelId, iterations: turn.iterations, tools: turn.toolNames, guardrailMasked: turn.guardrail.masked, guardrailToolResultsWithheld: turn.guardrail.toolResultsWithheld, inputTokens: turn.inputTokens, outputTokens: turn.outputTokens, durationMs: deps.now() - started });
      out.end();
    } catch (e) {
      const code = errorCode(e);
      log({ event: 'chat_error', code });
      // A failed turn gives the quota back only when no model tokens were billed (failure before the first call, or a call
      // Bedrock refused up front). After that the user and global counters keep the use, so failures cannot be free.
      if (released && !modelBilled) await released().catch(() => log({ event: 'chat_release_failed' }));
      else if (released) log({ event: 'chat_quota_kept', code });
      try {
        if (out) {
          out.write(`${JSON.stringify({ type: 'error', code } satisfies ChatEvent)}\n`);
          out.end();
        } else sendJson(500, { error: 'internal_error' });
      } catch {
        // Stream already closed.
      }
    }
  };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Latest successful insights report, read as the caller. */
async function loadInsights(db: Db): Promise<ChatInsightsRun | null> {
  const rows =
    (await ok(db.from('ai_runs').select('*').eq('kind', 'insights').eq('status', 'succeeded').order('created_at', { ascending: false }).range(0, 0))) ?? [];
  const r = rows[0];
  const report = r?.report as Partial<InsightsReport> | null | undefined;
  if (!r || !report || typeof report !== 'object' || typeof report.summary !== 'string' || !Array.isArray(report.tools)) return null;
  return { createdAt: str(r.created_at), modelId: str(r.model_id), report: report as InsightsReport };
}

export function defaultChatDeps(): ChatDeps {
  const env = process.env;
  const backendUrl = env.AMPLIFY_BACKEND_URL ?? '';
  const key = env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? '';
  const guardRef = guardrailFromEnv(env);
  return {
    user: (token) => userDb(backendUrl, key, token),
    service: () => serviceDb(backendUrl),
    store: async () => createChatStore(await serviceDb(backendUrl)),
    // Both are undefined without a numbered guardrail, so the route answers 503 (fail closed).
    model: defaultChatModel(),
    guard: guardRef ? defaultGuardrailApplier(guardRef) : undefined,
    // Rows come through the caller's own client, so RLS decides what the assistant can see.
    data: async (db, config) => {
      const [{ rows }, insightsRun] = await Promise.all([loadRows({ service: db }, config, db), loadInsights(db).catch(() => null)]);
      return { rows, insightsRun };
    },
    start: (stream, meta) => {
      if (!globalThis.awslambda) throw new Error('response_streaming_unavailable');
      return globalThis.awslambda.HttpResponseStream.from(stream, meta);
    },
    now: Date.now,
    log: (entry) => console.log(JSON.stringify(entry)),
  };
}

let shared: ReturnType<typeof createChatHandler> | undefined;
const lazy = (event: ChatEvent_, stream: Writable, context?: ChatContext) => (shared ??= createChatHandler(defaultChatDeps()))(event, stream, context);

/** Lambda entry point. Wrapped for response streaming only when the runtime provides `awslambda` (tests import this module without it). */
export const handler: (event: ChatEvent_, stream: Writable, context?: ChatContext) => Promise<void> = globalThis.awslambda
  ? globalThis.awslambda.streamifyResponse(lazy)
  : lazy;
