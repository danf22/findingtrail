import { randomUUID } from 'node:crypto';
import type { Writable } from 'node:stream';
import {
  buildChatSystemPrompt,
  MAX_CHAT_MESSAGE_CHARS,
  maskSecrets,
  parseFollowUps,
  runTool,
  type ChatErrorBody,
  type ChatErrorCode,
  type ChatEvent,
  type ChatInsightsRun,
  type InsightsReport,
  type ThreadRow,
} from '@findingtrail/domain';
import { isAiError } from '../ai/bedrock';
import { loadConfig, loadRows, type AiConfig } from '../ai/load';
import { bearerToken, tokenSubject } from '../auth';
import { serviceDb, userDb, type Db } from '../db';
import { ok } from '../sync/db';
import { defaultChatModel, type ChatModel } from './converse';
import { createChatStore, titleFrom, type ChatStore } from './store';
import { runChatTurn, TurnError } from './turn';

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

function readBody(event: ChatEvent_): { message: string; conversationId: string | null } | null {
  try {
    const raw = Buffer.from(event.body ?? '', event.isBase64Encoded ? 'base64' : 'utf8').toString('utf8');
    const v = JSON.parse(raw) as unknown;
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
    const { message, conversationId } = v as Record<string, unknown>;
    if (typeof message !== 'string') return null;
    const text = message.trim();
    if (text.length < 1 || text.length > MAX_CHAT_MESSAGE_CHARS) return null;
    if (conversationId !== undefined && conversationId !== null && (typeof conversationId !== 'string' || !UUID.test(conversationId))) return null;
    return { message: text, conversationId: (conversationId as string | null | undefined) ?? null };
  } catch {
    return null;
  }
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
    try {
      const method = event.requestContext?.http?.method ?? '';
      const path = event.requestContext?.http?.path ?? '';
      if (path !== '/chat/message') return sendJson(404, { error: 'not_found' });
      if (method !== 'POST') return sendJson(405, { error: 'method_not_allowed' });
      const headers = Object.fromEntries(Object.entries(event.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
      const token = bearerToken(headers['authorization']);
      if (!token) return sendJson(401, { error: 'unauthorized' });
      const userClient = await deps.user(token);
      // Any signed-in user may chat; there is no admin check.
      const who = await userClient.rpc('whoami');
      if (who.error || !who.data) return sendJson(401, { error: 'unauthorized' });
      const userId = tokenSubject(token);
      if (!userId) return sendJson(401, { error: 'unauthorized' });
      const body = readBody(event);
      if (!body) return sendJson(400, { error: 'invalid_request' });
      if (!deps.model) return sendJson(503, { error: 'ai_unavailable' });

      const started = deps.now();
      const [service, store] = await Promise.all([deps.service(), deps.store()]);
      const config = await loadConfig({ service });
      const history = body.conversationId ? await store.loadHistory(userId, body.conversationId) : [];
      const reservation = await store.reserve(userId, body.conversationId, body.message);
      if (!reservation.allowed) {
        return reservation.reason === 'not_found'
          ? sendJson(404, { error: 'not_found' })
          : sendJson(429, { error: 'quota_exceeded', used: reservation.used, limit: reservation.limit });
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
      const turn = await runChatTurn(
        {
          model: deps.model,
          modelId: config.modelId,
          maxTokens: config.maxTokens,
          system: buildChatSystemPrompt(),
          runTool: (name, input) => runTool(name, input, { rows: data.rows, insightsRun: data.insightsRun, now }),
          history,
          userMessage: `Today (UTC): ${now.toISOString().slice(0, 10)}\n\n${body.message}`,
          deadline,
          now: deps.now,
        },
        (e) => write(e),
      );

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
      log({ event: 'chat_turn', status: turn.bounded ? 'bounded' : 'ok', modelId: config.modelId, iterations: turn.iterations, tools: turn.toolNames, inputTokens: turn.inputTokens, outputTokens: turn.outputTokens, durationMs: deps.now() - started });
      out.end();
    } catch (e) {
      const code = errorCode(e);
      log({ event: 'chat_error', code });
      // A failed turn does not use quota.
      if (released) await released().catch(() => log({ event: 'chat_release_failed' }));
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
  return {
    user: (token) => userDb(backendUrl, key, token),
    service: () => serviceDb(backendUrl),
    store: async () => createChatStore(await serviceDb(backendUrl)),
    model: defaultChatModel(),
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
