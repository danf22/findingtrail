import { parseSlackWebhookUrl } from './validate';
import type { SlackMessage } from './message';
/** Outcome of one post. Never carries the URL or any upstream text. */
export type PostResult = { ok: true } | { ok: false; status: number; retryAfterSec?: number; code?: 'network' | 'invalid_url' };
const TIMEOUT_MS = 5000;
/** Posts one message to a Slack incoming webhook. Re-validates the URL, refuses redirects and never throws. */
export async function postToSlack(url: string, message: SlackMessage, fetchFn: typeof fetch = fetch): Promise<PostResult> {
  if (!parseSlackWebhookUrl(url)) return { ok: false, status: 0, code: 'invalid_url' };
  try {
    const res = await fetchFn(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(message),
    });
    if (res.status >= 200 && res.status < 300) return { ok: true };
    const out: PostResult = { ok: false, status: res.status };
    if (res.status === 429) {
      const raw = res.headers.get('retry-after');
      const n = raw === null || raw.trim() === '' ? NaN : Number(raw);
      if (Number.isFinite(n) && n >= 0) out.retryAfterSec = n;
    }
    return out;
  } catch {
    return { ok: false, status: 0, code: 'network' };
  }
}
