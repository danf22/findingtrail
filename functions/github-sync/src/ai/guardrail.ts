import type { GuardrailPolicy } from '@findingtrail/domain';
import { errName, RETRYABLE, toAiError } from './bedrock';

/** Guardrail identity from the environment. The version must be numbered: a working draft is never used. */
export interface GuardrailRef {
  id: string;
  version: string;
}
export function guardrailFromEnv(env: Record<string, string | undefined> = process.env): GuardrailRef | null {
  const id = (env.GUARDRAIL_ID ?? '').trim();
  const version = (env.GUARDRAIL_VERSION ?? '').trim();
  if (!id || !/^[1-9]\d*$/.test(version)) return null;
  return { id, version };
}

export interface ConverseGuardrailConfig {
  guardrailIdentifier: string;
  guardrailVersion: string;
  trace: 'disabled';
}
/** Trace stays disabled: it would return the matched text. */
export const converseGuardrailConfig = (ref: GuardrailRef): ConverseGuardrailConfig => ({
  guardrailIdentifier: ref.id,
  guardrailVersion: ref.version,
  trace: 'disabled',
});
/** Streaming always evaluates the whole chunk before it reaches the user: asynchronous mode could leak a blocked answer. */
export const STREAM_PROCESSING_MODE = 'sync' as const;
export const streamGuardrailConfig = (ref: GuardrailRef): ConverseGuardrailConfig & { streamProcessingMode: typeof STREAM_PROCESSING_MODE } => ({
  ...converseGuardrailConfig(ref),
  streamProcessingMode: STREAM_PROCESSING_MODE,
});

export type GuardrailVerdict = { action: 'none' } | { action: 'masked'; text: string } | { action: 'blocked'; policies: GuardrailPolicy[] };
export interface GuardrailApplier {
  apply(text: string): Promise<GuardrailVerdict>;
}

/** Subset of the ApplyGuardrail request and response that this module uses. */
export interface ApplyGuardrailInput {
  guardrailIdentifier: string;
  guardrailVersion: string;
  source: 'INPUT';
  content: { text: { text: string; qualifiers: ['guard_content'] } }[];
}
interface Entry {
  type?: string;
  action?: string;
}
export interface GuardrailAssessment {
  topicPolicy?: { topics?: Entry[] };
  contentPolicy?: { filters?: Entry[] };
  wordPolicy?: { customWords?: Entry[]; managedWordLists?: Entry[] };
  sensitiveInformationPolicy?: { piiEntities?: Entry[]; regexes?: Entry[] };
  contextualGroundingPolicy?: { filters?: Entry[] };
}
export interface ApplyGuardrailResponse {
  action?: string;
  outputs?: { text?: string }[];
  assessments?: GuardrailAssessment[];
}

/** Policy names with at least one BLOCKED entry. Only keys and action fields are read, never the matched text. */
export function policiesFromAssessments(assessments: GuardrailAssessment[] | undefined): GuardrailPolicy[] {
  const found = new Set<GuardrailPolicy>();
  const blocked = (e: Entry[] | undefined) => (e ?? []).some((x) => x?.action === 'BLOCKED');
  for (const a of assessments ?? []) {
    if (blocked(a.topicPolicy?.topics)) found.add('denied_topic');
    for (const f of a.contentPolicy?.filters ?? []) {
      if (f?.action === 'BLOCKED') found.add(f.type === 'PROMPT_ATTACK' ? 'prompt_attack' : 'content_filter');
    }
    if (blocked(a.wordPolicy?.customWords) || blocked(a.wordPolicy?.managedWordLists)) found.add('word');
    if (blocked(a.sensitiveInformationPolicy?.piiEntities) || blocked(a.sensitiveInformationPolicy?.regexes)) found.add('sensitive_information');
    if (blocked(a.contextualGroundingPolicy?.filters)) found.add('grounding');
  }
  return [...found];
}
const anonymized = (assessments: GuardrailAssessment[] | undefined): boolean =>
  (assessments ?? []).some((a) => [...(a.sensitiveInformationPolicy?.piiEntities ?? []), ...(a.sensitiveInformationPolicy?.regexes ?? [])].some((x) => x?.action === 'ANONYMIZED'));

const MAX_ATTEMPTS = 3;
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 8000;
const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface ApplierOptions {
  ref: GuardrailRef;
  send(input: ApplyGuardrailInput): Promise<ApplyGuardrailResponse>;
  sleep?(ms: number): Promise<void>;
  random?(): number;
}
/**
 * Checks one text with ApplyGuardrail. Fails closed: any failure is thrown as an AiError, so callers never
 * continue with text that was not checked.
 */
export function createGuardrailApplier(opts: ApplierOptions): GuardrailApplier {
  const sleep = opts.sleep ?? realSleep;
  const random = opts.random ?? Math.random;
  return {
    async apply(text) {
      const input: ApplyGuardrailInput = {
        guardrailIdentifier: opts.ref.id,
        guardrailVersion: opts.ref.version,
        source: 'INPUT',
        content: [{ text: { text, qualifiers: ['guard_content'] } }],
      };
      for (let attempt = 1; ; attempt++) {
        let res: ApplyGuardrailResponse;
        try {
          res = await opts.send(input);
        } catch (e) {
          if (!RETRYABLE.has(errName(e)) || attempt >= MAX_ATTEMPTS) throw toAiError(e);
          await sleep(Math.floor(random() * Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (attempt - 1))));
          continue;
        }
        if (res.action !== 'GUARDRAIL_INTERVENED') return { action: 'none' };
        const policies = policiesFromAssessments(res.assessments);
        if (policies.length > 0) return { action: 'blocked', policies };
        const outputs = (res.outputs ?? []).map((o) => (typeof o.text === 'string' ? o.text : ''));
        if (anonymized(res.assessments) && outputs.length > 0) return { action: 'masked', text: outputs.join('') };
        return { action: 'blocked', policies: ['unknown'] };
      }
    },
  };
}

/** Real client, built on the first call so tests and cold starts that never use AI do not load the SDK. */
export function defaultGuardrailApplier(ref: GuardrailRef): GuardrailApplier {
  let client: Promise<{ send(input: ApplyGuardrailInput): Promise<ApplyGuardrailResponse> }> | null = null;
  return createGuardrailApplier({
    ref,
    send: async (input) => {
      client ??= import('@aws-sdk/client-bedrock-runtime').then(({ BedrockRuntimeClient, ApplyGuardrailCommand }) => {
        const c = new BedrockRuntimeClient({ region: process.env.AWS_REGION, maxAttempts: 1 });
        return { send: (i: ApplyGuardrailInput) => c.send(new ApplyGuardrailCommand(i)) as Promise<ApplyGuardrailResponse> };
      });
      return (await client).send(input);
    },
  });
}
