export interface AiModel {
  id: string;
  label: string;
  vendor: 'Anthropic' | 'Amazon';
}

/** Inference profiles an admin can pick. The Lambda IAM policy must allow every id (checked by a drift test). */
export const AI_MODELS: readonly AiModel[] = [
  { id: 'us.amazon.ergo-1.0', label: 'Amazon Ergo 1.0', vendor: 'Amazon' },
  { id: 'us.anthropic.claude-haiku-4-5-20251001-v1:0', label: 'Claude Haiku 4.5', vendor: 'Anthropic' },
  { id: 'us.anthropic.claude-haiku-5-5', label: 'Claude Haiku 5.5', vendor: 'Anthropic' },
  { id: 'us.anthropic.claude-sonnet-4-6', label: 'Claude Sonnet 4.6', vendor: 'Anthropic' },
  { id: 'us.anthropic.claude-sonnet-5', label: 'Claude Sonnet 5', vendor: 'Anthropic' },
  { id: 'us.anthropic.claude-sonnet-5-5', label: 'Claude Sonnet 5.5', vendor: 'Anthropic' },
  { id: 'us.anthropic.claude-opus-4-8', label: 'Claude Opus 4.8', vendor: 'Anthropic' },
  { id: 'us.anthropic.claude-opus-5', label: 'Claude Opus 5', vendor: 'Anthropic' },
  { id: 'us.anthropic.claude-opus-5-5', label: 'Claude Opus 5.5', vendor: 'Anthropic' },
  { id: 'us.amazon.nova-micro-v1:0', label: 'Amazon Nova Micro', vendor: 'Amazon' },
  { id: 'us.amazon.nova-lite-v1:0', label: 'Amazon Nova Lite', vendor: 'Amazon' },
  { id: 'us.amazon.nova-2-lite-v1:0', label: 'Amazon Nova 2 Lite', vendor: 'Amazon' },
  { id: 'us.amazon.nova-pro-v1:0', label: 'Amazon Nova Pro', vendor: 'Amazon' },
  { id: 'us.amazon.nova-premier-v1:0', label: 'Amazon Nova Premier', vendor: 'Amazon' },
];

export const DEFAULT_AI_MODEL_ID = 'us.amazon.ergo-1.0';
export const DEFAULT_AI_MAX_TOKENS = 8192;
export const MIN_AI_MAX_TOKENS = 256;
export const MAX_AI_MAX_TOKENS = 16000;

const ERGO_ID = 'us.amazon.ergo-1.0';

export const isAllowedModel = (id: unknown): id is string => typeof id === 'string' && AI_MODELS.some((m) => m.id === id);

/** Returns the id when allowed, otherwise the default. */
export const resolveModelId = (value: unknown): string => (isAllowedModel(value) ? value : DEFAULT_AI_MODEL_ID);

export function clampMaxTokens(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : DEFAULT_AI_MAX_TOKENS;
  return Math.min(MAX_AI_MAX_TOKENS, Math.max(MIN_AI_MAX_TOKENS, n));
}

/**
 * Output budget for Ergo's insights report. Reasoning plus a multi-tool JSON report did not fit in 8192 tokens,
 * and in production it reached the 16000 limit twice in a row (no JSON left). Ergo allows 128K output tokens;
 * 32000 is about $0.10 per report and about 80 s at Ergo's speed, inside the 300 s Lambda timeout.
 */
export const ERGO_INSIGHTS_MIN_TOKENS = 32_000;
/**
 * Ergo always reasons first and reasoning uses output tokens, so it never gets less than the default budget,
 * or less than `floor` when the caller needs more (the insights report).
 */
export function effectiveMaxTokens(modelId: string, configured: unknown, floor: number = DEFAULT_AI_MAX_TOKENS): number {
  const n = clampMaxTokens(configured);
  return modelId === ERGO_ID ? Math.max(n, floor) : n;
}
