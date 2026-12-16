import { isPullRequestTool, matchTool } from '@findingtrail/domain';
import type { Ctx, Reply } from '../context';
import { reply } from '../context';
import { authorRulesOf, loadSyncConfig, type SyncEnv } from '../sync/config';
import { ok } from '../sync/db';
import { getPull, ingestComments } from '../sync/ingest';
import { inlineThreadId, prRow, type ApiInlineComment, type ApiIssueComment, type ApiPull } from '../sync/map';
import { syncPullRequestThreads } from '../sync/pullrequests';
import { applyResolution, refreshResolution, savePullRequests } from '../sync/resolution';
import { listInstallationIds, syncInstallationRepos } from './repos';
type Rec = Record<string, unknown>;
interface Payload {
  action?: string;
  repository?: { full_name?: string };
  installation?: { id?: unknown };
  comment?: ApiInlineComment & ApiIssueComment;
  issue?: { number?: number; pull_request?: unknown };
  pull_request?: ApiPull;
  thread?: { comments?: { id?: number }[] };
  sender?: { login?: string };
}
const ACCEPTED = reply(202, { ignored: true });
const HANDLED = reply(202, { handled: true });
async function webhookEnv(ctx: Ctx, repo: Rec): Promise<SyncEnv> {
  return { ...(await loadSyncConfig(ctx)), gh: ctx.installationClient(Number(repo.installation_id)), guard: () => undefined };
}
/** Soft-deletes a stored comment and recomputes the thread's first dev reply. */
async function markDeleted(ctx: Ctx, commentId: number): Promise<void> {
  const rows = (await ok(ctx.service.from('comments').select('*').eq('github_id', commentId))) ?? [];
  const row = rows[0];
  if (!row) return;
  await ok(ctx.service.from('comments').update({ deleted: true }).eq('github_id', commentId));
  const siblings = (await ok(ctx.service.from('comments').select('*').eq('thread_id', String(row.thread_id)))) ?? [];
  const firstDev = siblings
    .filter((c) => c.deleted !== true && Number(c.github_id) !== commentId && c.role === 'dev')
    .map((c) => String(c.created_at))
    .sort()[0];
  await ok(ctx.service.from('threads').update({ first_dev_reply_at: firstDev ?? null }).eq('id', String(row.thread_id)));
}
async function installationEvent(ctx: Ctx, p: Payload): Promise<Reply> {
  const id = Number(p.installation?.id);
  if (!Number.isSafeInteger(id)) return reply(400, { error: 'invalid_request' });
  if (p.action === 'deleted') {
    await ok(ctx.service.from('repos').update({ access_state: 'no_access' }).eq('installation_id', id));
    return HANDLED;
  }
  if (!(await listInstallationIds(ctx)).includes(id)) return ACCEPTED;
  await syncInstallationRepos(ctx, id);
  return HANDLED;
}
/** Handles an already signature-checked delivery. Duplicate delivery ids are no-ops. */
export async function handleWebhook(ctx: Ctx, event: string | undefined, deliveryId: string | undefined, raw: Buffer): Promise<Reply> {
  if (!deliveryId) return reply(400, { error: 'invalid_request' });
  const seen = (await ok(ctx.service.from('webhook_deliveries').select('delivery_id').eq('delivery_id', deliveryId))) ?? [];
  if (seen.length) return reply(200, { duplicate: true });
  let p: Payload;
  try {
    p = JSON.parse(raw.toString('utf8')) as Payload;
  } catch {
    return reply(400, { error: 'invalid_request' });
  }
  const res = await dispatch(ctx, event, p);
  if (res.statusCode < 400) {
    await ok(ctx.service.from('webhook_deliveries').insert({ delivery_id: deliveryId, received_at: new Date(ctx.now()).toISOString(), event: event ?? null }));
  }
  return res;
}
async function dispatch(ctx: Ctx, event: string | undefined, p: Payload): Promise<Reply> {
  if (event === 'installation' || event === 'installation_repositories') return installationEvent(ctx, p);
  const known = ['pull_request_review_comment', 'issue_comment', 'pull_request', 'pull_request_review_thread'];
  if (!event || !known.includes(event)) return ACCEPTED;
  const name = p.repository?.full_name;
  if (!name) return reply(400, { error: 'invalid_request' });
  const row = ((await ok(ctx.service.from('repos').select('*').eq('full_name', name))) ?? [])[0];
  if (!row || row.source !== 'github' || row.included !== true) return ACCEPTED;
  const env = await webhookEnv(ctx, row);
  if (event === 'pull_request_review_comment' || event === 'issue_comment') {
    const c = p.comment;
    if (!c || (event === 'issue_comment' && !p.issue?.pull_request)) return ACCEPTED;
    if (p.action === 'deleted') {
      await markDeleted(ctx, c.id);
      return HANDLED;
    }
    if (p.action !== 'created' && p.action !== 'edited') return ACCEPTED;
    const pulls = event === 'pull_request_review_comment' && p.pull_request ? new Map([[p.pull_request.number, p.pull_request]]) : undefined;
    const ing = await ingestComments(
      ctx,
      name,
      event === 'pull_request_review_comment' ? { inline: [c], issue: [], pulls } : { inline: [], issue: [c], pulls },
      env,
    );
    await refreshResolution(ctx, env, name, ing.prs.keys());
    await savePullRequests(ctx, name, ing.prs);
    // A PR with a pull_request thread (AWS Continuum) takes the new comment into that thread.
    const prNumber = p.pull_request?.number ?? p.issue?.number;
    if (typeof prNumber === 'number') {
      const stored = (await ok(ctx.service.from('threads').select('*').eq('repo', name).eq('pr_number', prNumber))) ?? [];
      if (stored.some((t) => t.kind === 'pull_request')) {
        const pull = p.pull_request ?? (await getPull(env, name, prNumber));
        if (pull) await syncPullRequestThreads(ctx, env, name, [pull]);
      }
    }
    return HANDLED;
  }
  if (event === 'pull_request') {
    const pr = p.pull_request;
    if (!pr) return reply(400, { error: 'invalid_request' });
    const tool = matchTool(pr.user?.login ?? '', env.tools, pr.user?.type ?? 'User');
    if (tool && isPullRequestTool(tool.id)) {
      await syncPullRequestThreads(ctx, env, name, [pr]);
      return HANDLED;
    }
    const threads = (await ok(ctx.service.from('threads').select('*').eq('repo', name).eq('pr_number', pr.number))) ?? [];
    if (!threads.length) return ACCEPTED;
    await savePullRequests(ctx, name, new Map([[pr.number, prRow(name, pr)]]));
    return HANDLED;
  }
  // pull_request_review_thread
  const rootId = p.thread?.comments?.[0]?.id;
  const pr = p.pull_request;
  if (typeof rootId !== 'number' || !pr || (p.action !== 'resolved' && p.action !== 'unresolved')) return ACCEPTED;
  const tid = inlineThreadId(name, pr.number, rootId);
  const thread = ((await ok(ctx.service.from('threads').select('*').eq('id', tid))) ?? [])[0];
  if (!thread) return ACCEPTED;
  const by = p.sender?.login ?? null;
  await applyResolution(ctx, thread, { resolved: p.action === 'resolved', outdated: thread.outdated === true, resolvedBy: by }, env.tools, authorRulesOf(env));
  await savePullRequests(ctx, name, new Map([[pr.number, prRow(name, pr)]]));
  return HANDLED;
}
