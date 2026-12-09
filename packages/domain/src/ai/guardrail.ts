// Shared constants for Amazon Bedrock Guardrails. functions/template.yaml pastes the two blocked messages as YAML plain
// scalars (no colon, quotes or newline) and the Lambdas recognise a block with String.includes, so keep that shape.

export const GUARDRAIL_BLOCKED_INPUT_MESSAGE =
  'FindingTrail guardrail stopped this request before it reached the model. It matched a safety rule, for example a prompt injection attempt, a secret or credential, or a request for exploit code or for attacking systems you do not own. Please rephrase your request without that content.';

export const GUARDRAIL_BLOCKED_OUTPUT_MESSAGE =
  'FindingTrail guardrail withheld the model answer because it matched a safety rule. Please ask again in a different way or narrow the question.';

// What the chat stores and shows as the assistant reply of a blocked turn.
export const GUARDRAIL_ASSISTANT_BLOCKED_TEXT =
  'This message was blocked by the FindingTrail guardrail. Please rephrase your question and avoid secrets or requests for exploit code.';

export const GUARDRAIL_TOOL_WITHHELD_TEXT = '[This tool result was withheld by the guardrail]';

export type GuardrailPolicy =
  | 'prompt_attack'
  | 'content_filter'
  | 'denied_topic'
  | 'sensitive_information'
  | 'word'
  | 'grounding'
  | 'unknown';

export const GUARDRAIL_POLICIES: readonly GuardrailPolicy[] = [
  'prompt_attack',
  'content_filter',
  'denied_topic',
  'sensitive_information',
  'word',
  'grounding',
  'unknown',
];

export interface GuardrailStats {
  blockedInput: number;
  blockedOutput: number;
  masked: number;
  toolResultsWithheld: number;
  policies: Partial<Record<GuardrailPolicy, number>>;
}

export const emptyGuardrailStats = (): GuardrailStats => ({
  blockedInput: 0,
  blockedOutput: 0,
  masked: 0,
  toolResultsWithheld: 0,
  policies: {},
});

/** Adds one to the counter of each policy (mutates and returns stats). */
export const addPolicies = (stats: GuardrailStats, policies: readonly GuardrailPolicy[]): GuardrailStats => {
  for (const p of policies) stats.policies[p] = (stats.policies[p] ?? 0) + 1;
  return stats;
};

export const hasGuardrailActivity = (stats: GuardrailStats): boolean =>
  stats.blockedInput > 0 || stats.blockedOutput > 0 || stats.masked > 0 || stats.toolResultsWithheld > 0;

/** Direction of a guardrail block recognised by the fixed blocked messages, or null when the text is not a block. */
export const detectGuardrailBlock = (text: string): 'input' | 'output' | null => {
  if (text.includes(GUARDRAIL_BLOCKED_INPUT_MESSAGE)) return 'input';
  if (text.includes(GUARDRAIL_BLOCKED_OUTPUT_MESSAGE)) return 'output';
  return null;
};

const count = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;

/** Validates untrusted jsonb into GuardrailStats; null when it is not an object or a field is invalid. Missing fields are 0. */
export const parseGuardrailStats = (value: unknown): GuardrailStats | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const stats = emptyGuardrailStats();
  for (const key of ['blockedInput', 'blockedOutput', 'masked', 'toolResultsWithheld'] as const) {
    if (v[key] === undefined) continue;
    const n = count(v[key]);
    if (n === null) return null;
    stats[key] = n;
  }
  if (v.policies !== undefined) {
    if (typeof v.policies !== 'object' || v.policies === null || Array.isArray(v.policies)) return null;
    for (const [k, raw] of Object.entries(v.policies)) {
      if (!(GUARDRAIL_POLICIES as readonly string[]).includes(k)) continue;
      const n = count(raw);
      if (n === null) return null;
      stats.policies[k as GuardrailPolicy] = n;
    }
  }
  return stats;
};
