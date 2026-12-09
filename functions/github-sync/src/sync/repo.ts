import { randomUUID } from 'node:crypto';
import type { Ctx } from '../context';
import { GithubError } from '../github/client';
import { loadSyncConfig, type SyncConfig, type SyncEnv } from './config';
import { ok } from './db';
import { ingestComments } from './ingest';
import { prRow, type ApiInlineComment, type ApiIssueComment, type ApiPull } from './map';
import { refreshResolution, savePullRequests } from './resolution';
type Rec = Record<string, unknown>;
/** Stop starting repos when less than this is left of the invocation. */
export const RESERVE_MS = 30_000;
/** Abort inside a repo when less than this is left (checked between PRs). */
const GUARD_MS = 10_000;
const OVERLAP_MS = 60_000;
export interface RunOptions {
  type: 'backfill' | 'reconcile';
  repos?: string[];
  includeArchived?: boolean;
  /** Epoch ms at which the Lambda is killed. */
  deadline: number;
}
export interface RepoOutcome {
  repo: string;
  status: 'ok' | 'error' | 'partial';
  comments: number;
  threads: number;
  error?: { code: string; message: string };
}
export interface RunResult {
  status: 'ok' | 'partial';
  repos: RepoOutcome[];
  remaining: string[];
}
/** Only a code and a body-free message are ever stored or returned. */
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
  try {
    const env: SyncEnv = {
      ...cfg,
      gh: ctx.installationClient(installationId),
      guard: () => {
        if (ctx.now() > opts.deadline - GUARD_MS) throw new Error('time_budget');
      },
    };
    const since = (row.cursor as string | null) || cfg.historyStart;
    const q = `sort=updated&direction=asc&per_page=100${since ? `&since=${encodeURIComponent(since)}` : ''}`;
    const inline = await env.gh.paginate<ApiInlineComment>(`/repos/${repo}/pulls/comments?${q}`);
    const issue = await env.gh.paginate<ApiIssueComment>(`/repos/${repo}/issues/comments?${q}`);
    const ing = await ingestComments(ctx, repo, { inline, issue }, env);
    // Resolution can change without any new comment, so PRs with open inline threads are refreshed too.
    const stored = (await ok(ctx.service.from('threads').select('*').eq('repo', repo).eq('resolved', false))) ?? [];
    const prs = new Map(ing.prs);
    for (const t of stored) {
      const n = Number(t.pr_number);
      if (t.kind !== 'inline' || prs.has(n)) continue;
      env.guard();
      prs.set(n, prRow(repo, await env.gh.request<ApiPull>('GET', `/repos/${repo}/pulls/${n}`)));
    }
    try {
      await refreshResolution(ctx, env, repo, prs.keys());
    } catch (e) {
      // Outside the installation, GraphQL may be refused: keep the threads with unknown resolution instead of failing the repo.
      if (row.external !== true || !(e instanceof GithubError)) throw e;
      ctx.log({ event: 'resolution_unavailable', repo, code: e.code });
    }
    await savePullRequests(ctx, repo, prs);
    outcome = { repo, status: 'ok', comments: ing.comments, threads: ing.threads };
    const prev = (row.cursor as string | null) ?? null;
    cursor = prev;
    if (ing.maxUpdated) {
      const next = new Date(Date.parse(ing.maxUpdated) - OVERLAP_MS).toISOString();
      if (!prev || next > prev) cursor = next;
    }
  } catch (e) {
    const info = errorInfo(e);
    outcome = { repo, status: info.code === 'time_budget' ? 'partial' : 'error', comments: 0, threads: 0, error: info };
  }
  const finished = new Date(ctx.now()).toISOString();
  const progress = { comments: outcome.comments, threads: outcome.threads };
  try {
    if (outcome.status === 'ok') {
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
        r.source === 'github' &&
        r.included === true &&
        r.access_state === 'ok' &&
        (opts.includeArchived === true || r.archived !== true) &&
        (!wanted || wanted.has(String(r.full_name))),
    )
    .sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)));
  const result: RunResult = { status: 'ok', repos: [], remaining: [] };
  // Public repos outside the installation are read with a token of any connected installation.
  const installs = ((await ok(ctx.service.from('github_installations').select('installation_id'))) ?? []).map((r) => Number(r.installation_id));
  for (const row of eligible) {
    if (opts.deadline - ctx.now() < RESERVE_MS) {
      result.remaining.push(String(row.full_name));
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
    const out = await syncRepo(ctx, row, cfg, opts, installationId);
    if (out.status === 'partial') result.remaining.push(out.repo);
    result.repos.push(out);
  }
  if (result.remaining.length) result.status = 'partial';
  return result;
}
