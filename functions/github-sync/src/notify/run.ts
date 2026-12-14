import type { Ctx } from '../context';
import { evaluateRules, loadSlackConfig, recordSent } from './evaluate';
import { buildFindingMessage, buildSummaryMessage, type FindingItem, type SlackMessage } from './message';
import { postToSlack, type PostResult } from './slack';
import { parseSlackWebhookUrl } from './validate';
/** Messages per run; the rest is summarized in one extra message. */
export const MAX_MESSAGES_PER_RUN = 10;
const MIN_REMAINING_MS = 20_000;
const SPACING_MS = 1100;
const MAX_RETRY_AFTER_SEC = 10;
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** The message is already out, so a failed dedupe write is retried once before the run gives up. */
async function recordSentRetry(ctx: Ctx, items: FindingItem[], outcome: 'sent' | 'summarized'): Promise<void> {
  try {
    await recordSent(ctx, items, outcome);
  } catch {
    await recordSent(ctx, items, outcome);
  }
}
/**
 * Sends the Slack notifications that became due, at the end of a scheduled reconcile or a backfill. Never throws:
 * a Slack or database failure is logged by code only and the sync reply stays as it was.
 */
export async function notifyAfterSync(ctx: Ctx, deadline: number): Promise<void> {
  if (!ctx.slackWebhook) return;
  try {
    if (deadline - ctx.now() < MIN_REMAINING_MS) {
      ctx.log({ event: 'slack_notify_skipped', reason: 'time_budget' });
      return;
    }
    const cfg = await loadSlackConfig(ctx);
    if (!cfg?.enabled) return;
    const url = parseSlackWebhookUrl(await ctx.slackWebhook.get());
    if (!url) {
      ctx.log({ event: 'slack_notify_skipped', reason: 'no_webhook' });
      return;
    }
    const { candidates, timedOut } = await evaluateRules(ctx, cfg, deadline);
    if (timedOut) ctx.log({ event: 'slack_notify_skipped', reason: 'time_budget' });
    if (!candidates.length) return;
    const sleep = ctx.sleep ?? realSleep;
    const send = ctx.fetch;
    let first = true;
    const post = async (message: SlackMessage): Promise<PostResult> => {
      if (!first) await sleep(SPACING_MS);
      first = false;
      let res = await postToSlack(url, message, send);
      if (!res.ok && res.status === 429 && res.retryAfterSec !== undefined && res.retryAfterSec <= MAX_RETRY_AFTER_SEC) {
        await sleep(res.retryAfterSec * 1000);
        res = await postToSlack(url, message, send);
      }
      return res;
    };
    const fail = (res: PostResult & { ok: false }) => ctx.log(res.code === 'network' ? { event: 'slack_failed', code: 'network' } : { event: 'slack_failed', status: res.status });
    const head = candidates.slice(0, MAX_MESSAGES_PER_RUN);
    const overflow = candidates.slice(MAX_MESSAGES_PER_RUN);
    let sentCount = 0;
    for (const c of head) {
      if (deadline - ctx.now() < 5000) break;
      const res = await post(buildFindingMessage(c.item, ctx.appUrl));
      if (!res.ok) return fail(res);
      await recordSentRetry(ctx, [c.item], 'sent');
      sentCount++;
    }
    if (sentCount === head.length && overflow.length) {
      const res = await post(buildSummaryMessage(overflow.length, ctx.appUrl));
      if (!res.ok) return fail(res);
      await recordSentRetry(ctx, overflow.map((c) => c.item), 'summarized');
    }
    ctx.log({ event: 'slack_notified', sent: sentCount, summarized: sentCount === head.length ? overflow.length : 0 });
  } catch (e) {
    ctx.log({ event: 'slack_notify_failed', code: e instanceof Error ? e.message.split(' ')[0] : 'unknown' });
  }
}
