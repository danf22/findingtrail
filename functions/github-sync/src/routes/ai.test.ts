import { describe, expect, it } from 'vitest';
import { GUARDRAIL_BLOCKED_INPUT_MESSAGE } from '@findingtrail/domain';
import { awsError, aiSeed, COMMENT_TEXT, fakeModel, fakeResponses, intervened, invokerFor, NOW, SECRET, userText, type FakeModel } from '../testing/aiFixtures';
import { createHandler, type Deps } from '../handler';
import { fakeDb } from '../testing/fakeDb';
import { keys } from '../testing/fakeGithub';
const jwtFor = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.s`;
const insightsJson = JSON.stringify({ summary: 'ok', tools: [], comparison: { ranking: [], notes: '' }, recommendations: ['r'], developers: [] });
function setup(opts: { guardrail?: { id: string; version: string } | null; model?: FakeModel | null; seed?: ReturnType<typeof aiSeed>; whoami?: unknown } = {}) {
  const backend = fakeDb(opts.seed ?? aiSeed());
  const user = fakeDb({}, { whoami: opts.whoami });
  const logs: Record<string, unknown>[] = [];
  const model = opts.model === undefined ? fakeModel(() => insightsJson) : opts.model;
  const deps: Deps = {
    secrets: async () => ({ appId: '1', privateKey: keys.privateKey, webhookSecret: 's' }),
    service: async () => backend.db,
    user: async () => user.db,
    fetch: (async () => {
      throw new Error('network is not allowed in tests');
    }) as unknown as typeof fetch,
    appSlug: 'app',
    bedrock: model ? invokerFor(model) : undefined,
    guardrail: opts.guardrail === undefined ? { id: 'gr-test', version: '1' } : opts.guardrail,
    now: () => NOW,
    log: (e) => logs.push(e),
  };
  return { handler: createHandler(deps), backend, logs, model };
}
const call = (h: ReturnType<typeof setup>['handler'], path: string, token: string | undefined, body?: unknown) =>
  h({ requestContext: { http: { method: 'POST', path } }, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
const parse = (r: { body: string }) => JSON.parse(r.body);
describe('AI routes', () => {
  it('401 without a token and 403 for a non-admin, without touching the model', async () => {
    const s = setup({ whoami: { is_admin: false } });
    expect((await call(s.handler, '/ai/insights', undefined, {})).statusCode).toBe(401);
    for (const p of ['/ai/test', '/ai/classify', '/ai/insights']) expect((await call(s.handler, p, jwtFor('u1'), {})).statusCode).toBe(403);
    expect(s.model!.requests).toHaveLength(0);
  });
  it('405 for GET', async () => {
    const s = setup();
    const r = await s.handler({ requestContext: { http: { method: 'GET', path: '/ai/test' } }, headers: {} });
    expect(r.statusCode).toBe(405);
  });
  it('503 when Bedrock is not configured', async () => {
    const s = setup({ model: null });
    const r = await call(s.handler, '/ai/classify', jwtFor('u1'), {});
    expect([r.statusCode, parse(r)]).toEqual([503, { error: 'ai_unavailable' }]);
  });
  it('test: answers with usage, uses a requested allow-listed model and rejects others', async () => {
    const s = setup({ model: fakeModel(() => 'OK', { inputTokens: 9, outputTokens: 1 }) });
    const r = await call(s.handler, '/ai/test', jwtFor('u1'), { modelId: 'us.anthropic.claude-sonnet-4-6' });
    expect(r.statusCode).toBe(200);
    expect(parse(r)).toEqual({ modelId: 'us.anthropic.claude-sonnet-4-6', latencyMs: 50, inputTokens: 9, outputTokens: 1 });
    expect(s.model!.requests[0].modelId).toBe('us.anthropic.claude-sonnet-4-6');
    expect(s.model!.requests[0].inferenceConfig.maxTokens).toBe(256);
    expect(s.backend.rows('ai_runs')[0]).toMatchObject({ kind: 'test', status: 'succeeded' });
    expect((await call(s.handler, '/ai/test', jwtFor('u1'), { modelId: 'anthropic.evil' })).statusCode).toBe(400);
  });
  it('test: Ergo gets at least 8192 output tokens', async () => {
    const s = setup({ model: fakeModel(() => 'OK') });
    await call(s.handler, '/ai/test', jwtFor('u1'), {});
    expect(s.model!.requests[0].modelId).toBe('us.amazon.ergo-1.0');
    expect(s.model!.requests[0].inferenceConfig.maxTokens).toBeGreaterThanOrEqual(8192);
  });
  it('insights: 200 with a run id, 400 for bad filters', async () => {
    const s = setup();
    const ok = await call(s.handler, '/ai/insights', jwtFor('u1'), { repo: 'acme/a', from: '2026-01-01', to: '2026-02-01' });
    expect(ok.statusCode).toBe(200);
    expect(parse(ok).status).toBe('succeeded');
    expect(s.backend.rows('ai_runs')[0]).toMatchObject({ filters: { repo: 'acme/a', from: '2026-01-01', to: '2026-02-01' } });
    for (const body of [{ from: '01/02/2026' }, { to: '2026-13-45' }, { repo: 5 }, { repo: '' }]) {
      expect((await call(s.handler, '/ai/insights', jwtFor('u1'), body)).statusCode).toBe(400);
    }
  });
  it('409 while a recent run is in progress, but not once it is stale', async () => {
    const running = (at: string) => ({ id: 'r1', kind: 'insights', status: 'running', created_at: at });
    const s = setup({ seed: aiSeed({ ai_runs: [running(new Date(NOW - 60_000).toISOString())] }) });
    const r = await call(s.handler, '/ai/insights', jwtFor('u1'), {});
    expect([r.statusCode, parse(r)]).toEqual([409, { error: 'run_in_progress' }]);
    expect(s.model!.requests).toHaveLength(0);
    const stale = setup({ seed: aiSeed({ ai_runs: [running(new Date(NOW - 11 * 60_000).toISOString())] }) });
    expect((await call(stale.handler, '/ai/insights', jwtFor('u1'), {})).statusCode).toBe(200);
  });
  it('424 on access denied, 429 on throttling, 502 on other model errors', async () => {
    const codes: [string, number][] = [['AccessDeniedException', 424], ['ThrottlingException', 429], ['ValidationException', 502]];
    for (const [name, status] of codes) {
      const s = setup({ model: fakeModel(() => awsError(name)) });
      expect((await call(s.handler, '/ai/insights', jwtFor('u1'), {})).statusCode).toBe(status);
    }
  });
  it('classify: 200 with stats, partial included', async () => {
    const s = setup({
      model: fakeModel((r) => {
        const data = JSON.parse(userText(r).split('\n')[1]) as { threads: { id: string }[] };
        return JSON.stringify({ classifications: data.threads.map((t) => ({ id: t.id, label: 'fixed', confidence: 1 })) });
      }),
    });
    const r = await call(s.handler, '/ai/classify', jwtFor('u1'), {});
    expect(r.statusCode).toBe(200);
    expect(parse(r)).toMatchObject({ status: 'succeeded', stats: { classified: 4, skipped: 0, remaining: 0 } });
  });
  it('logs only ids, status and counts: no comment text, secrets or prompts', async () => {
    const s = setup();
    await call(s.handler, '/ai/insights', jwtFor('u1'), {});
    await call(s.handler, '/ai/classify', jwtFor('u1'), {});
    const text = JSON.stringify(s.logs);
    for (const forbidden of [COMMENT_TEXT, SECRET, 'DATA (JSON', 'untrusted', 'scanner says injection']) expect(text).not.toContain(forbidden);
    expect(s.logs.filter((l) => l.event === 'ai_run').length).toBeGreaterThan(0);
    expect(s.logs.find((l) => l.event === 'ai_run')).toEqual({
      correlationId: expect.any(String),
      event: 'ai_run',
      kind: expect.any(String),
      modelId: 'us.amazon.ergo-1.0',
      status: expect.any(String),
      inputTokens: expect.any(Number),
      outputTokens: expect.any(Number),
      ms: expect.any(Number),
    });
  });
});
describe('guardrail', () => {
  it('test: a blocked call answers 422 and stores the error code, with one send', async () => {
    const s = setup({ model: fakeResponses(() => intervened(GUARDRAIL_BLOCKED_INPUT_MESSAGE)) });
    const r = await call(s.handler, '/ai/test', jwtFor('u1'), {});
    expect([r.statusCode, parse(r)]).toEqual([422, { error: 'guardrail_intervened' }]);
    expect(s.model!.requests).toHaveLength(1);
    expect(s.backend.rows('ai_runs')[0]).toMatchObject({ kind: 'test', status: 'failed', error_code: 'guardrail_intervened' });
    expect(JSON.stringify(r)).not.toContain(GUARDRAIL_BLOCKED_INPUT_MESSAGE);
  });
  it('insights: a blocked call answers 422', async () => {
    const s = setup({ model: fakeResponses(() => intervened(GUARDRAIL_BLOCKED_INPUT_MESSAGE)) });
    const r = await call(s.handler, '/ai/insights', jwtFor('u1'), {});
    expect([r.statusCode, parse(r)]).toEqual([422, { error: 'guardrail_intervened' }]);
  });
  it('every request of test, insights and classify carries the guardrail and guards the user text', async () => {
    const s = setup();
    for (const p of ['/ai/test', '/ai/insights', '/ai/classify']) await call(s.handler, p, jwtFor('u1'), {});
    expect(s.model!.requests.length).toBeGreaterThanOrEqual(3);
    for (const r of s.model!.requests) {
      expect(r.guardrailConfig).toEqual({ guardrailIdentifier: 'gr-test', guardrailVersion: '1', trace: 'disabled' });
      expect(r.messages[0].content.some((b) => 'guardContent' in b)).toBe(true);
      expect(r.system.every((b) => 'text' in b)).toBe(true);
    }
  });
  const get = (h: ReturnType<typeof setup>['handler'], token?: string, method = 'GET') =>
    h({ requestContext: { http: { method, path: '/ai/guardrail' } }, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  it('GET /ai/guardrail: admin 200 with id, version and tier', async () => {
    const r = await get(setup().handler, jwtFor('u1'));
    expect([r.statusCode, parse(r)]).toEqual([200, { configured: true, id: 'gr-test', version: '1', tier: 'CLASSIC' }]);
  });
  it('GET /ai/guardrail: configured false when the environment has no guardrail', async () => {
    const r = await get(setup({ guardrail: null }).handler, jwtFor('u1'));
    expect([r.statusCode, parse(r)]).toEqual([200, { configured: false, id: null, version: null, tier: 'CLASSIC' }]);
  });
  it('GET /ai/guardrail: 401 without a token, 403 for a non-admin, 405 for POST', async () => {
    expect((await get(setup().handler)).statusCode).toBe(401);
    expect((await get(setup({ whoami: { is_admin: false } }).handler, jwtFor('u1'))).statusCode).toBe(403);
    expect((await get(setup().handler, jwtFor('u1'), 'POST')).statusCode).toBe(405);
  });
});
describe('scheduled events', () => {
  const insights = { source: 'aws.scheduler', task: 'insights' };
  const config = (on: boolean) => [{ id: 'singleton', ai_model_id: 'us.amazon.ergo-1.0', ai_schedule_enabled: on }];
  it('does nothing while ai_schedule_enabled is off', async () => {
    const s = setup({ seed: aiSeed({ app_config: config(false) }) });
    const r = await s.handler(insights);
    expect([r.statusCode, parse(r)]).toEqual([200, { skipped: true }]);
    expect(s.model!.requests).toHaveLength(0);
    expect(s.backend.rows('ai_runs')).toHaveLength(0);
  });
  it('runs classify then insights as the schedule when enabled', async () => {
    const s = setup({
      seed: aiSeed({ app_config: config(true) }),
      model: fakeModel((r) => {
        const user = userText(r);
        if (!user.includes('"threads":[{"id"')) return insightsJson;
        const data = JSON.parse(user.split('\n')[1]) as { threads: { id: string }[] };
        return JSON.stringify({ classifications: data.threads.map((t) => ({ id: t.id, label: 'other', confidence: 1 })) });
      }),
    });
    const r = await s.handler(insights);
    expect(parse(r)).toEqual({ classify: 'succeeded', insights: 'succeeded' });
    expect(s.backend.rows('ai_runs').map((x) => [x.kind, x.trigger, x.requested_by])).toEqual([
      ['classify', 'schedule', null],
      ['insights', 'schedule', null],
    ]);
  });
  it('keeps running the reconcile for the event without a task', async () => {
    const s = setup({ seed: aiSeed({ app_config: config(true) }) });
    const r = await s.handler({ source: 'aws.scheduler' });
    expect(r.statusCode).toBe(200);
    expect(s.model!.requests).toHaveLength(0);
    expect(s.backend.rows('ai_runs')).toHaveLength(0);
  });
});
