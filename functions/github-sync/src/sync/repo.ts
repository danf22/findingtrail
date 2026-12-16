import { randomUUID } from 'node:crypto';
import { isPullRequestTool } from '@findingtrail/domain';
import type { Ctx } from '../context';
import { GithubError, type GithubClient } from '../github/client';
import { loadSyncConfig, type SyncConfig, type SyncEnv } from './config';
import { ok } from './db';
import { getPull, ingestComments } from './ingest';
import { prRow, type ApiInlineComment, type ApiIssueComment, type ApiPull } from './map';
import { listToolPulls, syncPullRequestThreads } from './pullrequests';
import { refreshResolution, savePullRequests } from './resolution';
import type { GitlabClient } from '../gitlab/client';
import { syncGitlabRepo } from '../gitlab/sync';
type Rec = Record<string, unknown>;
/** Stop starting repos when less than this is left of the invocation. */
export const RESERVE_MS = 30_000;
/** Abort inside a repo when less than this is left (checked between PRs). */
const GUARD_MS = 10_000;
const OVERLAP_MS = 60_000;
/**
 * Pages (of 100 comments) read per endpoint before the chunk is saved. A large repository is synced in chunks and
 * the cursor is saved after each one, so a run that runs out of time resumes where it stopped instead of starting over.
 */
export const CHUNK_PAGES = 2;
/**
 * Most time one repository may use in a run. Without it a large repository used the whole invocation and the
 * repositories after it never ran. The repository resumes from its saved cursor in the next run.
 */
export const REPO_SLICE_MS = 75_000;
/** Pull requests stored between two saved cursors inside a chunk. */
export const CHECKPOINT_PRS = 10;
export interface RunOptions {
  type: 'backfill' | 'reconcile';
  repos?: string[];
  includeArchived?: boolean;
  /** Epoch ms at which the Lambda is killed. */
  deadline: number;
  /** Pages per endpoint per chunk (tests use a small value). */
  chunkPages?: number;
  /** Time budget per repository (tests use a small value). */
  repoSliceMs?: number;
}
export interface RepoOutcome {
  repo: string;
  status: 'ok' | 'error' | 'partial';
  comments: number;
  threads: number;
  /** GitLab only: merge requests stored in the run. */
  mergeRequests?: number;
  /** GitLab only: merge requests whose discussions were not fetched because GitLab reports no notes. */
  skippedEmpty?: number;
  /** GitLab only: client retries and total milliseconds waited in the run. */
  retries?: number;
  waitedMs?: number;
  error?: { code: string; message: string };
}
export interface RunResult {
  status: 'ok' | 'partial';
  repos: RepoOutcome[];
  remaining: string[];
}
/** Only a code and a body-free message are ever stored or returned. */
/** `repos.access_state` of a public repository that GitHub no longer shows (deleted or made private). */
export const NOT_PUBLIC = 'not_public';
/** True when GitHub answers 404 for the repository itself, so a 404 on one comment never hides a repo. */
async function repoGone(gh: GithubClient, repo: string): Promise<boolean> {
  try {
    await gh.request('GET', `/repos/${repo}`);
    return false;
  } catch (e) {
    return e instanceof GithubError && e.status === 404;
  }
}
function errorInfo(e: unknown): { code: string; message: string } {
  if (e instanceof GithubError) return { code: e.code, message: e.message };
  if (e instanceof Error && (e.message === 'db_error' || e.message === 'time_budget')) return { code: e.message, message: e.message };
  return { code: 'sync_failed', message: 'unexpected error' };
}
async function syncRepo(ctx: Ctx, row: Rec, cfg: SyncConfig, opts: RunOptions, installationId: number): Promise<RepoOutcome> {
  const repo = String(row.full_name);
  const runId = randomUUID();
  const started = new Date(ctx.now()).toISOString();
  await ok(ctx.service.from('sync_runs').insert({ id: runId, type: opts.type, repo, started_at: started, status: 'running', progress: {} }));
  await ok(ctx.service.from('repos').update({ sync_state: 'running' }).eq('full_name', repo));
  let outcome: RepoOutcome = { repo, status: 'ok', comments: 0, threads: 0 };
  let cursor: string | null = null;
  let notPublic = false;
  const gh = ctx.installationClient(installationId);
  try {
    const env: SyncEnv = {
      ...cfg,
      gh,
      guard: () => {
        if (ctx.now() > opts.deadline - GUARD_MS) throw new Error('time_budget');
      },
    };
    const chunkPages = opts.chunkPages ?? CHUNK_PAGES;
    const prev = (row.cursor as string | null) ?? null;
    let since = prev || cfg.historyStart;
    let maxUpdated: string | null = null;
    const done = new Set<number>();
    const updatedOf = (c: { updated_at?: string; created_at: string }) => c.updated_at ?? c.created_at;
    const resolve = async (prs: Map<number, Rec>) => {
      try {
        await refreshResolution(ctx, env, repo, prs.keys());
      } catch (e) {
        // Outside the installation, GraphQL may be refused: keep the threads with unknown resolution instead of failing the repo.
        if (row.external !== true || !(e instanceof GithubError)) throw e;
        ctx.log({ event: 'resolution_unavailable', repo, code: e.code });
      }
      await savePullRequests(ctx, repo, prs);
    };
    // PR-level tools (AWS Continuum) open PRs without comments, so they are found through the pulls list. This runs
    // before the comment loop so the cursor, which that loop advances, never skips one of their PRs.
    if (env.tools.some((t) => t.enabled && isPullRequestTool(t.id))) {
      try {
        const pulls = await listToolPulls(env, repo, prev || cfg.historyStart);
        const found = await syncPullRequestThreads(ctx, env, repo, pulls);
        outcome = { ...outcome, comments: outcome.comments + found.comments, threads: outcome.threads + found.threads };
      } catch (e) {
        if (!(e instanceof GithubError)) throw e;
        ctx.log({ event: 'continuum_discovery_failed', repo, code: e.code });
      }
    }
    for (;;) {
      env.guard();
      const q = `sort=updated&direction=asc&per_page=100${since ? `&since=${encodeURIComponent(since)}` : ''}`;
      const inline = await env.gh.paginateChunk<ApiInlineComment>(`/repos/${repo}/pulls/comments?${q}`, chunkPages);
      const issue = await env.gh.paginateChunk<ApiIssueComment>(`/repos/${repo}/issues/comments?${q}`, chunkPages);
      // Checkpoint every CHECKPOINT_PRS pull requests: resolve and save them, then save the resume cursor, so a
      // chunk interrupted by the time budget keeps its progress. The cursor never passes the end of an endpoint
      // that has more pages: comments after that end are not read yet.
      const pendingEnds = [inline, issue].filter((r) => r.more && r.items.length > 0).map((r) => updatedOf(r.items[r.items.length - 1]!));
      const cap = pendingEnds.sort()[0] ?? null;
      let batch = new Map<number, Rec>();
      let stored = 0;
      const checkpoint = async (safeSince: string | null) => {
        if (batch.size > 0) await resolve(batch);
        for (const n of batch.keys()) done.add(n);
        batch = new Map();
        const point = safeSince && cap && cap < safeSince ? cap : safeSince;
        if (point && (!since || point > since)) {
          since = point;
          await ok(ctx.service.from('repos').update({ cursor: since }).eq('full_name', repo));
        }
      };
      const ing = await ingestComments(ctx, repo, {
        inline: inline.items,
        issue: issue.items,
        onPullRequestDone: async (pr, row, safeSince) => {
          if (row) batch.set(pr, row);
          if (++stored % CHECKPOINT_PRS === 0) await checkpoint(safeSince);
        },
      }, env);
      await checkpoint(null);
      outcome = { repo, status: 'ok', comments: outcome.comments + ing.comments, threads: outcome.threads + ing.threads };
      if (ing.maxUpdated && (!maxUpdated || ing.maxUpdated > maxUpdated)) maxUpdated = ing.maxUpdated;
      if (!inline.more && !issue.more) break;
      // Both endpoints are read in updated order; everything up to the earlier of the two last timestamps is stored.
      const ends = [inline, issue].filter((r) => r.more && r.items.length > 0).map((r) => updatedOf(r.items[r.items.length - 1]!));
      const safe = ends.sort()[0];
      if (!safe || (since && safe <= since)) break; // no progress possible (a whole chunk shares one timestamp)
      since = safe;
      await ok(ctx.service.from('repos').update({ cursor: since }).eq('full_name', repo));
    }
    // Resolution can change without any new comment, so PRs with open inline threads are refreshed too.
    const stored = (await ok(ctx.service.from('threads').select('*').eq('repo', repo).eq('resolved', false))) ?? [];
    const open = new Map<number, Rec>();
    for (const t of stored) {
      const n = Number(t.pr_number);
      if (t.kind !== 'inline' || done.has(n) || open.has(n)) continue;
      env.guard();
      const pull = await getPull(env, repo, n);
      if (pull) open.set(n, prRow(repo, pull));
    }
    if (open.size > 0) await resolve(open);
    cursor = since && since !== cfg.historyStart ? since : prev;
    if (maxUpdated) {
      const next = new Date(Date.parse(maxUpdated) - OVERLAP_MS).toISOString();
      if (!cursor || next > cursor) cursor = next;
    }
  } catch (e) {
    const info = errorInfo(e);
    // A public repository that now answers 404 was deleted or made private: stop syncing it and keep its data.
    notPublic = row.external === true && e instanceof GithubError && e.status === 404 && (await repoGone(gh, repo));
    // Chunks already stored stay stored: keep their counts.
    outcome = notPublic
      ? { repo, status: 'error', comments: outcome.comments, threads: outcome.threads, error: { code: NOT_PUBLIC, message: NOT_PUBLIC } }
      : { repo, status: info.code === 'time_budget' ? 'partial' : 'error', comments: outcome.comments, threads: outcome.threads, error: info };
  }
  const finished = new Date(ctx.now()).toISOString();
  const progress = { comments: outcome.comments, threads: outcome.threads };
  try {
    if (notPublic) {
      await ok(ctx.service.from('repos').update({ access_state: NOT_PUBLIC, sync_state: 'done', last_error: NOT_PUBLIC }).eq('full_name', repo));
    } else if (outcome.status === 'ok') {
      await ok(ctx.service.from('repos').update({ sync_state: 'done', last_sync_ok_at: finished, cursor, last_error: null }).eq('full_name', repo));
    } else {
      // The cursor stays where it was: the next run repeats the same window.
      await ok(
        ctx.service
          .from('repos')
          .update({ sync_state: outcome.status === 'partial' ? 'pending' : 'error', last_error: outcome.error?.code ?? null })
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
  ctx.log({ event: 'repo_synced', repo, status: outcome.status, ...progress, errorCode: outcome.error?.code });
  return outcome;
}
/** Syncs the included GitHub repos one at a time. Each repo is isolated: a failure is recorded and the loop continues. */
export async function runSync(ctx: Ctx, opts: RunOptions): Promise<RunResult> {
  const cfg = await loadSyncConfig(ctx);
  const all = (await ok(ctx.service.from('repos').select('*'))) ?? [];
  const wanted = opts.repos ? new Set(opts.repos) : null;
  const eligible = all
    .filter(
      (r) =>
        (r.source === 'github' || r.source === 'gitlab') &&
        r.included === true &&
        r.access_state === 'ok' &&
        (opts.includeArchived === true || r.archived !== true) &&
        (!wanted || wanted.has(String(r.full_name))),
    )
    // Repositories that still have work (never synced, pending, error) go first; then by name.
    .sort((a, b) => Number(a.sync_state === 'done') - Number(b.sync_state === 'done') || String(a.full_name).localeCompare(String(b.full_name)));
  const result: RunResult = { status: 'ok', repos: [], remaining: [] };
  // Public repos outside the installation are read with a token of any connected installation.
  const installs = ((await ok(ctx.service.from('github_installations').select('installation_id'))) ?? []).map((r) => Number(r.installation_id));
  // The GitLab client is built once, and only when a GitLab project is due.
  let gl: GitlabClient | null | undefined;
  for (const row of eligible) {
    if (opts.deadline - ctx.now() < RESERVE_MS) {
      result.remaining.push(String(row.full_name));
      continue;
    }
    if (row.source === 'gitlab') {
      if (gl === undefined) gl = ctx.gitlab ? await ctx.gitlab() : null;
      if (!gl) {
        const error = { code: 'gitlab_not_connected', message: 'gitlab_not_connected' };
        await ok(ctx.service.from('repos').update({ sync_state: 'error', last_error: error.code }).eq('full_name', String(row.full_name)));
        result.repos.push({ repo: String(row.full_name), status: 'error', comments: 0, threads: 0, error });
        continue;
      }
      const slice = { ...opts, deadline: Math.min(opts.deadline, ctx.now() + (opts.repoSliceMs ?? REPO_SLICE_MS)) };
      const advisories = installs[0] !== undefined ? ctx.installationClient(installs[0]) : undefined;
      const out = await syncGitlabRepo(ctx, row, cfg, slice, gl, advisories);
      if (out.status === 'partial') result.remaining.push(out.repo);
      result.repos.push(out);
      continue;
    }
    const own = Number(row.installation_id);
    const installationId = row.external === true && !installs.includes(own) ? installs[0] : own;
    if (installationId === undefined || !Number.isFinite(installationId)) {
      const error = { code: 'no_installation', message: 'no_installation' };
      await ok(ctx.service.from('repos').update({ sync_state: 'error', last_error: error.code }).eq('full_name', String(row.full_name)));
      result.repos.push({ repo: String(row.full_name), status: 'error', comments: 0, threads: 0, error });
      continue;
    }
    const slice = { ...opts, deadline: Math.min(opts.deadline, ctx.now() + (opts.repoSliceMs ?? REPO_SLICE_MS)) };
    const out = await syncRepo(ctx, row, cfg, slice, installationId);
    if (out.status === 'partial') result.remaining.push(out.repo);
    result.repos.push(out);
  }
  if (result.remaining.length) result.status = 'partial';
  return result;
}
