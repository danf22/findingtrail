import { randomUUID } from 'node:crypto';
import { parseGuardrailStats } from '@findingtrail/domain';
import type { Ctx } from '../context';
import { ok, updateEncoded } from '../sync/db';
import { isAiError, type AiError } from './bedrock';
export type RunKind = 'insights' | 'classify' | 'test';
export type RunStatus = 'running' | 'succeeded' | 'partial' | 'failed';
/** A `running` row older than this is treated as abandoned (the Lambda timed out) and no longer blocks new runs. */
export const STALE_RUNNING_MS = 10 * 60_000;
export interface RunStart {
  kind: RunKind;
  trigger: 'manual' | 'schedule';
  modelId: string;
  requestedBy: string | null;
  filters?: Record<string, unknown> | null;
}
export interface RunFinish {
  status: Exclude<RunStatus, 'running'>;
  inputTokens?: number;
  outputTokens?: number;
  latencyMs?: number;
  errorCode?: string | null;
  report?: unknown;
  stats?: Record<string, unknown> | null;
}
/** Stored `error_code` for a failed model call. */
export function errorCodeOf(e: unknown): string {
  switch (isAiError(e) ? (e as AiError).code : null) {
    case 'access_denied':
      return 'model_access_denied';
    case 'throttled':
      return 'throttled';
    case 'invalid_output':
      return 'invalid_model_output';
    case 'guardrail_intervened':
      return 'guardrail_intervened';
    default:
      return 'model_error';
  }
}
export async function startRun(ctx: Ctx, run: RunStart): Promise<string> {
  const id = randomUUID();
  await ok(
    ctx.service.from('ai_runs').insert({
      id,
      kind: run.kind,
      trigger: run.trigger,
      model_id: run.modelId,
      status: 'running',
      created_at: new Date(ctx.now()).toISOString(),
      requested_by: run.requestedBy,
      filters: run.filters ?? null,
    }),
  );
  return id;
}
/** Closes the run and writes the only log line of an AI run: ids, status and counts, never text. */
export async function finishRun(ctx: Ctx, id: string, run: RunStart, fin: RunFinish): Promise<void> {
  // The report is model text that can quote attacks; it travels base64-encoded (see sync/db.ts).
  await updateEncoded(ctx.service, 'ai_runs', id, {
        status: fin.status,
        finished_at: new Date(ctx.now()).toISOString(),
        input_tokens: fin.inputTokens ?? null,
        output_tokens: fin.outputTokens ?? null,
        latency_ms: fin.latencyMs ?? null,
        error_code: fin.errorCode ?? null,
        report: fin.report ?? null,
        stats: fin.stats ?? null,
      });
  const guardrail = parseGuardrailStats(fin.stats?.guardrail);
  ctx.log({
    event: 'ai_run',
    kind: run.kind,
    modelId: run.modelId,
    status: fin.status,
    inputTokens: fin.inputTokens ?? 0,
    outputTokens: fin.outputTokens ?? 0,
    ms: fin.latencyMs ?? 0,
    // Counts only, never text.
    ...(guardrail ? { guardrailBlockedInput: guardrail.blockedInput, guardrailBlockedOutput: guardrail.blockedOutput, guardrailMasked: guardrail.masked } : {}),
  });
}
export async function hasRecentRunning(ctx: Ctx, kind: RunKind): Promise<boolean> {
  const rows = (await ok(ctx.service.from('ai_runs').select('*').eq('kind', kind).eq('status', 'running'))) ?? [];
  const cutoff = ctx.now() - STALE_RUNNING_MS;
  return rows.some((r) => Date.parse(String(r.created_at)) > cutoff);
}
