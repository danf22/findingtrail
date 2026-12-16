import { authorRules, classifyAuthor, toResolverKind, withGitlabAccounts, type AuthorRules, type ToolConfig } from '@findingtrail/domain';
import type { Ctx, Reply } from '../context';
import { reply } from '../context';
import { loadSyncConfig, type SyncConfig } from '../sync/config';
import { listAll, ok, upsertBatches } from '../sync/db';
type Rec = Record<string, unknown>;
const PAGE = 200;
const GUARD_MS = 15_000;
const PHASES = ['comments', 'threads', 'classifications'] as const;
type Phase = (typeof PHASES)[number];
export interface RoleInput {
  /** Resume point from a previous `partial` answer. */
  next?: unknown;
}
interface Cursor {
  phase: Phase;
  /** Key of the last row done in the phase (comment github_id, thread id or thread id of the classification); absent at the start. */
  after?: string | number;
}
const isCursor = (v: unknown): v is Cursor => {
  if (typeof v !== 'object' || v === null) return false;
  const c = v as Cursor;
  if (!(PHASES as readonly string[]).includes(c.phase)) return false;
  if (c.after === undefined) return true;
  return c.phase === 'comments' ? Number.isSafeInteger(c.after) : typeof c.after === 'string';
};
const sameInstant = (a: unknown, b: string | null): boolean => (a == null || b === null ? (a ?? null) === b : Date.parse(String(a)) === Date.parse(b));
/**
 * Applies the current author rules to stored data, after an admin changed "Accounts that are not developers" or the
 * GitLab scanner accounts, or after deploying new GitLab bot patterns. Three phases, each paged by key:
 * 1. `comments`: recomputes `comments.role` from the author (stored scanner roles stay; a stored `dev` becomes
 *    `other_bot` for a reserved GitLab name or a listed login; a GitHub `other_bot` without `[bot]` that is not listed
 *    goes back to `dev`; GitLab `other_bot` rows are not demoted because the bot flag is not stored).
 * 2. `threads`: recomputes `first_dev_reply_at` from the non-deleted `dev` comments and moves `resolved_by_kind`
 *    from `person` to `aikido` for a resolver that is a bot or listed.
 * 3. `classifications`: deletes AI labels (`source = 'ai'`) of threads left without a developer reply. Admin
 *    corrections (`source = 'admin'`) are never touched.
 * Idempotent: a second run reports `changed: 0` and `removed: 0`. Admins call it from the browser at `POST /rerole`
 * ("Apply to stored comments" in the Admin page; the handler checks the admin role). It can also be invoked directly (IAM):
 *
 *   aws lambda invoke --function-name <function> --payload '{"source":"findingtrail.admin","task":"rerole","input":{}}' --cli-binary-format raw-in-base64-out out.json
 *
 * When the answer has `"status":"partial"`, repeat with `"input":{"next":<next from the answer>}` until `status` is `ok`.
 */
export async function reroleComments(ctx: Ctx, input: RoleInput, deadline: number): Promise<Reply> {
  if (input.next !== undefined && !isCursor(input.next)) return reply(400, { error: 'invalid_request' });
  const guard = () => {
    if (ctx.now() > deadline - GUARD_MS) throw new Error('time_budget');
  };
  const cfg: SyncConfig = await loadSyncConfig(ctx);
  const gitlabRepos = new Set((await listAll(ctx.service, 'repos', ['full_name'])).filter((r) => r.source === 'gitlab').map((r) => String(r.full_name)));
  const gitlabTools = withGitlabAccounts(cfg.tools, cfg.gitlabAccounts);
  const gitlabRules = authorRules(cfg.nonDevelopers, true);
  const githubRules = authorRules(cfg.nonDevelopers, false);
  const listed = new Set(cfg.nonDevelopers.map((u) => u.toLowerCase()));
  const setupOf = (repo: string): { gitlab: boolean; tools: ToolConfig[]; rules: AuthorRules } =>
    gitlabRepos.has(repo) ? { gitlab: true, tools: gitlabTools, rules: gitlabRules } : { gitlab: false, tools: cfg.tools, rules: githubRules };
  const repoOf = (threadId: string) => threadId.slice(0, Math.max(0, threadId.indexOf('#')));
  const stats = { checked: 0, changed: 0, removed: 0 };
  let cursor: Cursor = isCursor(input.next) ? input.next : { phase: 'comments' };
  let pending: Rec[] = [];
  let pendingTable: 'comments' | 'threads' = 'comments';
  const flush = async () => {
    if (pending.length) await upsertBatches(ctx.service, pendingTable, pending, pendingTable === 'comments' ? 'github_id' : 'id');
    stats.changed += pending.length;
    pending = [];
  };
  const page = async (table: string, key: string, after: string | number | undefined, extra?: [string, string]): Promise<Rec[]> => {
    let q = ctx.service.from(table).select('*');
    if (extra) q = q.eq(extra[0], extra[1]);
    if (after !== undefined) q = q.gt(key, after);
    return (await ok(q.order(key).limit(PAGE))) ?? [];
  };
  try {
    for (let pi = PHASES.indexOf(cursor.phase); pi < PHASES.length; pi++) {
      const phase = PHASES[pi]!;
      if (phase !== cursor.phase) cursor = { phase };
      for (;;) {
        guard();
        pending = [];
        if (phase === 'comments') {
          pendingTable = 'comments';
          const rows = await page('comments', 'github_id', cursor.after);
          for (const c of rows) {
            guard();
            stats.checked++;
            const stored = String(c.role);
            if (stored !== 'aikido') {
              const author = String(c.author ?? '');
              const s = setupOf(repoOf(String(c.thread_id)));
              let role: string = classifyAuthor(author, stored === 'other_bot' ? 'Bot' : 'User', s.tools, s.rules);
              if (role === 'other_bot' && stored === 'other_bot' && !s.gitlab && !author.toLowerCase().endsWith('[bot]') && !listed.has(author.toLowerCase())) role = 'dev';
              if (role !== stored) pending.push({ ...c, role });
            }
            cursor = { phase, after: Number(c.github_id) };
          }
          await flush();
          if (rows.length < PAGE) break;
        } else if (phase === 'threads') {
          pendingTable = 'threads';
          const rows = await page('threads', 'id', cursor.after);
          for (const t of rows) {
            guard();
            stats.checked++;
            const s = setupOf(String(t.repo));
            const comments = (await ok(ctx.service.from('comments').select('*').eq('thread_id', String(t.id)))) ?? [];
            const first =
              comments
                .filter((c) => c.deleted !== true && c.role === 'dev')
                .map((c) => String(c.created_at))
                .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
            const change: Rec = {};
            if (!sameInstant(t.first_dev_reply_at, first)) change.first_dev_reply_at = first;
            // Only person -> aikido: a stored 'aikido' is kept because the type of the resolver account is not stored.
            if (t.resolved_by_kind === 'person' && typeof t.resolved_by === 'string' && toResolverKind(classifyAuthor(t.resolved_by, 'User', s.tools, s.rules)) === 'aikido') {
              change.resolved_by_kind = 'aikido';
            }
            if (Object.keys(change).length) pending.push({ ...t, ...change });
            cursor = { phase, after: String(t.id) };
          }
          await flush();
          if (rows.length < PAGE) break;
        } else {
          const rows = await page('reply_classifications', 'thread_id', cursor.after, ['source', 'ai']);
          for (const r of rows) {
            guard();
            stats.checked++;
            const id = String(r.thread_id);
            const thread = ((await ok(ctx.service.from('threads').select('*').eq('id', id))) ?? [])[0];
            if (thread && thread.first_dev_reply_at == null) {
              await ok(ctx.service.from('reply_classifications').delete().eq('thread_id', id).eq('source', 'ai'));
              stats.removed++;
            }
            cursor = { phase, after: id };
          }
          if (rows.length < PAGE) break;
        }
      }
    }
  } catch (e) {
    const timeBudget = e instanceof Error && e.message === 'time_budget';
    // Any other failure becomes a resumable answer too: the work done so far is saved and the caller continues from the cursor.
    const code = timeBudget ? null : e instanceof Error ? e.message.split(' ')[0] : 'unknown';
    await flush();
    ctx.log({ event: 'rerole_partial', ...stats, next: cursor, ...(code ? { code } : {}) });
    return reply(200, { status: 'partial', ...stats, next: cursor, ...(code ? { error: code } : {}) });
  }
  ctx.log({ event: 'rerole_done', ...stats });
  return reply(200, { status: 'ok', ...stats, next: null });
}
