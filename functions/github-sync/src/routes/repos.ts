import type { Ctx, Reply } from '../context';
import { reply } from '../context';
import { GithubError } from '../github/client';
import { ok } from '../sync/db';

interface GithubRepo {
  id: number;
  full_name: string;
  archived?: boolean;
  private?: boolean;
}

export interface RepoSyncResult {
  accessible: number;
  added: number;
  lost: number;
}

/**
 * Mirrors the repositories an installation can read into `repos`. New repos arrive with `included=false`
 * so nothing is ingested before the admin chooses. Existing rows never get `included` or `source` rewritten.
 */
export async function syncInstallationRepos(ctx: Ctx, installationId: number): Promise<RepoSyncResult> {
  const listed = await ctx.installationClient(installationId).paginate<GithubRepo>(
    '/installation/repositories?per_page=100',
    'repositories',
  );
  const existingRes = await ctx.service.from('repos').select('full_name,source,installation_id,external');
  if (existingRes.error || !existingRes.data) throw new Error('db_error');
  const existing = new Map(existingRes.data.map((r) => [String(r.full_name), r]));
  const at = new Date(ctx.now()).toISOString();

  const fresh: Record<string, unknown>[] = [];
  const known: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const r of listed) {
    seen.add(r.full_name);
    const row = {
      full_name: r.full_name,
      github_id: r.id,
      archived: r.archived === true,
      private: r.private === true,
      installation_id: installationId,
      access_state: 'ok',
      last_sync_at: at,
    };
    const prev = existing.get(r.full_name);
    if (!prev) fresh.push({ ...row, source: 'github', included: false });
    // External public repos are managed by addPublicRepo: the installation list never touches them.
    else if (prev.source === 'github' && prev.external !== true) known.push(row);
  }
  if (fresh.length) {
    const { error } = await ctx.service.from('repos').insert(fresh);
    if (error) throw new Error('db_error');
  }
  if (known.length) {
    const { error } = await ctx.service.from('repos').upsert(known, { onConflict: 'full_name' });
    if (error) throw new Error('db_error');
  }

  let lost = 0;
  for (const [name, r] of existing) {
    if (r.source !== 'github' || r.external === true || Number(r.installation_id) !== installationId || seen.has(name)) continue;
    const { error } = await ctx.service.from('repos').update({ access_state: 'no_access', last_sync_at: at }).eq('full_name', name);
    if (error) throw new Error('db_error');
    lost++;
  }
  ctx.log({ event: 'repos_synced', installationId, accessible: listed.length, added: fresh.length, lost });
  return { accessible: listed.length, added: fresh.length, lost };
}

/** Lists every stored installation id (for webhooks and reconcile). */
export async function listInstallationIds(ctx: Ctx): Promise<number[]> {
  const res = await ctx.service.from('github_installations').select('installation_id');
  if (res.error || !res.data) throw new Error('db_error');
  return res.data.map((r) => Number(r.installation_id)).filter(Number.isFinite);
}

/** POST /repos/sync: refresh the repo list for every connected installation. */
export async function reposSync(ctx: Ctx) {
  const total: RepoSyncResult = { accessible: 0, added: 0, lost: 0 };
  for (const id of await listInstallationIds(ctx)) {
    const r = await syncInstallationRepos(ctx, id);
    total.accessible += r.accessible;
    total.added += r.added;
    total.lost += r.lost;
  }
  return { statusCode: 200, body: total };
}
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;
/** Parses `owner/repo` (optionally pasted as a github.com URL). Returns null when the format is invalid. */
export function parsePublicRepo(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const m = /^(?:https:\/\/github\.com\/)?([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(input.trim());
  const [owner, name] = [m?.[1], m?.[2]];
  if (!owner || !name || !OWNER_RE.test(owner) || !NAME_RE.test(name) || name === '.' || name === '..') return null;
  return `${owner}/${name}`;
}
/**
 * POST /repos/public (admin). Adds a public repository outside the App installation. It is read with an installation
 * token (public data needs no repository access), verified to exist and be public, and saved as `external`.
 */
export async function addPublicRepo(ctx: Ctx, input: { repo?: unknown }): Promise<Reply> {
  const wanted = parsePublicRepo(input.repo);
  if (!wanted) return reply(400, { error: 'invalid_repo' });
  const installs = await listInstallationIds(ctx);
  const installationId = installs[0];
  if (installationId === undefined) return reply(412, { error: 'not_connected' });
  let info: GithubRepo;
  try {
    info = await ctx.installationClient(installationId).request<GithubRepo>('GET', `/repos/${wanted}`);
  } catch (e) {
    if (e instanceof GithubError && e.code === 'github_not_found') return reply(404, { error: 'repo_not_found' });
    throw e;
  }
  if (info.private !== false) return reply(422, { error: 'repo_not_public' });
  const fullName = info.full_name;
  const existing = (await ok(ctx.service.from('repos').select('full_name,external,access_state').eq('full_name', fullName))) ?? [];
  if (existing.length && existing[0]!.external === true && existing[0]!.access_state === 'not_public') {
    // Public again: sync resumes from the stored cursor; the data kept while it was gone stays.
    await ok(ctx.service.from('repos').update({ access_state: 'ok', included: true, sync_state: null, last_error: null, archived: info.archived === true }).eq('full_name', fullName));
    ctx.log({ event: 'public_repo_restored', repo: fullName });
    return reply(200, { fullName });
  }
  if (existing.length) return reply(409, { error: 'already_exists' });
  await ok(
    ctx.service.from('repos').insert({
      full_name: fullName,
      github_id: info.id,
      archived: info.archived === true,
      private: false,
      source: 'github',
      external: true,
      included: true,
      installation_id: installationId,
      access_state: 'ok',
      last_sync_at: new Date(ctx.now()).toISOString(),
    }),
  );
  ctx.log({ event: 'public_repo_added', repo: fullName });
  return reply(200, { fullName });
}
/** POST /repos/public/remove (admin). Deletes an external repo and everything synced from it. Installed repos are refused. */
/** A GitLab repo name as stored: host, then the project path (`gitlab.com/group/sub/project`). */
const GITLAB_NAME = /^[A-Za-z0-9.-]+(\/[A-Za-z0-9_][A-Za-z0-9_.-]*){2,20}$/;
export async function removePublicRepo(ctx: Ctx, input: { repo?: unknown }): Promise<Reply> {
  const repo = parsePublicRepo(input.repo) ?? (typeof input.repo === 'string' && GITLAB_NAME.test(input.repo) && !input.repo.includes('..') ? input.repo : null);
  if (!repo) return reply(400, { error: 'invalid_repo' });
  const rows = (await ok(ctx.service.from('repos').select('full_name,external,source').eq('full_name', repo))) ?? [];
  if (!rows.length) return reply(404, { error: 'repo_not_found' });
  // External public GitHub repos and GitLab projects can be removed; repos of the GitHub App installation cannot.
  if (rows[0]!.external !== true && rows[0]!.source !== 'gitlab') return reply(403, { error: 'not_external' });
  const threads = (await ok(ctx.service.from('threads').select('id').eq('repo', repo))) ?? [];
  for (const t of threads) await ok(ctx.service.from('comments').delete().eq('thread_id', String(t.id)));
  for (const table of ['threads', 'pull_requests', 'metrics_snapshots', 'sync_runs']) await ok(ctx.service.from(table).delete().eq('repo', repo));
  await ok(ctx.service.from('repos').delete().eq('full_name', repo));
  ctx.log({ event: 'public_repo_removed', repo });
  return reply(200, { removed: repo });
}
