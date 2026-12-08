import type { Ctx } from '../context';
import { reply } from '../context';
import { GithubError } from '../github/client';
import { signState, verifyState } from '../signature';
import { syncInstallationRepos } from './repos';

/** POST /connect/start: returns the GitHub install URL carrying a signed state. */
export function connectStart(ctx: Ctx, userId: string) {
  const state = signState(ctx.secrets.webhookSecret, userId, ctx.now());
  const url = `https://github.com/apps/${encodeURIComponent(ctx.appSlug)}/installations/new?state=${encodeURIComponent(state)}`;
  return reply(200, { url });
}

interface GithubInstallation {
  id: number;
  account?: { login?: string; type?: string };
  repository_selection?: string;
  suspended_at?: string | null;
}

/** POST /connect/complete: verifies state and installation, stores it, mirrors its repositories. */
export async function connectComplete(ctx: Ctx, userId: string, input: { installationId?: unknown; state?: unknown }) {
  const installationId = Number(input.installationId);
  if (!Number.isSafeInteger(installationId) || installationId <= 0 || typeof input.state !== 'string') {
    return reply(400, { error: 'invalid_request' });
  }
  if (verifyState(ctx.secrets.webhookSecret, input.state, ctx.now()) !== userId) {
    return reply(400, { error: 'invalid_state' });
  }
  let inst: GithubInstallation;
  try {
    inst = await ctx.appClient.request<GithubInstallation>('GET', `/app/installations/${installationId}`);
  } catch (e) {
    if (e instanceof GithubError && (e.status === 404 || e.status === 403 || e.status === 401)) {
      return reply(400, { error: 'installation_not_accessible' });
    }
    throw e;
  }
  const at = new Date(ctx.now()).toISOString();
  const { error } = await ctx.service.from('github_installations').upsert(
    {
      installation_id: installationId,
      account_login: inst.account?.login ?? null,
      account_type: inst.account?.type ?? null,
      repository_selection: inst.repository_selection ?? null,
      connected_by: userId,
      connected_at: at,
      suspended_at: inst.suspended_at ?? null,
      validated_at: at,
    },
    { onConflict: 'installation_id' },
  );
  if (error) throw new Error('db_error');
  const sync = await syncInstallationRepos(ctx, installationId);
  return reply(200, { account: inst.account?.login ?? null, repositories: sync.accessible });
}

/** GET /connect/status */
export async function connectStatus(ctx: Ctx) {
  const res = await ctx.service.from('github_installations').select('installation_id,account_login,account_type,repository_selection,connected_at,suspended_at');
  if (res.error || !res.data) throw new Error('db_error');
  return reply(200, {
    connected: res.data.length > 0,
    installations: res.data.map((r) => ({
      installationId: r.installation_id,
      account: r.account_login,
      accountType: r.account_type,
      repositorySelection: r.repository_selection,
      connectedAt: r.connected_at,
      suspended: r.suspended_at != null,
    })),
  });
}
