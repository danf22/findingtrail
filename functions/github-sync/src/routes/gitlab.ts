import type { Ctx, Reply } from '../context';
import { reply } from '../context';
import { createGitlabClient, GitlabError, normalizeGitlabHost, type GitlabClient } from '../gitlab/client';
import { gitlabRepoName, type GlProject } from '../gitlab/map';
import { ok } from '../sync/db';

type Rec = Record<string, unknown>;
const MAX_PROJECT_PAGES = 20;
/** Personal, group and project access tokens are 20-80 characters without spaces (glpat-..., or older plain ones). */
const TOKEN = /^[A-Za-z0-9_.-]{20,200}$/;

async function connection(ctx: Ctx): Promise<{ host: string | null; account: string | null; connectedAt: string | null }> {
  const row = ((await ok(ctx.service.from('app_config').select('gitlab_host,gitlab_account,gitlab_connected_at').eq('id', 'singleton'))) ?? [])[0] ?? {};
  const s = (v: unknown) => (typeof v === 'string' ? v : null);
  return { host: s(row.gitlab_host), account: s(row.gitlab_account), connectedAt: s(row.gitlab_connected_at) };
}

/** GET /gitlab/status (admin or auditor). Never returns the token. */
export async function gitlabStatus(ctx: Ctx): Promise<Reply> {
  const c = await connection(ctx);
  return reply(200, { configured: Boolean(ctx.gitlabToken), connected: Boolean(c.host && c.account), host: c.host, account: c.account, connectedAt: c.connectedAt });
}

/**
 * POST /gitlab/connect (admin) `{ host?, token }`. Checks the token against the instance (GET /user), stores it in
 * SSM as a SecureString and records the host and account. A token that can write (scope `api`) is refused: read_api
 * is enough and keeps the connection read-only.
 */
export async function gitlabConnect(ctx: Ctx, input: Rec): Promise<Reply> {
  if (!ctx.gitlabToken) return reply(503, { error: 'gitlab_not_configured' });
  const host = normalizeGitlabHost(input.host ?? '');
  const token = typeof input.token === 'string' ? input.token.trim() : '';
  if (!host) return reply(400, { error: 'invalid_host' });
  if (!TOKEN.test(token)) return reply(400, { error: 'invalid_token' });
  const gl = createGitlabClient({ fetch: fetchOf(ctx), baseUrl: host, token, maxAttempts: 2 });
  let username: string;
  try {
    username = String((await gl.get<{ username?: string }>('/user')).username ?? '');
    try {
      const self = await gl.get<{ scopes?: unknown }>('/personal_access_tokens/self');
      const scopes = Array.isArray(self.scopes) ? self.scopes.map(String) : [];
      if (scopes.includes('api')) return reply(422, { error: 'token_can_write' });
      if (scopes.length && !scopes.includes('read_api')) return reply(422, { error: 'token_missing_read_api' });
    } catch (e) {
      // Older instances have no /personal_access_tokens/self: the /user check above is enough.
      if (!(e instanceof GitlabError && (e.code === 'gitlab_not_found' || e.code === 'gitlab_forbidden'))) throw e;
    }
  } catch (e) {
    if (e instanceof GitlabError && e.code === 'gitlab_unauthorized') return reply(422, { error: 'gitlab_token_rejected' });
    if (e instanceof GitlabError) return reply(502, { error: 'gitlab_unreachable' });
    // fetch itself failed: wrong host, DNS, TLS or a redirect.
    return reply(502, { error: 'gitlab_unreachable' });
  }
  if (!username) return reply(502, { error: 'gitlab_unreachable' });
  await ctx.gitlabToken.put(token);
  await ok(ctx.service.from('app_config').update({ gitlab_host: host, gitlab_account: username, gitlab_connected_at: new Date(ctx.now()).toISOString() }).eq('id', 'singleton'));
  ctx.log({ event: 'gitlab_connected', host });
  return reply(200, { host, account: username });
}

async function client(ctx: Ctx): Promise<GitlabClient | null> {
  return ctx.gitlab ? ctx.gitlab() : null;
}
const fetchOf = (ctx: Ctx): typeof fetch => ctx.fetch ?? globalThis.fetch;

const projectRow = (gl: GitlabClient, p: GlProject, at: string) => ({
  full_name: gitlabRepoName(gl.baseUrl, p),
  provider_project_id: p.id,
  archived: p.archived === true,
  private: p.visibility !== 'public',
  access_state: 'ok',
  last_sync_at: at,
});

/**
 * POST /gitlab/projects/sync (admin). Mirrors the projects the token is a member of into `repos` with
 * `included=false`, like the GitHub repository list; projects it no longer sees become "No access".
 */
export async function gitlabProjectsSync(ctx: Ctx): Promise<Reply> {
  const gl = await client(ctx);
  if (!gl) return reply(412, { error: 'gitlab_not_connected' });
  const { items } = await gl.pages<GlProject>('/projects?membership=true&simple=true&per_page=100&order_by=id&sort=asc', MAX_PROJECT_PAGES);
  const at = new Date(ctx.now()).toISOString();
  const existing = new Map(((await ok(ctx.service.from('repos').select('full_name,source,included'))) ?? []).map((r) => [String(r.full_name), r]));
  const fresh: Rec[] = [];
  const known: Rec[] = [];
  const seen = new Set<string>();
  for (const p of items) {
    const row = projectRow(gl, p, at);
    seen.add(row.full_name);
    const prev = existing.get(row.full_name);
    if (!prev) fresh.push({ ...row, source: 'gitlab', external: false, included: false });
    else if (prev.source === 'gitlab') known.push(row);
  }
  if (fresh.length) await ok(ctx.service.from('repos').insert(fresh));
  if (known.length) await ok(ctx.service.from('repos').upsert(known, { onConflict: 'full_name' }));
  const hostPrefix = `${new URL(gl.baseUrl).host}${new URL(gl.baseUrl).pathname.replace(/\/+$/, '')}/`;
  let lost = 0;
  for (const [name, r] of existing) {
    if (r.source !== 'gitlab' || !name.startsWith(hostPrefix) || seen.has(name)) continue;
    await ok(ctx.service.from('repos').update({ access_state: 'no_access', last_sync_at: at }).eq('full_name', name));
    lost++;
  }
  ctx.log({ event: 'gitlab_projects_synced', accessible: items.length, added: fresh.length, lost });
  return reply(200, { accessible: items.length, added: fresh.length, lost });
}

/** `group/sub/project`, or a project URL on the connected host, to the project path; null for anything else. */
export function parseGitlabProject(raw: unknown, host: string): string | null {
  if (typeof raw !== 'string') return null;
  let text = raw.trim().replace(/\.git$/, '').replace(/\/+$/, '');
  if (/^https?:\/\//i.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return null;
    }
    const base = new URL(host);
    const basePath = base.pathname.replace(/\/+$/, '');
    if (url.host !== base.host || !url.pathname.startsWith(`${basePath}/`)) return null;
    // Links into a project (/-/merge_requests/1) keep only the project part.
    text = url.pathname.slice(basePath.length + 1).split('/-/')[0]!.replace(/\/+$/, '');
  }
  const parts = text.split('/');
  if (parts.length < 2 || parts.length > 20) return null;
  return parts.every((p) => /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(p) && p !== '..') ? text : null;
}

/** POST /gitlab/projects (admin) `{ project }`: adds one project the token can read, included. */
export async function gitlabAddProject(ctx: Ctx, input: Rec): Promise<Reply> {
  const gl = await client(ctx);
  if (!gl) return reply(412, { error: 'gitlab_not_connected' });
  const path = parseGitlabProject(input.project, gl.baseUrl);
  if (!path) return reply(400, { error: 'invalid_project' });
  let p: GlProject;
  try {
    p = await gl.get<GlProject>(`/projects/${encodeURIComponent(path)}`);
  } catch (e) {
    if (e instanceof GitlabError && (e.code === 'gitlab_not_found' || e.code === 'gitlab_forbidden')) return reply(404, { error: 'project_not_found' });
    throw e;
  }
  const row = projectRow(gl, p, new Date(ctx.now()).toISOString());
  const prev = ((await ok(ctx.service.from('repos').select('full_name,source,included').eq('full_name', row.full_name))) ?? [])[0];
  if (prev && prev.source !== 'gitlab') return reply(409, { error: 'already_exists' });
  if (prev) await ok(ctx.service.from('repos').update({ ...row, included: true }).eq('full_name', row.full_name));
  else await ok(ctx.service.from('repos').insert({ ...row, source: 'gitlab', external: false, included: true }));
  ctx.log({ event: 'gitlab_project_added' });
  return reply(200, { fullName: row.full_name });
}
