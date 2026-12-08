import { createSign } from 'node:crypto';

const b64 = (v: string | Buffer) => Buffer.from(v).toString('base64url');
const JWT_LIFETIME_S = 9 * 60;
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

/** RS256 GitHub App JWT. `iat` is backdated 60 s for clock drift; GitHub allows at most 10 minutes. */
export function createAppJwt(appId: string, privateKey: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000) - 60;
  const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64(JSON.stringify({ iat, exp: iat + 60 + JWT_LIFETIME_S, iss: appId }));
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(privateKey);
  return `${head}.${body}.${b64(sig)}`;
}

export interface InstallationTokens {
  get(installationId: number): Promise<string>;
}

/** Installation access tokens, cached per installation and refreshed 5 minutes before they expire. */
export function createInstallationTokens(opts: {
  appId: string;
  privateKey: string;
  fetch: typeof fetch;
  apiBase?: string;
  now?: () => number;
}): InstallationTokens {
  const api = opts.apiBase ?? 'https://api.github.com';
  const now = opts.now ?? Date.now;
  const cache = new Map<number, { token: string; expiresAt: number }>();
  return {
    async get(installationId) {
      const hit = cache.get(installationId);
      if (hit && hit.expiresAt - REFRESH_MARGIN_MS > now()) return hit.token;
      const res = await opts.fetch(`${api}/app/installations/${installationId}/access_tokens`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${createAppJwt(opts.appId, opts.privateKey, now())}`,
          accept: 'application/vnd.github+json',
          'user-agent': 'aikido-pr-insights',
        },
      });
      if (!res.ok) throw new Error(`installation_token_${res.status}`);
      const body = (await res.json()) as { token?: string; expires_at?: string };
      if (!body.token || !body.expires_at) throw new Error('installation_token_invalid');
      cache.set(installationId, { token: body.token, expiresAt: Date.parse(body.expires_at) });
      return body.token;
    },
  };
}
