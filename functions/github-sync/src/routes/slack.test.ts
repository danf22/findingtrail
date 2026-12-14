import { describe, expect, it } from 'vitest';
import { createHandler, type Deps } from '../handler';
import { fakeDb } from '../testing/fakeDb';
import { keys } from '../testing/fakeGithub';
import { fakeSlack, fakeStore, HOOK, NOW } from '../testing/slackFixtures';
const jwtFor = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.s`;
const OTHER = 'https://hooks.slack.com' + '/services/T11111111/B11111111/YYYYYYYYYYYYYYYYYYYYYYYY';
function setup(o: { whoami?: unknown; store?: string | null; noStore?: boolean } = {}) {
  const backend = fakeDb({ app_config: [{ id: 'singleton', slack_enabled: true, slack_connected_at: '2026-01-01T00:00:00Z' }] });
  const user = fakeDb({}, { whoami: o.whoami });
  const slack = fakeSlack();
  const store = fakeStore(o.store === undefined ? HOOK : o.store);
  const logs: Record<string, unknown>[] = [];
  const deps: Deps = {
    secrets: async () => ({ appId: '1', privateKey: keys.privateKey, webhookSecret: 's' }),
    service: async () => backend.db,
    user: async () => user.db,
    fetch: slack.fetch,
    appSlug: 'app',
    now: () => NOW,
    log: (e) => logs.push(e),
    slackWebhook: o.noStore ? undefined : store,
  };
  return { handler: createHandler(deps), backend, slack, store, logs };
}
const call = (h: ReturnType<typeof setup>['handler'], method: string, path: string, token: string | undefined, body?: unknown) =>
  h({ requestContext: { http: { method, path } }, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
const parse = (r: { body: string }) => JSON.parse(r.body);
const cfg = (s: ReturnType<typeof setup>) => s.backend.rows('app_config')[0];
describe('Slack routes', () => {
  it('401 without a token, 405 for the wrong method', async () => {
    const s = setup();
    for (const [m, p] of [['GET', '/slack/status'], ['POST', '/slack/test']]) expect((await call(s.handler, m, p, undefined)).statusCode).toBe(401);
    expect((await call(s.handler, 'POST', '/slack/status', jwtFor('u'))).statusCode).toBe(405);
    expect((await call(s.handler, 'GET', '/slack/test', jwtFor('u'))).statusCode).toBe(405);
    expect((await call(s.handler, 'GET', '/slack/connect', jwtFor('u'))).statusCode).toBe(405);
  });
  it('403 for a non-admin on every route; the auditor may only read the status', async () => {
    const s = setup({ whoami: { is_admin: false } });
    for (const [m, p] of [['GET', '/slack/status'], ['POST', '/slack/connect'], ['POST', '/slack/test'], ['POST', '/slack/disconnect']]) expect((await call(s.handler, m, p, jwtFor('u'), {})).statusCode).toBe(403);
    const a = setup({ whoami: { is_admin: false, is_auditor: true } });
    expect((await call(a.handler, 'GET', '/slack/status', jwtFor('u'))).statusCode).toBe(200);
    for (const p of ['/slack/connect', '/slack/test', '/slack/disconnect']) expect((await call(a.handler, 'POST', p, jwtFor('u'), { url: OTHER })).statusCode).toBe(403);
    expect(a.slack.calls).toHaveLength(0);
    expect(a.store.value).toBe(HOOK);
  });
  it('status returns the last 4 characters only, never the URL', async () => {
    const s = setup();
    const r = await call(s.handler, 'GET', '/slack/status', jwtFor('u'));
    expect(parse(r)).toEqual({ configured: true, last4: 'XXXX', connectedAt: '2026-01-01T00:00:00Z' });
    expect(r.body).not.toContain('hooks.slack.com');
    expect(parse(await call(setup({ store: null }).handler, 'GET', '/slack/status', jwtFor('u')))).toEqual({ configured: false, last4: null, connectedAt: null });
  });
  it('connect rejects an invalid URL with 400 and stores nothing', async () => {
    const s = setup({ store: null });
    for (const url of ['http://hooks.slack.com' + '/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX', 'https://evil.io/x', 5, undefined]) {
      const r = await call(s.handler, 'POST', '/slack/connect', jwtFor('u'), { url });
      expect(r.statusCode).toBe(400);
      expect(parse(r)).toEqual({ error: 'invalid_webhook_url' });
    }
    expect(s.store.value).toBeNull();
  });
  it('connect stores the URL, answers without it, logs without it and keeps the switch', async () => {
    const s = setup({ store: null });
    const r = await call(s.handler, 'POST', '/slack/connect', jwtFor('u'), { url: OTHER });
    expect(r.statusCode).toBe(200);
    expect(parse(r)).toEqual({ configured: true, last4: 'YYYY', connectedAt: new Date(NOW).toISOString() });
    expect(s.store.value).toBe(OTHER);
    expect(cfg(s)).toMatchObject({ slack_enabled: true, slack_connected_at: new Date(NOW).toISOString() });
    expect(JSON.stringify([r, s.logs])).not.toContain('hooks.slack.com');
  });
  it('connect answers 503 when the store is not wired', async () => {
    const r = await call(setup({ noStore: true }).handler, 'POST', '/slack/connect', jwtFor('u'), { url: OTHER });
    expect(r.statusCode).toBe(503);
    expect(parse(r)).toEqual({ error: 'slack_not_configured' });
  });
  it('test sends exactly one fixed message to the stored URL', async () => {
    const s = setup();
    const r = await call(s.handler, 'POST', '/slack/test', jwtFor('u'), {});
    expect(r.statusCode).toBe(200);
    expect(s.slack.calls).toHaveLength(1);
    expect(s.slack.calls[0].url).toBe(HOOK);
    expect(s.slack.calls[0].body.text).toContain('test message');
  });
  it('test answers 412 without a webhook and 502 with a fixed code on failure', async () => {
    expect(parse(await call(setup({ store: null }).handler, 'POST', '/slack/test', jwtFor('u'), {}))).toEqual({ error: 'slack_not_connected' });
    for (const bad of [() => new Response('upstream detail', { status: 500 }), () => Promise.reject(new Error(`x ${HOOK}`))]) {
      const s = setup();
      s.slack.responses.push(bad);
      const r = await call(s.handler, 'POST', '/slack/test', jwtFor('u'), {});
      expect(r.statusCode).toBe(502);
      expect(parse(r)).toEqual({ error: 'slack_failed' });
      expect(JSON.stringify([r, s.logs])).not.toContain('hooks.slack.com');
      expect(JSON.stringify([r, s.logs])).not.toContain('upstream detail');
    }
  });
  it('disconnect removes the webhook and switches notifications off', async () => {
    const s = setup();
    const r = await call(s.handler, 'POST', '/slack/disconnect', jwtFor('u'), {});
    expect(r.statusCode).toBe(200);
    expect(s.store.value).toBeNull();
    expect(cfg(s)).toMatchObject({ slack_enabled: false, slack_connected_at: null });
  });
});
