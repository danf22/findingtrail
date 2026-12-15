/** Error without response bodies: only a code and the HTTP status. */
export class GitlabError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number,
  ) {
    super(status ? `${code} (HTTP ${status})` : code);
  }
}
export interface GitlabClientOptions {
  fetch: typeof fetch;
  /** Base URL of the instance, such as https://gitlab.com. */
  baseUrl: string;
  /** Read-only access token (personal, group or project) with the read_api scope. */
  token: string;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  maxAttempts?: number;
  maxWaitMs?: number;
  /** Epoch ms after which no wait may end. A wait that does not fit throws `time_budget` instead of sleeping. */
  deadline?: number;
  /** Per-request timeout; a request that hangs is aborted and retried like a transient failure. */
  requestTimeoutMs?: number;
}
/** Waits the client performed. Counts only: no URLs, headers or bodies. */
export interface GitlabClientStats {
  retries: number;
  waitedMs: number;
}
/** Longest a single request may take before it is aborted. */
export const REQUEST_TIMEOUT_MS = 20_000;
export interface GitlabClient {
  readonly baseUrl: string;
  /** A client with the same settings, its own wait counters and a deadline that waits must fit in. */
  withBudget(deadline: number): GitlabClient;
  stats(): GitlabClientStats;
  get<T = unknown>(path: string): Promise<T>;
  /** Reads at most `maxPages` pages (`x-next-page` header); `more` is true when GitLab has further pages. */
  pages<T = unknown>(path: string, maxPages: number): Promise<{ items: T[]; more: boolean }>;
}
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** `https://gitlab.example.com/` → `https://gitlab.example.com`; anything that is not an https origin is refused. */
export function normalizeGitlabHost(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim() || 'https://gitlab.com';
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
  // Self-managed instances may live under a path (https://example.com/gitlab).
  const path = url.pathname.replace(/\/+$/, '');
  if (!/^(\/[A-Za-z0-9._-]+)*$/.test(path)) return null;
  return `${url.origin}${path}`;
}

export function createGitlabClient(opts: GitlabClientOptions): GitlabClient {
  const api = `${opts.baseUrl}/api/v4`;
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? Date.now;
  const maxAttempts = opts.maxAttempts ?? 5;
  const maxWait = opts.maxWaitMs ?? 120_000;
  const timeoutMs = opts.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const stats: GitlabClientStats = { retries: 0, waitedMs: 0 };
  const isTimeout = (e: unknown) => e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
  async function send(url: string): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      let res: Response | null = null;
      try {
        res = await opts.fetch(url, {
          method: 'GET',
          headers: { 'private-token': opts.token, accept: 'application/json', 'user-agent': 'findingtrail' },
          // A token must never follow a redirect to another host.
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        if (!isTimeout(e)) throw e;
      }
      if (res?.ok) return res;
      let wait: number | null = null;
      if (!res) {
        wait = 1000 * 2 ** (attempt - 1);
      } else if (res.status === 429) {
        const retry = Number(res.headers.get('retry-after'));
        const reset = Number(res.headers.get('ratelimit-reset'));
        wait = Number.isFinite(retry) && retry > 0 ? retry * 1000 : Number.isFinite(reset) && reset > 0 ? Math.max(0, reset * 1000 - now()) : 1000 * 2 ** (attempt - 1);
      } else if (res.status >= 500) {
        wait = 1000 * 2 ** (attempt - 1);
      } else {
        const code = res.status === 401 ? 'gitlab_unauthorized' : res.status === 403 ? 'gitlab_forbidden' : res.status === 404 ? 'gitlab_not_found' : 'gitlab_error';
        throw new GitlabError(code, res.status);
      }
      // Waiting past the deadline would overrun the repository slice: stop and let the next run resume.
      if (opts.deadline !== undefined && now() + wait > opts.deadline) throw new Error('time_budget');
      if (wait > maxWait) throw new GitlabError('gitlab_rate_limited', res?.status);
      if (attempt >= maxAttempts) throw new GitlabError(res ? 'gitlab_retries_exhausted' : 'gitlab_timeout', res?.status);
      stats.retries++;
      stats.waitedMs += wait;
      await sleep(wait);
    }
  }
  return {
    baseUrl: opts.baseUrl,
    withBudget: (deadline) => createGitlabClient({ ...opts, deadline }),
    stats: () => ({ ...stats }),
    async get<T>(path: string) {
      return (await (await send(`${api}${path}`)).json()) as T;
    },
    async pages<T>(path: string, maxPages: number) {
      const items: T[] = [];
      const sep = path.includes('?') ? '&' : '?';
      let page: string | null = '1';
      for (let n = 0; page && n < maxPages; n++) {
        const res = await send(`${api}${path}${sep}page=${encodeURIComponent(page)}`);
        const json = (await res.json()) as unknown;
        if (!Array.isArray(json)) throw new GitlabError('gitlab_unexpected_response', res.status);
        items.push(...(json as T[]));
        page = res.headers.get('x-next-page') || null;
      }
      return { items, more: page !== null };
    },
  };
}
