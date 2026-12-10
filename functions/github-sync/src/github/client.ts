/** Error without response bodies: only a code and the HTTP status. */
export class GithubError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number,
  ) {
    super(status ? `${code} (HTTP ${status})` : code);
  }
}

export interface GithubClientOptions {
  fetch: typeof fetch;
  /** Bearer token for each request: an App JWT or an installation token. */
  token: () => Promise<string>;
  apiBase?: string;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  maxAttempts?: number;
  /** Longest single wait for a rate limit before giving up. */
  maxWaitMs?: number;
}

export interface GithubClient {
  request<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
  /** Follows `Link: rel="next"`; `itemsKey` names the array inside object responses (e.g. `repositories`). */
  paginate<T = unknown>(path: string, itemsKey?: string): Promise<T[]>;
  /** Reads at most `maxPages` pages; `more` is true when GitHub has further pages. */
  paginateChunk<T = unknown>(path: string, maxPages: number): Promise<{ items: T[]; more: boolean }>;
  graphql<T = unknown>(query: string, variables?: Record<string, unknown>): Promise<T>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createGithubClient(opts: GithubClientOptions): GithubClient {
  const api = opts.apiBase ?? 'https://api.github.com';
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? Date.now;
  const maxAttempts = opts.maxAttempts ?? 5;
  const maxWait = opts.maxWaitMs ?? 120_000;

  /** Milliseconds to wait when the response is a rate limit, otherwise null. */
  function rateLimitWait(res: Response, attempt: number): number | null {
    const retryAfter = res.headers.get('retry-after');
    if (retryAfter && Number.isFinite(Number(retryAfter))) return Math.max(0, Number(retryAfter) * 1000);
    if (res.headers.get('x-ratelimit-remaining') === '0') {
      const reset = Number(res.headers.get('x-ratelimit-reset'));
      if (Number.isFinite(reset) && reset > 0) return Math.max(0, reset * 1000 - now());
    }
    if (res.status === 429) return 1000 * 2 ** (attempt - 1);
    return null;
  }

  async function send(method: string, url: string, body?: unknown): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      const res = await opts.fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${await opts.token()}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': 'findingtrail',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (res.ok) return res;
      let wait: number | null = null;
      if (res.status === 403 || res.status === 429) {
        wait = rateLimitWait(res, attempt);
        if (wait === null) throw new GithubError('github_forbidden', res.status);
      } else if (res.status >= 500) {
        wait = 1000 * 2 ** (attempt - 1);
      } else {
        throw new GithubError(res.status === 404 ? 'github_not_found' : 'github_error', res.status);
      }
      if (wait > maxWait) throw new GithubError('github_rate_limited', res.status);
      if (attempt >= maxAttempts) throw new GithubError('github_retries_exhausted', res.status);
      await sleep(wait);
    }
  }

  const next = (link: string | null): string | null => /<([^>]+)>;\s*rel="next"/.exec(link ?? '')?.[1] ?? null;

  return {
    async request<T>(method: string, path: string, body?: unknown) {
      const res = await send(method, `${api}${path}`, body);
      return (res.status === 204 ? null : await res.json()) as T;
    },
    async paginate<T>(path: string, itemsKey?: string) {
      const out: T[] = [];
      let url: string | null = `${api}${path}`;
      while (url) {
        const res = await send('GET', url);
        const json = (await res.json()) as unknown;
        const items = itemsKey ? (json as Record<string, unknown>)[itemsKey] : json;
        if (!Array.isArray(items)) throw new GithubError('github_unexpected_response', res.status);
        out.push(...(items as T[]));
        url = next(res.headers.get('link'));
      }
      return out;
    },
    async paginateChunk<T>(path: string, maxPages: number) {
      const items: T[] = [];
      let url: string | null = `${api}${path}`;
      for (let page = 0; url && page < maxPages; page++) {
        const res = await send('GET', url);
        const json = (await res.json()) as unknown;
        if (!Array.isArray(json)) throw new GithubError('github_unexpected_response', res.status);
        items.push(...(json as T[]));
        url = next(res.headers.get('link'));
      }
      return { items, more: url !== null };
    },
    async graphql<T>(query: string, variables?: Record<string, unknown>) {
      const res = await send('POST', `${api}/graphql`, { query, variables });
      const json = (await res.json()) as { data?: T; errors?: unknown[] };
      if (json.errors?.length || !json.data) throw new GithubError('github_graphql_error', res.status);
      return json.data;
    },
  };
}
