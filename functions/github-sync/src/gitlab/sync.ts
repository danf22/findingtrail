import { randomUUID } from 'node:crypto';
import { withGitlabAccounts } from '@findingtrail/domain';
import type { Ctx } from '../context';
import { GithubError, type GithubClient } from '../github/client';
import { authorRulesOf, type SyncConfig, type SyncEnv } from '../sync/config';
import { ok } from '../sync/db';
import { ingestComments } from '../sync/ingest';
import type { RepoOutcome, RunOptions } from '../sync/repo';
import { applyResolution, savePullRequests } from '../sync/resolution';
import { GitlabError, type GitlabClient } from './client';
import { discussionStates, discussionsToComments, mergeRequestToPull, type GlDiscussion, type GlMergeRequest } from './map';

type Rec = Record<string, unknown>;
const GUARD_MS = 10_000;
/** Merge requests read per page; each one then costs one or more discussion requests. */
const MR_PAGE = 50;
const MAX_DISCUSSION_PAGES = 20;
/** Merge requests stored between two saved cursors inside a page. */
export const CHECKPOINT_MRS = 5;

/**
 * True only when GitLab reports exactly zero user notes for the merge request. user_notes_count excludes system
 * notes and includes bot and scanner notes (and internal notes, so it can only over-fetch). Anything else (missing,
 * null, string, float, NaN, negative) is not trusted and the discussions are fetched as before.
 */
export function hasNoUserNotes(mr: GlMergeRequest): boolean {
  const n = mr.user_notes_count;
  return typeof n === 'number' && Number.isInteger(n) && n === 0;
}

/** The ingest and Dependabot paths call GitHub only for PRs and roots they lack; GitLab passes both in. */
const noGithub: GithubClient = {
  request: async () => {
    throw new GithubError('not_github', 404);
  },
  paginate: async () => {
    throw new GithubError('not_github', 404);
  },
  paginateChunk: async () => {
    throw new GithubError('not_github', 404);
  },
  graphql: async () => {
    throw new GithubError('not_github', 404);
  },
};

/** True when GitLab answers 404 for the project itself, so one missing merge request never hides a project. */
async function projectGone(gl: GitlabClient, projectId: number): Promise<boolean> {
  try {
    await gl.get(`/projects/${projectId}`);
    return false;
  } catch (e) {
    return e instanceof GitlabError && e.code === 'gitlab_not_found';
  }
}
const errorInfo = (e: unknown): { code: string; message: string } =>
  e instanceof GitlabError || e instanceof GithubError
    ? { code: e.code, message: e.code }
    : e instanceof Error && (e.message === 'db_error' || e.message === 'time_budget')
      ? { code: e.message, message: e.message }
      : { code: 'sync_failed', message: 'unexpected error' };

/**
 * Syncs one GitLab project: merge requests updated since the cursor (oldest first), each with all its
 * discussions. Notes become the same thread, comment and PR rows as GitHub comments; diff discussions carry their
 * resolution. The cursor (the last stored merge request's updated_at) is saved every CHECKPOINT_MRS merge requests
 * and when the run stops, so a run cut by the time budget resumes there. updated_after includes the boundary, so
 * merge requests that share the cursor's updated_at are read again, never skipped; the writes are idempotent.
 * Merge requests that GitLab reports with zero user notes skip the discussions request; they still count and move
 * the cursor like any other, and (as for a merge request without stored comments) get no pull request row.
 */
export async function syncGitlabRepo(ctx: Ctx, row: Rec, cfg: SyncConfig, opts: RunOptions, shared: GitlabClient, advisories?: GithubClient): Promise<RepoOutcome> {
  const repo = String(row.full_name);
  const projectId = Number(row.provider_project_id);
  const runId = randomUUID();
  // Waits for 429 and 5xx must end before the guard fires, so they are bound to this repository's slice.
  const gl = shared.withBudget(opts.deadline - GUARD_MS);
  const started = new Date(ctx.now()).toISOString();
  await ok(ctx.service.from('sync_runs').insert({ id: runId, type: opts.type, repo, started_at: started, status: 'running', progress: {} }));
  await ok(ctx.service.from('repos').update({ sync_state: 'running' }).eq('full_name', repo));
  let outcome: RepoOutcome = { repo, status: 'ok', comments: 0, threads: 0 };
  let cursor = (row.cursor as string | null) ?? null;
  let savedCursor = cursor;
  let mergeRequests = 0;
  let skippedEmpty = 0;
  let sinceCheckpoint = 0;
  let gone = false;
  try {
    if (!Number.isSafeInteger(projectId) || projectId <= 0) throw new GitlabError('gitlab_no_project_id');
    const env: SyncEnv = {
      ...cfg,
      gitlab: true,
      // The listed accounts apply to GitLab projects only: this list never reaches the GitHub sync paths.
      tools: withGitlabAccounts(cfg.tools, cfg.gitlabAccounts),
      // Advisory lookups for Dependabot threads go to GitHub's public advisory data when a GitHub client exists.
      gh: advisories ?? noGithub,
      guard: () => {
        if (ctx.now() > opts.deadline - GUARD_MS) throw new Error('time_budget');
      },
    };
    const since = cursor ?? cfg.historyStart;
    for (;;) {
      env.guard();
      const q = `/projects/${projectId}/merge_requests?scope=all&state=all&order_by=updated_at&sort=asc&per_page=${MR_PAGE}${since || cursor ? `&updated_after=${encodeURIComponent((cursor ?? since)!)}` : ''}`;
      const { items: mrs, more } = await gl.pages<GlMergeRequest>(q, 1);
      let progressed = false;
      for (const mr of mrs) {
        env.guard();
        const empty = hasNoUserNotes(mr);
        if (empty) skippedEmpty++;
        const discussions: GlDiscussion[] = empty ? [] : (await gl.pages<GlDiscussion>(`/projects/${projectId}/merge_requests/${mr.iid}/discussions?per_page=100`, MAX_DISCUSSION_PAGES)).items;
        const comments = discussionsToComments(repo, mr, discussions, cfg.gitlabAccounts);
        if (comments.length) {
          const pull = mergeRequestToPull(mr);
          const ing = await ingestComments(ctx, repo, { inline: [], issue: [], comments, pulls: new Map([[mr.iid, pull]]) }, env);
          outcome = { ...outcome, comments: outcome.comments + ing.comments, threads: outcome.threads + ing.threads };
          const rowOf = ing.prs.get(mr.iid);
          if (rowOf) {
            const states = discussionStates(discussions);
            const threads = (await ok(ctx.service.from('threads').select('*').eq('repo', repo).eq('pr_number', mr.iid))) ?? [];
            for (const t of threads) {
              const rootId = Number(/:inline:(\d+)$/.exec(String(t.id))?.[1]);
              const s = states.get(rootId);
              if (s) await applyResolution(ctx, t, s, env.tools, authorRulesOf(env));
            }
            await savePullRequests(ctx, repo, new Map([[mr.iid, rowOf]]));
          }
        }
        // The cursor moves only after the merge request is stored, and never backwards. The next run re-reads the
        // boundary (updated_after is inclusive), so merge requests with an equal updated_at are not skipped.
        mergeRequests++;
        if (!cursor || mr.updated_at > cursor) {
          cursor = mr.updated_at;
          progressed = true;
        }
        if (++sinceCheckpoint >= CHECKPOINT_MRS) {
          sinceCheckpoint = 0;
          if (cursor !== savedCursor) {
            await ok(ctx.service.from('repos').update({ cursor }).eq('full_name', repo));
            savedCursor = cursor;
          }
        }
      }
      if (cursor !== savedCursor) {
        await ok(ctx.service.from('repos').update({ cursor }).eq('full_name', repo));
        savedCursor = cursor;
      }
      if (!more || !progressed) break;
    }
  } catch (e) {
    const info = errorInfo(e);
    // A project that answers 404 was deleted, moved or made private for this token: stop syncing it, keep its data.
    gone = e instanceof GitlabError && e.code === 'gitlab_not_found' && (await projectGone(gl, projectId));
    outcome = { ...outcome, repo, status: info.code === 'time_budget' ? 'partial' : 'error', comments: outcome.comments, threads: outcome.threads, error: gone ? { code: 'not_public', message: 'not_public' } : info };
  }
  const finished = new Date(ctx.now()).toISOString();
  const { retries, waitedMs } = gl.stats();
  outcome = { ...outcome, mergeRequests, skippedEmpty, retries, waitedMs };
  const progress = { comments: outcome.comments, threads: outcome.threads, mergeRequests, skippedEmpty, retries, waitedMs };
  try {
    if (gone) {
      await ok(ctx.service.from('repos').update({ access_state: 'no_access', sync_state: 'done', last_error: 'gitlab_not_found' }).eq('full_name', repo));
    } else if (outcome.status === 'ok') {
      await ok(ctx.service.from('repos').update({ sync_state: 'done', last_sync_ok_at: finished, cursor, last_error: null }).eq('full_name', repo));
    } else {
      // Merge requests stored before the stop keep their cursor, so the next run resumes after them.
      await ok(
        ctx.service
          .from('repos')
          .update({ sync_state: outcome.status === 'partial' ? 'pending' : 'error', last_error: outcome.error?.code ?? null, ...(cursor !== savedCursor ? { cursor } : {}) })
          .eq('full_name', repo),
      );
    }
    await ok(
      ctx.service
        .from('sync_runs')
        .update({ finished_at: finished, status: outcome.status, result: outcome.status, progress, errors: outcome.error ? [outcome.error] : [] })
        .eq('id', runId),
    );
  } catch {
    outcome = { ...outcome, status: 'error', error: { code: 'db_error', message: 'db_error' } };
  }
  ctx.log({ event: 'repo_synced', provider: 'gitlab', repo, status: outcome.status, ...progress, retries, waitedMs, errorCode: outcome.error?.code });
  return outcome;
}
