import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { signState, verifySignature, verifyState } from './signature';

const secret = 'whsec';
const body = Buffer.from('{"zen":"hi"}');
const sig = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');

describe('verifySignature', () => {
  it('accepts a valid signature', () => expect(verifySignature(body, sig, secret)).toBe(true));
  it('rejects a wrong secret', () => expect(verifySignature(body, sig, 'other')).toBe(false));
  it('rejects a tampered body', () => expect(verifySignature(Buffer.from('{"zen":"ho"}'), sig, secret)).toBe(false));
  it('rejects missing header', () => expect(verifySignature(body, undefined, secret)).toBe(false));
  it('rejects malformed prefix and length', () => {
    expect(verifySignature(body, sig.replace('sha256=', 'sha1='), secret)).toBe(false);
    expect(verifySignature(body, sig.slice(0, -2), secret)).toBe(false);
    expect(verifySignature(body, 'sha256=zz', secret)).toBe(false);
  });
});

describe('connect state', () => {
  const t0 = 1_000_000;
  it('round-trips the user id', () => expect(verifyState(secret, signState(secret, 'u1', t0), t0 + 1000)).toBe('u1'));
  it('expires after 10 minutes', () => {
    const s = signState(secret, 'u1', t0);
    expect(verifyState(secret, s, t0 + 10 * 60_000 - 1)).toBe('u1');
    expect(verifyState(secret, s, t0 + 10 * 60_000 + 1)).toBeNull();
  });
  it('rejects tampering and other keys', () => {
    const [p, m] = signState(secret, 'u1', t0).split('.') as [string, string];
    const forged = Buffer.from(JSON.stringify({ userId: 'admin', exp: t0 + 99_999_999 })).toString('base64url');
    expect(verifyState(secret, `${forged}.${m}`, t0)).toBeNull();
    expect(verifyState('other', `${p}.${m}`, t0)).toBeNull();
    expect(verifyState(secret, 'garbage', t0)).toBeNull();
  });
});
