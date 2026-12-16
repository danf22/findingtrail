import { createHash } from 'node:crypto';
import {
  buildClassifyPrompt,
  addPolicies,
  devReplyText,
  hasClassifiableReply,
  effectiveMaxTokens,
  emptyGuardrailStats,
  hasGuardrailActivity,
  parseClassificationOutput,
  type GuardrailStats,
  type ThreadRow,
} from '@findingtrail/domain';
import type { Ctx } from '../context';
import { ok, upsertBatches } from '../sync/db';
import { isAiError, isGuardrailBlocked, type BedrockInvoker } from './bedrock';
import { loadConfig, loadRows } from './load';
import { errorCodeOf, finishRun, startRun, type RunStatus } from './runs';
export const CLASSIFY_BATCH = 15;
export const CLASSIFY_CAP = 150;
/** How many recent classify runs tell which threads were skipped or blocked and should go last. */
export const RECENT_RUNS = 5;
/** Cap on skipped thread ids kept per run (blocked ones are listed separately). */
export const MAX_SKIPPED_KEPT = 200;
/** Stop starting new batches when less than this is left before the Lambda deadline. */
export const DEADLINE_MARGIN_MS = 60_000;
const CLASSIFY_MAX_TOKENS = 2000;
export interface ClassifyOutcome {
  runId: string;
  status: Exclude<RunStatus, 'running'>;
  errorCode: string | null;
  stats: { classified: number; skipped: number; remaining: number; guardrail?: GuardrailStats; blocked?: BlockedThread[]; skippedIds?: string[] };
}
/** A thread the guardrail refused on its own: ids and policy names only, never text. */
export interface BlockedThread {
  thread: string;
  direction: 'input' | 'output';
  policies: string[];
}
/** Cap on blocked threads kept per run, so the stats row stays small. */
export const MAX_BLOCKED_KEPT = 50;
export interface RunOptions {
  trigger: 'manual' | 'schedule';
  requestedBy: string | null;
  deadline: number;
}
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
/** Thread ids that the last few classify runs skipped or the guardrail blocked (never text). */
async function recentlyUnclassifiable(ctx: Ctx, currentRunId: string): Promise<Set<string>> {
  const runs = (await ok(ctx.service.from('ai_runs').select('*').eq('kind', 'classify').order('created_at', { ascending: false }).limit(RECENT_RUNS + 1))) ?? [];
  const ids = new Set<string>();
  for (const r of runs.filter((x) => x.id !== currentRunId).slice(0, RECENT_RUNS)) {
    const stats = (r.stats ?? {}) as { blocked?: unknown; skippedIds?: unknown };
    if (Array.isArray(stats.blocked)) for (const b of stats.blocked) if (typeof (b as { thread?: unknown })?.thread === 'string') ids.add((b as { thread: string }).thread);
    if (Array.isArray(stats.skippedIds)) for (const id of stats.skippedIds) if (typeof id === 'string') ids.add(id);
  }
  return ids;
}
/**
 * Labels the developer replies of threads that have none yet, or whose replies changed since the AI last looked.
 * Rows an admin corrected (`source='admin'`) are never touched.
 */
export async function runClassify(ctx: Ctx, bedrock: BedrockInvoker, opts: RunOptions): Promise<ClassifyOutcome> {
  const config = await loadConfig(ctx);
  const run = { kind: 'classify' as const, trigger: opts.trigger, modelId: config.modelId, requestedBy: opts.requestedBy };
  const runId = await startRun(ctx, run);
  let inputTokens = 0;
  let outputTokens = 0;
  let latencyMs = 0;
  const stats: ClassifyOutcome['stats'] = { classified: 0, skipped: 0, remaining: 0 };
  const guardrail = emptyGuardrailStats();
  const blocked: BlockedThread[] = [];
  /** Every thread skipped in this run (blocked ones included); the stats keep a capped subset. */
  const skippedAll: string[] = [];
  try {
    const { rows, stored } = await loadRows(ctx, config);
    const candidates: { row: ThreadRow; hash: string }[] = [];
    for (const row of rows) {
      if (!hasClassifiableReply(row)) continue;
      const hash = sha256(devReplyText(row));
      const prev = stored.get(row.thread.id);
      if (!prev || (prev.hash !== hash && prev.source !== 'admin')) candidates.push({ row, hash });
    }
    // Threads skipped or blocked in recent runs go last, so ones that can never be classified do not use up the cap
    // and starve the rest. Each group keeps the newest-first order.
    const recent = await recentlyUnclassifiable(ctx, runId);
    const ordered = [...candidates.filter((c) => !recent.has(c.row.thread.id)), ...candidates.filter((c) => recent.has(c.row.thread.id))];
    const work = ordered.slice(0, CLASSIFY_CAP);
    const hashes = new Map(work.map((c) => [c.row.thread.id, c.hash]));
    const maxTokens = effectiveMaxTokens(config.modelId, Math.min(config.maxTokens, CLASSIFY_MAX_TOKENS));
    let done = 0;
    let errorCode: string | null = null;
    // Halves of a blocked batch, retried before new work so one flagged thread does not cost the whole batch.
    const retry: ThreadRow[][] = [];
    while (retry.length > 0 || done < work.length) {
      if (opts.deadline - ctx.now() < DEADLINE_MARGIN_MS) break;
      const fromRetry = retry.length > 0;
      const batch = fromRetry ? retry.pop()! : work.slice(done, done + CLASSIFY_BATCH).map((c) => c.row);
      const prompt = buildClassifyPrompt(batch);
      if (prompt.ids.length === 0) {
        // A single thread larger than the prompt cap: skip it so the run cannot stall.
        stats.skipped++;
        skippedAll.push(batch[0].thread.id);
        if (!fromRetry) done++;
        else if (batch.length > 1) retry.push(batch.slice(1));
        continue;
      }
      const sentIds = new Set(prompt.ids);
      const sent = batch.filter((r) => sentIds.has(r.thread.id));
      if (fromRetry) {
        const rest = batch.filter((r) => !sentIds.has(r.thread.id));
        if (rest.length > 0) retry.push(rest);
      } else {
        done += prompt.ids.length;
      }
      let res;
      try {
        res = await bedrock.invokeModel({ modelId: config.modelId, system: prompt.system, user: prompt.user, maxTokens, reasoningEffort: 'low' });
      } catch (e) {
        if (isGuardrailBlocked(e)) {
          if (sent.length > 1) {
            // Split and retry: the clean half is classified, the flagged half is split again.
            const mid = Math.ceil(sent.length / 2);
            retry.push(sent.slice(mid), sent.slice(0, mid));
            continue;
          }
          // One thread the guardrail refuses: skipped, not parsed, looked at again on the next run.
          // The block counts are per refused thread, not per split request.
          if (e.direction === 'input') guardrail.blockedInput++;
          else guardrail.blockedOutput++;
          addPolicies(guardrail, e.policies);
          if (blocked.length < MAX_BLOCKED_KEPT) {
            blocked.push({ thread: sent[0].thread.id, direction: e.direction, policies: e.policies.length > 0 ? [...e.policies] : ['unknown'] });
          }
          stats.skipped++;
          skippedAll.push(sent[0].thread.id);
          errorCode ??= errorCodeOf(e);
          continue;
        }
        if (!isAiError(e)) throw e;
        errorCode = errorCodeOf(e);
        break;
      }
      if (res.guardrail?.masked) guardrail.masked++;
      inputTokens += res.inputTokens;
      outputTokens += res.outputTokens;
      latencyMs += res.latencyMs;
      const parsed = res.stopReason === 'max_tokens' ? new Map() : parseClassificationOutput(res.text, prompt.ids);
      const at = new Date(ctx.now()).toISOString();
      // Re-read corrections right before writing: an admin may have corrected a thread while the model was running.
      const admins = new Set(((await ok(ctx.service.from('reply_classifications').select('thread_id').eq('source', 'admin'))) ?? []).map((r) => r.thread_id));
      const upserts = [...parsed].filter(([id]) => !admins.has(id)).map(([id, v]) => ({
        thread_id: id,
        label: v.label,
        confidence: v.confidence,
        source: 'ai',
        ai_label: v.label,
        model_id: config.modelId,
        input_hash: hashes.get(id) ?? null,
        classified_at: at,
      }));
      await upsertBatches(ctx.service, 'reply_classifications', upserts, 'thread_id');
      stats.classified += upserts.length;
      stats.skipped += prompt.ids.length - upserts.length;
      const written = new Set(upserts.map((u) => u.thread_id));
      for (const id of prompt.ids) if (!written.has(id)) skippedAll.push(id);
    }
    if (hasGuardrailActivity(guardrail)) stats.guardrail = guardrail;
    if (blocked.length > 0) stats.blocked = blocked;
    const listed = new Set(blocked.map((b) => b.thread));
    const skippedIds = [...new Set(skippedAll)].filter((id) => !listed.has(id)).slice(0, MAX_SKIPPED_KEPT);
    if (skippedIds.length > 0) stats.skippedIds = skippedIds;
    stats.remaining = candidates.length - stats.classified - stats.skipped;
    // Threads the guardrail refuses on their own are an expected outcome, not unfinished work: when they are the
    // only problem and nothing is left, the run succeeded and the stats still carry the blocked counts.
    // This also covers a run where only previously refused threads were left (nothing classified).
    if (errorCode === 'guardrail_intervened' && stats.remaining === 0) errorCode = null;
    const status = errorCode && stats.classified === 0 ? 'failed' : stats.remaining > 0 || errorCode ? 'partial' : 'succeeded';
    await finishRun(ctx, runId, run, { status, inputTokens, outputTokens, latencyMs, errorCode, stats });
    return { runId, status, errorCode, stats };
  } catch (e) {
    await finishRun(ctx, runId, run, { status: 'failed', inputTokens, outputTokens, latencyMs, errorCode: 'internal_error', stats }).catch(() => undefined);
    throw e;
  }
}
