import { effectiveMaxTokens, isAllowedModel } from '@findingtrail/domain';
import { isAiError } from '../ai/bedrock';
import { DEADLINE_MARGIN_MS, runClassify } from '../ai/classify';
import { runInsights, type InsightsFilters } from '../ai/insights';
import { loadConfig } from '../ai/load';
import { errorCodeOf, finishRun, hasRecentRunning, startRun } from '../ai/runs';
import type { Ctx, Reply } from '../context';
import { reply } from '../context';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (v: unknown): v is string => typeof v === 'string' && DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
/** HTTP status for a failed run, by stored error code. */
function failureStatus(code: string | null): number {
  if (code === 'model_access_denied') return 424;
  if (code === 'throttled') return 429;
  if (code === 'no_data') return 400;
  if (code === 'guardrail_intervened') return 422;
  return 502;
}
const unavailable = () => reply(503, { error: 'ai_unavailable' });
const inProgress = () => reply(409, { error: 'run_in_progress' });
/** POST /ai/test (admin). Tiny request to check that a model answers; optional allow-listed `modelId`. */
export async function aiTest(ctx: Ctx, userId: string, input: { modelId?: unknown }): Promise<Reply> {
  if (!ctx.bedrock) return unavailable();
  if (input.modelId !== undefined && !isAllowedModel(input.modelId)) return reply(400, { error: 'invalid_request' });
  const config = await loadConfig(ctx);
  const modelId = typeof input.modelId === 'string' ? input.modelId : config.modelId;
  const run = { kind: 'test' as const, trigger: 'manual' as const, modelId, requestedBy: userId };
  const runId = await startRun(ctx, run);
  try {
    const res = await ctx.bedrock.invokeModel({
      modelId,
      system: 'You are a connectivity check.',
      user: 'Reply with OK',
      maxTokens: effectiveMaxTokens(modelId, 16),
    });
    await finishRun(ctx, runId, run, { status: 'succeeded', inputTokens: res.inputTokens, outputTokens: res.outputTokens, latencyMs: res.latencyMs });
    return reply(200, { modelId, latencyMs: res.latencyMs, inputTokens: res.inputTokens, outputTokens: res.outputTokens });
  } catch (e) {
    if (!isAiError(e)) {
      await finishRun(ctx, runId, run, { status: 'failed', errorCode: 'internal_error' }).catch(() => undefined);
      throw e;
    }
    const code = errorCodeOf(e);
    await finishRun(ctx, runId, run, { status: 'failed', errorCode: code });
    return reply(failureStatus(code), { error: code });
  }
}
/** POST /ai/classify (admin). Partial work (deadline or per-call cap) is a 200 with `status: 'partial'`. */
export async function aiClassify(ctx: Ctx, userId: string, deadline: number): Promise<Reply> {
  if (!ctx.bedrock) return unavailable();
  if (await hasRecentRunning(ctx, 'classify')) return inProgress();
  const out = await runClassify(ctx, ctx.bedrock, { trigger: 'manual', requestedBy: userId, deadline });
  if (out.status === 'failed') return reply(failureStatus(out.errorCode), { error: out.errorCode });
  return reply(200, { runId: out.runId, status: out.status, stats: out.stats });
}
function parseFilters(input: Record<string, unknown>): InsightsFilters | null {
  const { repo, from, to } = input;
  if (repo !== undefined && !(typeof repo === 'string' && repo.length > 0 && repo.length <= 200)) return null;
  if (from !== undefined && !validDate(from)) return null;
  if (to !== undefined && !validDate(to)) return null;
  return {
    ...(repo !== undefined ? { repo: repo as string } : {}),
    ...(from !== undefined ? { from: from as string } : {}),
    ...(to !== undefined ? { to: to as string } : {}),
  };
}
/** POST /ai/insights (admin). Body: optional `repo`, `from`, `to` (YYYY-MM-DD). */
export async function aiInsights(ctx: Ctx, userId: string, input: Record<string, unknown>, deadline: number): Promise<Reply> {
  if (!ctx.bedrock) return unavailable();
  const filters = parseFilters(input);
  if (!filters) return reply(400, { error: 'invalid_request' });
  if (await hasRecentRunning(ctx, 'insights')) return inProgress();
  const out = await runInsights(ctx, ctx.bedrock, { trigger: 'manual', requestedBy: userId, deadline, filters });
  if (out.status === 'failed') return reply(failureStatus(out.errorCode), { error: out.errorCode });
  return reply(200, { runId: out.runId, status: out.status });
}
/** Scheduled `{task:'insights'}` event: classify then insights, only while the admin toggle is on. */
export async function aiScheduled(ctx: Ctx, deadline: number): Promise<Reply> {
  if (!ctx.bedrock || !(await loadConfig(ctx)).scheduleEnabled) return reply(200, { skipped: true });
  if ((await hasRecentRunning(ctx, 'classify')) || (await hasRecentRunning(ctx, 'insights'))) return reply(200, { skipped: true });
  const opts = { trigger: 'schedule' as const, requestedBy: null, deadline };
  const classify = await runClassify(ctx, ctx.bedrock, opts);
  // Insights is a single call that cannot be interrupted, so skip it when the classify pass used up the time.
  if (deadline - ctx.now() < DEADLINE_MARGIN_MS) return reply(200, { classify: classify.status, insights: 'skipped' });
  const insights = await runInsights(ctx, ctx.bedrock, { ...opts, filters: {} });
  return reply(200, { classify: classify.status, insights: insights.status });
}
/** GET /ai/guardrail (admin). Read-only: which guardrail the model calls go through. No secrets. */
export function aiGuardrail(ctx: Ctx): Reply {
  const g = ctx.guardrail;
  return reply(200, { configured: Boolean(g), id: g?.id ?? null, version: g?.version ?? null, tier: 'CLASSIC' });
}
