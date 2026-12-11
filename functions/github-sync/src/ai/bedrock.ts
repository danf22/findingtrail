import { detectGuardrailBlock, type GuardrailPolicy } from '@findingtrail/domain';
import { converseGuardrailConfig, defaultGuardrailApplier, guardrailFromEnv, type ConverseGuardrailConfig, type GuardrailRef } from './guardrail';
/** Machine-readable failure of a model call. Upstream messages are never kept: they could echo the prompt. */
export type AiErrorCode = 'access_denied' | 'throttled' | 'model_error' | 'invalid_request' | 'invalid_output' | 'guardrail_intervened';
export class AiError extends Error {
  constructor(readonly code: AiErrorCode) {
    super(code);
    this.name = 'AiError';
  }
}
export const isAiError = (e: unknown): e is AiError => e instanceof AiError;
/** The guardrail blocked the input or the answer. Carries policy names only, never text. */
export class GuardrailBlocked extends AiError {
  constructor(
    readonly direction: 'input' | 'output',
    readonly policies: GuardrailPolicy[],
  ) {
    super('guardrail_intervened');
    this.name = 'GuardrailBlocked';
  }
}
export const isGuardrailBlocked = (e: unknown): e is GuardrailBlocked => e instanceof GuardrailBlocked;
export interface InvokeInput {
  modelId: string;
  /** Trusted instructions, sent as plain text in the system prompt. */
  system: string;
  /** Trusted text placed before the guarded block of the user message (for example a repair request). */
  instructions?: string;
  /** Untrusted data: sent inside a guardContent block so the guardrail evaluates it. */
  user: string;
  maxTokens: number;
  /** Reasoning effort for models that accept it (Amazon Ergo: `reasoning.effort`). Ignored for other models. */
  reasoningEffort?: 'low' | 'medium' | 'high';
}
export interface InvokeResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  stopReason: string | null;
  /** Present when the guardrail masked part of the exchange without blocking it. */
  guardrail?: { masked: true };
}
export interface BedrockInvoker {
  invokeModel(input: InvokeInput): Promise<InvokeResult>;
  /**
   * Checks untrusted text against the guardrail as model input, without calling the model (ApplyGuardrail).
   * Returns the policies when it would be blocked, or null when it passes. Absent when no applier is wired.
   */
  checkInput?(text: string): Promise<GuardrailPolicy[] | null>;
}
/** Subset of the Converse request that this module builds. */
export interface ConverseRequest {
  modelId: string;
  system: { text: string }[];
  messages: { role: 'user'; content: ({ text: string } | { guardContent: { text: { text: string } } })[] }[];
  inferenceConfig: { maxTokens: number };
  guardrailConfig: ConverseGuardrailConfig;
  additionalModelRequestFields?: { reasoning: { effort: string } };
}
/** Subset of the Converse response that this module reads. */
export interface ConverseResponse {
  output?: { message?: { content?: { text?: string; reasoningContent?: unknown }[] } };
  stopReason?: string;
  usage?: { inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheWriteInputTokens?: number };
  metrics?: { latencyMs?: number };
}
export interface InvokerOptions {
  guardrail: GuardrailRef;
  /** Policy names for a blocked input (one extra check on the same text). Failures fall back to 'unknown'. */
  lookupPolicies?(text: string): Promise<GuardrailPolicy[]>;
  /** Input check without a model call; exposed as `checkInput`. */
  checkInput?(text: string): Promise<GuardrailPolicy[] | null>;
  send(request: ConverseRequest): Promise<ConverseResponse>;
  sleep?(ms: number): Promise<void>;
  random?(): number;
  now?(): number;
}
const MAX_ATTEMPTS = 4;
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 8000;
export const RETRYABLE = new Set(['ThrottlingException', 'ServiceUnavailableException', 'ModelTimeoutException']);
export const errName = (e: unknown): string => (e && typeof e === 'object' && typeof (e as { name?: unknown }).name === 'string' ? (e as { name: string }).name : '');
export function toAiError(e: unknown): AiError {
  if (isAiError(e)) return e;
  switch (errName(e)) {
    case 'AccessDeniedException':
      return new AiError('access_denied');
    case 'ThrottlingException':
    case 'ServiceQuotaExceededException':
      return new AiError('throttled');
    case 'ValidationException':
      return new AiError('invalid_request');
    default:
      return new AiError('model_error');
  }
}
export const supportsReasoningEffort = (modelId: string) => /(^|\.)amazon\.ergo-/.test(modelId);
const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/**
 * Converse wrapper. `maxTokens` is always sent; sampling parameters are not (newer models reject some).
 * The SDK client must be built with `maxAttempts: 1`: retries happen here, with full-jitter exponential backoff.
 */
export function createBedrockInvoker(opts: InvokerOptions): BedrockInvoker {
  const sleep = opts.sleep ?? realSleep;
  const random = opts.random ?? Math.random;
  const now = opts.now ?? Date.now;
  const policiesFor = async (text: string): Promise<GuardrailPolicy[]> => {
    try {
      const found = opts.lookupPolicies ? await opts.lookupPolicies(text) : [];
      return found.length > 0 ? found : ['unknown'];
    } catch {
      return ['unknown'];
    }
  };
  return {
    ...(opts.checkInput ? { checkInput: opts.checkInput } : {}),
    async invokeModel({ modelId, system, instructions, user, maxTokens, reasoningEffort }) {
      const request: ConverseRequest = {
        modelId,
        system: [{ text: system }],
        messages: [{ role: 'user', content: [...(instructions ? [{ text: instructions }] : []), { guardContent: { text: { text: user } } }] }],
        inferenceConfig: { maxTokens },
        guardrailConfig: converseGuardrailConfig(opts.guardrail),
        // Verified live: Ergo reads `reasoning.effort` through Converse (it rejects 'none', so the field is recognized).
        ...(reasoningEffort && supportsReasoningEffort(modelId) ? { additionalModelRequestFields: { reasoning: { effort: reasoningEffort } } } : {}),
      };
      const started = now();
      for (let attempt = 1; ; attempt++) {
        try {
          const res = await opts.send(request);
          // Reasoning models (Amazon Ergo) put `reasoningContent` blocks before the answer; only `text` blocks count.
          const text = (res.output?.message?.content ?? [])
            .map((b) => (typeof b.text === 'string' ? b.text : ''))
            .join('');
          if (res.stopReason === 'guardrail_intervened') {
            // The same stop reason is returned for masking; only our fixed blocked messages identify a block.
            const direction = detectGuardrailBlock(text);
            if (direction) throw new GuardrailBlocked(direction, direction === 'input' ? await policiesFor(user) : ['unknown']);
          }
          return {
            text,
            // With prompt caching, `inputTokens` excludes the cached part: count all input that was billed.
            inputTokens: (res.usage?.inputTokens ?? 0) + (res.usage?.cacheReadInputTokens ?? 0) + (res.usage?.cacheWriteInputTokens ?? 0),
            outputTokens: res.usage?.outputTokens ?? 0,
            latencyMs: res.metrics?.latencyMs ?? Math.max(0, now() - started),
            stopReason: res.stopReason ?? null,
            ...(res.stopReason === 'guardrail_intervened' ? { guardrail: { masked: true as const } } : {}),
          };
        } catch (e) {
          if (isGuardrailBlocked(e)) throw e;
          if (!RETRYABLE.has(errName(e)) || attempt >= MAX_ATTEMPTS) throw toAiError(e);
          await sleep(Math.floor(random() * Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (attempt - 1))));
        }
      }
    },
  };
}
/**
 * Real client, built on the first call so tests and cold starts that never use AI do not load the SDK.
 * Returns undefined when the guardrail is not configured: AI routes then answer 503 instead of calling the model unguarded.
 */
export function defaultBedrock(): BedrockInvoker | undefined {
  const guardrail = guardrailFromEnv();
  if (!guardrail) return undefined;
  const applier = defaultGuardrailApplier(guardrail);
  let client: Promise<{ send(request: ConverseRequest): Promise<ConverseResponse> }> | null = null;
  return createBedrockInvoker({
    guardrail,
    lookupPolicies: async (text) => {
      const v = await applier.apply(text);
      return v.action === 'blocked' ? v.policies : [];
    },
    checkInput: async (text) => {
      const v = await applier.apply(text);
      return v.action === 'blocked' ? (v.policies.length > 0 ? v.policies : ['unknown']) : null;
    },
    send: async (request) => {
      client ??= import('@aws-sdk/client-bedrock-runtime').then(({ BedrockRuntimeClient, ConverseCommand }) => {
        const c = new BedrockRuntimeClient({ region: process.env.AWS_REGION, maxAttempts: 1 });
        return { send: (r: ConverseRequest) => c.send(new ConverseCommand(r)) as Promise<ConverseResponse> };
      });
      return (await client).send(request);
    },
  });
}
