import type { Ctx, Reply } from '../context';
import { reply } from '../context';
import { buildTestMessage } from '../notify/message';
import { postToSlack } from '../notify/slack';
import { parseSlackWebhookUrl } from '../notify/validate';
import { ok } from '../sync/db';
type Rec = Record<string, unknown>;
const connectedAt = async (ctx: Ctx): Promise<string | null> => {
  const row = ((await ok(ctx.service.from('app_config').select('slack_connected_at').eq('id', 'singleton'))) ?? [])[0];
  return typeof row?.slack_connected_at === 'string' ? row.slack_connected_at : null;
};
/** Only the last 4 characters of the token part leave the function; the URL itself never does. */
const last4 = (url: string): string => url.slice(-4);
/** GET /slack/status (admin or auditor). `{ configured, last4, connectedAt }`; never the URL. */
export async function slackStatus(ctx: Ctx): Promise<Reply> {
  const stored = ctx.slackWebhook ? parseSlackWebhookUrl(await ctx.slackWebhook.get()) : null;
  return reply(200, { configured: stored !== null, last4: stored ? last4(stored) : null, connectedAt: stored ? await connectedAt(ctx) : null });
}
/** POST /slack/connect (admin) `{ url }`. Validates, stores in SSM and records the time. Keeps the switch as it is. */
export async function slackConnect(ctx: Ctx, input: Rec): Promise<Reply> {
  if (!ctx.slackWebhook) return reply(503, { error: 'slack_not_configured' });
  const url = parseSlackWebhookUrl(input.url);
  if (!url) return reply(400, { error: 'invalid_webhook_url' });
  await ctx.slackWebhook.put(url);
  const at = new Date(ctx.now()).toISOString();
  await ok(ctx.service.from('app_config').update({ slack_connected_at: at }).eq('id', 'singleton'));
  return reply(200, { configured: true, last4: last4(url), connectedAt: at });
}
/** POST /slack/test (admin). Sends one fixed message, no data, to the stored webhook. */
export async function slackTest(ctx: Ctx): Promise<Reply> {
  if (!ctx.slackWebhook) return reply(503, { error: 'slack_not_configured' });
  const url = parseSlackWebhookUrl(await ctx.slackWebhook.get());
  if (!url) return reply(412, { error: 'slack_not_connected' });
  const res = await postToSlack(url, buildTestMessage(), ctx.fetch);
  if (!res.ok) {
    ctx.log(res.code === 'network' ? { event: 'slack_failed', code: 'network' } : { event: 'slack_failed', status: res.status });
    return reply(502, { error: 'slack_failed' });
  }
  return reply(200, { ok: true });
}
/** POST /slack/disconnect (admin). Switches notifications off, then deletes the stored webhook. */
export async function slackDisconnect(ctx: Ctx): Promise<Reply> {
  if (!ctx.slackWebhook) return reply(503, { error: 'slack_not_configured' });
  await ok(ctx.service.from('app_config').update({ slack_enabled: false, slack_connected_at: null }).eq('id', 'singleton'));
  await ctx.slackWebhook.remove();
  return reply(200, { configured: false });
}
