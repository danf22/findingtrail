const PATH = /^\/services\/T[A-Z0-9]{8,12}\/B[A-Z0-9]{8,12}\/[A-Za-z0-9]{20,40}$/;
/**
 * Returns the webhook URL when it is a Slack incoming webhook (`https://hooks.slack.com/services/T../B../token`),
 * else null. Strict on purpose: the Lambda posts to whatever this accepts, so it must never accept another host,
 * credentials, a port, a query, a fragment or an encoded path.
 */
export function parseSlackWebhookUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 200 || /[\s?#%\\]/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname !== 'hooks.slack.com') return null;
  if (u.port || u.username || u.password || u.search || u.hash) return null;
  if (!PATH.test(u.pathname)) return null;
  // The canonical form must equal the input, so nothing was normalised away (for example a trailing dot or case).
  return u.href === raw ? raw : null;
}
