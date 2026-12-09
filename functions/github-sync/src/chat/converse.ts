import { effectiveMaxTokens, type ChatToolSpec } from '@findingtrail/domain';
import { AiError, errName, RETRYABLE, supportsReasoningEffort, toAiError } from '../ai/bedrock';
import { guardrailFromEnv, streamGuardrailConfig, type GuardrailRef } from '../ai/guardrail';

export type ContentBlock =
  | { text: string }
  | { guardContent: { text: { text: string } } }
  | { toolUse: { toolUseId: string; name: string; input: unknown } }
  | { toolResult: { toolUseId: string; content: { text: string }[]; status?: 'success' | 'error' } };

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: ContentBlock[];
}

/** Subset of `ConverseStreamCommandInput` that this module builds. */
export interface ConverseStreamRequest {
  modelId: string;
  system: ({ text: string } | { cachePoint: { type: 'default' } })[];
  messages: ChatMessage[];
  inferenceConfig: { maxTokens: number };
  guardrailConfig: ReturnType<typeof streamGuardrailConfig>;
  toolConfig?: { tools: (ChatToolSpec | { cachePoint: { type: 'default' } })[] };
  additionalModelRequestFields?: { reasoning: { effort: string } };
}

/** Subset of the stream events that this module reads. */
export interface StreamEvent {
  contentBlockStart?: { contentBlockIndex?: number; start?: { toolUse?: { toolUseId?: string; name?: string } } };
  contentBlockDelta?: { contentBlockIndex?: number; delta?: { text?: string; toolUse?: { input?: string }; reasoningContent?: unknown } };
  contentBlockStop?: { contentBlockIndex?: number };
  messageStop?: { stopReason?: string };
  metadata?: { usage?: { inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheWriteInputTokens?: number } };
}

export interface ChatModelRequest {
  modelId: string;
  system: string;
  messages: ChatMessage[];
  /** `null` sends no tool configuration (final summary call). */
  tools: readonly ChatToolSpec[] | null;
  maxTokens: number;
}

export interface StreamedToolUse {
  id: string;
  name: string;
  /** Parsed arguments; `undefined` when the model sent JSON that does not parse. */
  input: unknown;
  invalid: boolean;
}

export interface ChatStreamResult {
  text: string;
  toolUses: StreamedToolUse[];
  stopReason: string | null;
  /** Billed input (cache reads and writes included) and output tokens. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface ChatModel {
  /** Streams one model call; text deltas go to `onText` as they arrive. Throws `AiError`. */
  stream(request: ChatModelRequest, onText: (text: string) => void): Promise<ChatStreamResult>;
}

export interface ChatModelOptions {
  guardrail: GuardrailRef;
  send(request: ConverseStreamRequest): Promise<{ stream?: AsyncIterable<StreamEvent> }>;
  sleep?(ms: number): Promise<void>;
  random?(): number;
}

const MAX_ATTEMPTS = 3;
const BASE_DELAY_MS = 400;
const MAX_DELAY_MS = 3000;
const CACHE_POINT = { cachePoint: { type: 'default' as const } };

/** Prompt caching is enabled for the families listed in the Bedrock docs (Claude and Nova). Ergo is not listed. */
export const supportsPromptCaching = (modelId: string): boolean => /(^|\.)(anthropic\.claude-|amazon\.nova-)/.test(modelId);

export function buildConverseRequest(r: ChatModelRequest, ref: GuardrailRef): ConverseStreamRequest {
  const cache = supportsPromptCaching(r.modelId);
  return {
    modelId: r.modelId,
    system: [{ text: r.system }, ...(cache ? [CACHE_POINT] : [])],
    messages: r.messages,
    // Ergo reasons first and reasoning uses output tokens, so it gets at least the default budget.
    inferenceConfig: { maxTokens: effectiveMaxTokens(r.modelId, r.maxTokens) },
    guardrailConfig: streamGuardrailConfig(ref),
    ...(r.tools ? { toolConfig: { tools: [...r.tools, ...(cache ? [CACHE_POINT] : [])] } } : {}),
    ...(supportsReasoningEffort(r.modelId) ? { additionalModelRequestFields: { reasoning: { effort: 'low' } } } : {}),
  };
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * ConverseStream wrapper. Retries only throttling/availability errors that happen before the first event
 * (nothing has been shown to the user yet). Reasoning content is dropped. Upstream messages are never kept.
 */
export function createChatModel(opts: ChatModelOptions): ChatModel {
  const sleep = opts.sleep ?? realSleep;
  const random = opts.random ?? Math.random;
  return {
    async stream(request, onText) {
      const body = buildConverseRequest(request, opts.guardrail);
      for (let attempt = 1; ; attempt++) {
        let started = false;
        try {
          const res = await opts.send(body);
          if (!res.stream) throw new AiError('model_error');
          return await readStream(res.stream, onText, () => {
            started = true;
          });
        } catch (e) {
          if (started || !RETRYABLE.has(errName(e)) || attempt >= MAX_ATTEMPTS) throw toAiError(e);
          await sleep(Math.floor(random() * Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (attempt - 1))));
        }
      }
    },
  };
}

async function readStream(stream: AsyncIterable<StreamEvent>, onText: (t: string) => void, onStart: () => void): Promise<ChatStreamResult> {
  const out: ChatStreamResult = { text: '', toolUses: [], stopReason: null, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const pending = new Map<number, { id: string; name: string; json: string }>();
  for await (const ev of stream) {
    onStart();
    if (ev.contentBlockStart?.start?.toolUse) {
      const t = ev.contentBlockStart.start.toolUse;
      pending.set(ev.contentBlockStart.contentBlockIndex ?? 0, { id: t.toolUseId ?? '', name: t.name ?? '', json: '' });
    }
    const delta = ev.contentBlockDelta?.delta;
    if (delta?.text) {
      out.text += delta.text;
      onText(delta.text);
    } else if (delta?.toolUse?.input !== undefined) {
      const p = pending.get(ev.contentBlockDelta?.contentBlockIndex ?? 0);
      if (p) p.json += delta.toolUse.input;
    }
    if (ev.contentBlockStop) {
      const idx = ev.contentBlockStop.contentBlockIndex ?? 0;
      const p = pending.get(idx);
      if (p) {
        pending.delete(idx);
        try {
          out.toolUses.push({ id: p.id, name: p.name, input: p.json.trim() === '' ? {} : JSON.parse(p.json), invalid: false });
        } catch {
          out.toolUses.push({ id: p.id, name: p.name, input: undefined, invalid: true });
        }
      }
    }
    if (ev.messageStop?.stopReason) out.stopReason = ev.messageStop.stopReason;
    const u = ev.metadata?.usage;
    if (u) {
      out.cacheReadTokens += u.cacheReadInputTokens ?? 0;
      out.cacheWriteTokens += u.cacheWriteInputTokens ?? 0;
      // With prompt caching `inputTokens` excludes the cached part: count all input that was billed.
      out.inputTokens += (u.inputTokens ?? 0) + (u.cacheReadInputTokens ?? 0) + (u.cacheWriteInputTokens ?? 0);
      out.outputTokens += u.outputTokens ?? 0;
    }
  }
  return out;
}

/** Real client, built on the first call so tests never load the SDK. `maxAttempts: 1`: retries happen in `createChatModel`. Undefined without a numbered guardrail (fail closed). */
export function defaultChatModel(): ChatModel | undefined {
  const guardrail = guardrailFromEnv();
  if (!guardrail) return undefined;
  let client: Promise<{ send(r: ConverseStreamRequest): Promise<{ stream?: AsyncIterable<StreamEvent> }> }> | null = null;
  return createChatModel({
    guardrail,
    send: async (request) => {
      client ??= import('@aws-sdk/client-bedrock-runtime').then(({ BedrockRuntimeClient, ConverseStreamCommand }) => {
        const c = new BedrockRuntimeClient({ region: process.env.AWS_REGION, maxAttempts: 1 });
        return { send: (r: ConverseStreamRequest) => c.send(new ConverseStreamCommand(r as never)) as unknown as Promise<{ stream?: AsyncIterable<StreamEvent> }> };
      });
      return (await client).send(request);
    },
  });
}
