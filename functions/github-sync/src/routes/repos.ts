import type { Ctx } from '../context';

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
  const existingRes = await ctx.service.from('repos').select('full_name,source,installation_id');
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
    else if (prev.source === 'github') known.push(row);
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
    if (r.source !== 'github' || Number(r.installation_id) !== installationId || seen.has(name)) continue;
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
