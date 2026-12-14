import { describe, expect, it } from 'vitest';
import { postToSlack } from './slack';
import { buildTestMessage } from './message';
const URL_OK = 'https://hooks.slack.com' + '/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX';
const fakeFetch = (res: () => Response | Promise<Response>) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return res();
  }) as unknown as typeof fetch;
  return { f, calls };
};
describe('postToSlack', () => {
  it('posts JSON with redirect error and a timeout signal', async () => {
    const s = fakeFetch(() => new Response('ok', { status: 200 }));
    expect(await postToSlack(URL_OK, buildTestMessage(), s.f)).toEqual({ ok: true });
    expect(s.calls[0].url).toBe(URL_OK);
    expect(s.calls[0].init.redirect).toBe('error');
    expect(s.calls[0].init.signal).toBeInstanceOf(AbortSignal);
    expect(s.calls[0].init.method).toBe('POST');
  });
  it('treats a 429 without Retry-After as unknown', async () => {
    expect(await postToSlack(URL_OK, buildTestMessage(), fakeFetch(() => new Response('', { status: 429 })).f)).toEqual({ ok: false, status: 429 });
  });

  it('maps 429 with Retry-After, 500 and a thrown error', async () => {
    expect(await postToSlack(URL_OK, buildTestMessage(), fakeFetch(() => new Response('', { status: 429, headers: { 'retry-after': '3' } })).f)).toEqual({ ok: false, status: 429, retryAfterSec: 3 });
    expect(await postToSlack(URL_OK, buildTestMessage(), fakeFetch(() => new Response('boom', { status: 500 })).f)).toEqual({ ok: false, status: 500 });
    const thrown = await postToSlack(URL_OK, buildTestMessage(), fakeFetch(() => Promise.reject(new Error(`failed ${URL_OK}`))).f);
    expect(thrown).toEqual({ ok: false, status: 0, code: 'network' });
  });
  it('never puts the URL in the result and refuses an invalid URL without calling fetch', async () => {
    const s = fakeFetch(() => new Response('x', { status: 404 }));
    expect(JSON.stringify(await postToSlack(URL_OK, buildTestMessage(), s.f))).not.toContain('hooks.slack.com');
    const bad = fakeFetch(() => new Response('ok'));
    expect(await postToSlack('https://evil.io/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX', buildTestMessage(), bad.f)).toEqual({ ok: false, status: 0, code: 'invalid_url' });
    expect(bad.calls).toHaveLength(0);
  });
});
