import { generateKeyPairSync } from 'node:crypto';

export const keys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

export interface Call {
  method: string;
  url: string;
  auth: string | undefined;
  body?: string;
}
type Handler = (call: Call, n: number) => Response | Promise<Response>;

/** fetch double: routes by `METHOD path-prefix`, records calls. */
export function fakeFetch(routes: Record<string, Handler>) {
  const calls: Call[] = [];
  const counts: Record<string, number> = {};
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const call = { method, url, auth: headers.authorization, body: typeof init?.body === 'string' ? init.body : undefined };
    calls.push(call);
    const path = url.replace('https://api.github.com', '');
    const key = Object.keys(routes).find((k) => `${method} ${path}`.startsWith(k));
    if (!key) return new Response('{}', { status: 404 });
    counts[key] = (counts[key] ?? 0) + 1;
    return routes[key]!(call, counts[key]!);
  }) as typeof fetch;
  return { fetch: fn, calls };
}

export const jsonRes = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, ...init, headers: { 'content-type': 'application/json', ...(init.headers as object) } });
