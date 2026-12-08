import { createVerify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fakeFetch, jsonRes, keys } from '../testing/fakeGithub';
import { createAppJwt, createInstallationTokens } from './auth';

const decode = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

describe('createAppJwt', () => {
  it('has iss, backdated iat, 9-minute lifetime and a valid RS256 signature', () => {
    const now = 1_700_000_000_000;
    const [h, b, s] = createAppJwt('123', keys.privateKey, now).split('.') as [string, string, string];
    expect(decode(h)).toEqual({ alg: 'RS256', typ: 'JWT' });
    const claims = decode(b);
    expect(claims.iss).toBe('123');
    expect(claims.iat).toBe(now / 1000 - 60);
    expect(claims.exp).toBe(now / 1000 + 9 * 60);
    expect(createVerify('RSA-SHA256').update(`${h}.${b}`).verify(keys.publicKey, Buffer.from(s, 'base64url'))).toBe(true);
  });
});

describe('installation tokens', () => {
  it('caches and refreshes 5 minutes before expiry', async () => {
    let now = Date.parse('2026-01-01T00:00:00Z');
    let n = 0;
    const { fetch, calls } = fakeFetch({
      'POST /app/installations/7/access_tokens': () =>
        jsonRes({ token: `t${++n}`, expires_at: new Date(now + 60 * 60_000).toISOString() }, { status: 201 }),
    });
    const tokens = createInstallationTokens({ appId: '1', privateKey: keys.privateKey, fetch, now: () => now });
    expect(await tokens.get(7)).toBe('t1');
    now += 54 * 60_000;
    expect(await tokens.get(7)).toBe('t1');
    now += 2 * 60_000; // 4 minutes left: inside the refresh margin
    expect(await tokens.get(7)).toBe('t2');
    expect(calls).toHaveLength(2);
    expect(calls[0]!.auth).toMatch(/^Bearer ey/);
  });
  it('fails without echoing the response', async () => {
    const { fetch } = fakeFetch({ 'POST /app': () => new Response('secret detail', { status: 401 }) });
    const tokens = createInstallationTokens({ appId: '1', privateKey: keys.privateKey, fetch });
    await expect(tokens.get(1)).rejects.toThrow('installation_token_401');
  });
});
