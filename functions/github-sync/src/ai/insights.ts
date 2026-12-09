import {
  applyFilters,
  buildDevTracking,
  buildInsightsPrompt,
  addPolicies,
  buildToolAggregates,
  effectiveMaxTokens,
  emptyGuardrailStats,
  hasGuardrailActivity,
  ERGO_INSIGHTS_MIN_TOKENS,
  parseInsightsOutput,
  type InsightsReport,
  type ThreadFilters,
} from '@findingtrail/domain';
import type { Ctx } from '../context';
import { isAiError, isGuardrailBlocked, type BedrockInvoker } from './bedrock';
import type { RunOptions } from './classify';
import { loadConfig, loadRows } from './load';
import { errorCodeOf, finishRun, startRun, type RunStatus } from './runs';
export interface InsightsFilters {
  repo?: string;
  from?: string;
  to?: string;
}
export interface InsightsOutcome {
  runId: string;
  status: Exclude<RunStatus, 'running'>;
  errorCode: string | null;
  report: InsightsReport | null;
}
const REPAIR =
  '\n\nYour previous reply could not be used. Reply again with only the JSON object that matches the schema: no prose, no code fences, and stop before the output limit.';
/** One model call over server-computed aggregates; the model output is validated and gets one repair retry. */
export async function runInsights(ctx: Ctx, bedrock: BedrockInvoker, opts: RunOptions & { filters: InsightsFilters }): Promise<InsightsOutcome> {
  const config = await loadConfig(ctx);
  const run = { kind: 'insights' as const, trigger: opts.trigger, modelId: config.modelId, requestedBy: opts.requestedBy, filters: { ...opts.filters } };
  const runId = await startRun(ctx, run);
  let inputTokens = 0;
  let outputTokens = 0;
  let latencyMs = 0;
  const guardrail = emptyGuardrailStats();
  const stats = () => (hasGuardrailActivity(guardrail) ? { guardrail } : null);
  const fail = async (errorCode: string): Promise<InsightsOutcome> => {
    await finishRun(ctx, runId, run, { status: 'failed', inputTokens, outputTokens, latencyMs, errorCode, stats: stats() });
    return { runId, status: 'failed', errorCode, report: null };
  };
  try {
    const filters: ThreadFilters = { ...opts.filters };
    const { rows } = await loadRows(ctx, config);
    const aggregates = buildToolAggregates(rows, filters);
    if (aggregates.length === 0) return await fail('no_data');
    const dev = buildDevTracking(rows, filters, new Date(ctx.now()));
    const scoped = applyFilters(rows, { ...filters, findingsOnly: true });
    const prompt = buildInsightsPrompt(scoped, aggregates, dev);
    const allowed = { tools: prompt.tools, logins: prompt.logins };
    const maxTokens = effectiveMaxTokens(config.modelId, config.maxTokens, ERGO_INSIGHTS_MIN_TOKENS);
    for (const repair of [false, true]) {
      const system = repair ? prompt.system + REPAIR : prompt.system;
      let res;
      try {
        res = await bedrock.invokeModel({ modelId: config.modelId, system, ...(repair ? { instructions: REPAIR.trim() } : {}), user: prompt.user, maxTokens, reasoningEffort: 'low' });
      } catch (e) {
        if (isGuardrailBlocked(e)) {
          // No repair call and the blocked text is never parsed.
          if (e.direction === 'input') guardrail.blockedInput++;
          else guardrail.blockedOutput++;
          addPolicies(guardrail, e.policies);
          return await fail(errorCodeOf(e));
        }
        if (!isAiError(e)) throw e;
        return await fail(errorCodeOf(e));
      }
      if (res.guardrail?.masked) guardrail.masked++;
      inputTokens += res.inputTokens;
      outputTokens += res.outputTokens;
      latencyMs += res.latencyMs;
      const parsed = res.stopReason === 'max_tokens' ? null : parseInsightsOutput(res.text, allowed);
      if (parsed) {
        const report: InsightsReport = { ...parsed, metrics: aggregates };
        await finishRun(ctx, runId, run, { status: 'succeeded', inputTokens, outputTokens, latencyMs, report, stats: stats() });
        return { runId, status: 'succeeded', errorCode: null, report };
      }
    }
    return await fail('invalid_model_output');
  } catch (e) {
    await finishRun(ctx, runId, run, { status: 'failed', inputTokens, outputTokens, latencyMs, errorCode: 'internal_error' }).catch(() => undefined);
    throw e;
  }
}
