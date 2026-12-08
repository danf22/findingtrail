import { describe, expect, it } from 'vitest';
import { fakeFetch, jsonRes } from '../testing/fakeGithub';
import { createGithubClient, GithubError } from './client';

const make = (routes: Parameters<typeof fakeFetch>[0], extra: { now?: () => number } = {}) => {
  const f = fakeFetch(routes);
  const sleeps: number[] = [];
  const client = createGithubClient({ fetch: f.fetch, token: async () => 'tok', sleep: async (ms) => void sleeps.push(ms), ...extra });
  return { ...f, client, sleeps };
};
const link = (n: number) => ({ link: `<https://api.github.com/items?page=${n}>; rel="next", <https://api.github.com/items?page=9>; rel="last"` });

describe('paginate', () => {
  it('follows Link headers over 3 pages', async () => {
    const { client, calls } = make({
      'GET /items': (c) =>
        c.url.endsWith('page=3')
          ? jsonRes([{ id: 5 }])
          : c.url.endsWith('page=2')
            ? jsonRes([{ id: 3 }, { id: 4 }], { headers: link(3) })
            : jsonRes([{ id: 1 }, { id: 2 }], { headers: link(2) }),
    });
    const out = await client.paginate<{ id: number }>('/items');
    expect(out.map((i) => i.id)).toEqual([1, 2, 3, 4, 5]);
    expect(calls).toHaveLength(3);
    expect(calls.every((c) => c.auth === 'Bearer tok')).toBe(true);
  });
  it('reads items from an object key', async () => {
    const { client } = make({ 'GET /r': () => jsonRes({ total_count: 1, repositories: [{ id: 1 }] }) });
    expect(await client.paginate('/r', 'repositories')).toEqual([{ id: 1 }]);
  });
});

describe('rate limits and retries', () => {
  it('honors Retry-After on 429', async () => {
    const { client, sleeps } = make({ 'GET /x': (_c, n) => (n === 1 ? new Response('', { status: 429, headers: { 'retry-after': '7' } }) : jsonRes({ ok: 1 })) });
    expect(await client.request('GET', '/x')).toEqual({ ok: 1 });
    expect(sleeps).toEqual([7000]);
  });
  it('waits until x-ratelimit-reset on a 403 with no remaining quota', async () => {
    const now = 1_000_000_000;
    const reset = String(now / 1000 + 30);
    const { client, sleeps } = make(
      { 'GET /x': (_c, n) => (n === 1 ? new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset } }) : jsonRes({ ok: 1 })) },
      { now: () => now },
    );
    await client.request('GET', '/x');
    expect(sleeps).toEqual([30_000]);
  });
  it('treats a plain 403 as forbidden without retrying', async () => {
    const { client, calls } = make({ 'GET /x': () => new Response('nope', { status: 403 }) });
    await expect(client.request('GET', '/x')).rejects.toMatchObject({ code: 'github_forbidden', status: 403 });
    expect(calls).toHaveLength(1);
  });
  it('backs off exponentially on 5xx and gives up after 5 attempts without leaking the body', async () => {
    const { client, calls, sleeps } = make({ 'GET /x': () => new Response('comment body here', { status: 502 }) });
    const err = (await client.request('GET', '/x').catch((e) => e)) as GithubError;
    expect(err).toBeInstanceOf(GithubError);
    expect(err.code).toBe('github_retries_exhausted');
    expect(err.message).not.toContain('comment body');
    expect(calls).toHaveLength(5);
    expect(sleeps).toEqual([1000, 2000, 4000, 8000]);
  });
  it('gives up when the required wait exceeds the cap', async () => {
    const { client } = make({ 'GET /x': () => new Response('', { status: 429, headers: { 'retry-after': '3600' } }) });
    await expect(client.request('GET', '/x')).rejects.toMatchObject({ code: 'github_rate_limited' });
  });
});

describe('graphql', () => {
  it('returns data and fails on errors', async () => {
    const ok = make({ 'POST /graphql': () => jsonRes({ data: { a: 1 } }) });
    expect(await ok.client.graphql('query{a}')).toEqual({ a: 1 });
    const bad = make({ 'POST /graphql': () => jsonRes({ errors: [{ message: 'x' }] }) });
    await expect(bad.client.graphql('query{a}')).rejects.toMatchObject({ code: 'github_graphql_error' });
  });
});
