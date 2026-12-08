import { createHmac, timingSafeEqual } from 'node:crypto';

const PREFIX = 'sha256=';

/** Validates `X-Hub-Signature-256` against the raw request bytes. Missing or malformed headers are rejected. */
export function verifySignature(rawBody: Uint8Array, header: string | undefined, secret: string): boolean {
  if (!header || !secret || !header.startsWith(PREFIX)) return false;
  const given = header.slice(PREFIX.length);
  if (!/^[0-9a-f]{64}$/i.test(given)) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(given, 'hex'));
}

const STATE_CONTEXT = 'connect-state';
const STATE_TTL_MS = 10 * 60 * 1000;
const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');
const mac = (secret: string, payload: string) =>
  createHmac('sha256', secret).update(`${STATE_CONTEXT}.${payload}`).digest();

/** Signed, 10-minute state that ties the GitHub install redirect to the admin who started it. */
export function signState(secret: string, userId: string, now = Date.now()): string {
  const payload = b64(JSON.stringify({ userId, exp: now + STATE_TTL_MS }));
  return `${payload}.${b64(mac(secret, payload))}`;
}

/** Returns the user id inside a valid, unexpired state, otherwise null. */
export function verifyState(secret: string, state: string, now = Date.now()): string | null {
  const parts = state.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [payload, sig] = parts as [string, string];
  const expected = mac(secret, payload);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(expected, given)) return null;
  try {
    const { userId, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      userId?: unknown;
      exp?: unknown;
    };
    if (typeof userId !== 'string' || typeof exp !== 'number' || exp < now) return null;
    return userId;
  } catch {
    return null;
  }
}
