import {
  applyFilters,
  buildDevTracking,
  buildInsightsPrompt,
  falsePositiveCost,
  addPolicies,
  buildToolAggregates,
  effectiveMaxTokens,
  emptyGuardrailStats,
  hasGuardrailActivity,
  ERGO_INSIGHTS_MIN_TOKENS,
  parseInsightsOutput,
  type GuardrailPolicy,
  type InsightsReport,
  type InsightsSample,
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
/** Upper bound on ApplyGuardrail checks spent isolating refused samples in one run. */
export const MAX_SAMPLE_CHECKS = 40;
/** Samples per ApplyGuardrail check when the search starts. */
const SCREEN_GROUP = 8;
/** No further model call starts with less than this left before the Lambda deadline (a 32K-token report takes ~80 s). */
export const INSIGHTS_CALL_MARGIN_MS = 100_000;
interface BlockedSample {
  thread: string;
  direction: 'input';
  policies: GuardrailPolicy[];
}
/**
 * Splits the samples in halves until each refused one is alone, using ApplyGuardrail (no model call).
 * Returns the refused samples, or null when the checks fail or run out (the caller then sends no samples).
 */
async function findRefused(check: (text: string) => Promise<GuardrailPolicy[] | null>, samples: InsightsSample[]): Promise<BlockedSample[] | null> {
  const refused: BlockedSample[] = [];
  // Start from small groups: one call with every sample may exceed what ApplyGuardrail accepts.
  const stack: InsightsSample[][] = [];
  for (let i = 0; i < samples.length; i += SCREEN_GROUP) stack.unshift(samples.slice(i, i + SCREEN_GROUP));
  let checks = 0;
  try {
    while (stack.length > 0) {
      const group = stack.pop()!;
      if (++checks > MAX_SAMPLE_CHECKS) return null;
      const policies = await check(`[${group.map((s) => s.text).join(',')}]`);
      if (!policies) continue;
      if (group.length === 1) {
        refused.push({ thread: group[0].id, direction: 'input', policies: [...policies] });
        continue;
      }
      const mid = Math.ceil(group.length / 2);
      stack.push(group.slice(mid), group.slice(0, mid));
    }
  } catch {
    return null;
  }
  return refused;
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
  let blocked: BlockedSample[] = [];
  let samplesLeftOut: 'none' | 'refused' | 'all' = 'none';
  const stats = () =>
    hasGuardrailActivity(guardrail) ? { guardrail, ...(blocked.length > 0 ? { blocked } : {}), ...(samplesLeftOut !== 'none' ? { samplesLeftOut } : {}) } : null;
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
    const cost = falsePositiveCost(rows, config.cost, filters);
    const scoped = applyFilters(rows, { ...filters, findingsOnly: true });
    let prompt = buildInsightsPrompt(scoped, aggregates, dev, { cost });
    const allowed = { tools: prompt.tools, logins: prompt.logins };
    const maxTokens = effectiveMaxTokens(config.modelId, config.maxTokens, ERGO_INSIGHTS_MIN_TOKENS);
    // On a blocked input: first leave out the comment samples the guardrail refuses, then, if it still blocks,
    // send the aggregate numbers only. At most two model calls on top of the first one and the repair.
    let stage: 'full' | 'refused' | 'aggregates' = 'full';
    let repair = false;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt > 0 && opts.deadline - ctx.now() < INSIGHTS_CALL_MARGIN_MS) return await fail('time_budget');
      const system = repair ? prompt.system + REPAIR : prompt.system;
      let res;
      try {
        res = await bedrock.invokeModel({ modelId: config.modelId, system, ...(repair ? { instructions: REPAIR.trim() } : {}), user: prompt.user, maxTokens, reasoningEffort: 'low' });
      } catch (e) {
        if (isGuardrailBlocked(e)) {
          // The blocked text is never parsed and never stored.
          if (e.direction === 'input' && stage !== 'aggregates' && prompt.samples.length > 0) {
            const refused = stage === 'full' && bedrock.checkInput ? await findRefused(bedrock.checkInput, prompt.samples) : null;
            if (refused && refused.length > 0) {
              stage = 'refused';
              blocked = refused;
              samplesLeftOut = 'refused';
              guardrail.blockedInput += refused.length;
              for (const r of refused) addPolicies(guardrail, r.policies);
              prompt = buildInsightsPrompt(scoped, aggregates, dev, { cost, exclude: new Set(refused.map((r) => r.thread)) });
            } else {
              // The samples could not be screened one by one, or the prompt still blocks: aggregate numbers only.
              stage = 'aggregates';
              samplesLeftOut = 'all';
              guardrail.blockedInput++;
              addPolicies(guardrail, e.policies);
              prompt = buildInsightsPrompt(scoped, aggregates, dev, { cost, samplesPerTool: 0 });
            }
            continue;
          }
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
      // One repair call only.
      if (repair) break;
      repair = true;
    }
    return await fail('invalid_model_output');
  } catch (e) {
    await finishRun(ctx, runId, run, { status: 'failed', inputTokens, outputTokens, latencyMs, errorCode: 'internal_error' }).catch(() => undefined);
    throw e;
  }
}
