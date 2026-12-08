import type { Ctx, Reply } from '../context';
import { reply } from '../context';
import { runSync } from '../sync/repo';
/** POST /sync/backfill (admin). Optional `repos` (full names) and `includeArchived`. Stops with `partial` near the Lambda deadline. */
export async function syncBackfill(ctx: Ctx, input: { repos?: unknown; includeArchived?: unknown }, deadline: number): Promise<Reply> {
  const { repos, includeArchived } = input;
  if (repos !== undefined && !(Array.isArray(repos) && repos.every((r) => typeof r === 'string'))) return reply(400, { error: 'invalid_request' });
  if (includeArchived !== undefined && typeof includeArchived !== 'boolean') return reply(400, { error: 'invalid_request' });
  const result = await runSync(ctx, { type: 'backfill', repos: repos as string[] | undefined, includeArchived: includeArchived as boolean | undefined, deadline });
  return reply(200, result);
}
/** Scheduled reconcile: incremental sync of every included repo from its cursor. */
export async function syncReconcile(ctx: Ctx, deadline: number): Promise<Reply> {
  return reply(200, await runSync(ctx, { type: 'reconcile', deadline }));
}
