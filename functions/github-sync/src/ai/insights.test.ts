import { describe, expect, it } from 'vitest';
import { GUARDRAIL_BLOCKED_INPUT_MESSAGE, GUARDRAIL_BLOCKED_OUTPUT_MESSAGE } from '@findingtrail/domain';
import { awsError, aiCtx, aiSeed, COMMENT_TEXT, fakeModel, fakeResponses, intervened, NOW, SECRET, TEST_GUARDRAIL, userText } from '../testing/aiFixtures';
import { runInsights } from './insights';
const opts = { trigger: 'manual' as const, requestedBy: 'u1', deadline: NOW + 250_000, filters: {} };
const valid = JSON.stringify({
  summary: 'Aikido is noisy.',
  tools: [
    { tool: 'aikido', effectiveness: 'medium', noise: 'some', falsePositiveSignals: [], autofixAcceptance: null, strengths: ['fast'], weaknesses: [], recommendations: [] },
    { tool: 'not-a-tool', effectiveness: 'high', noise: '', falsePositiveSignals: [], autofixAcceptance: null, strengths: [], weaknesses: [], recommendations: [] },
  ],
  comparison: { ranking: [], notes: '' },
  recommendations: ['Tune rules'],
  developers: [{ login: 'alice', summary: 'Opens most PRs' }],
});
describe('runInsights', () => {
  it('stores the validated report with server-computed metrics and drops unknown tools', async () => {
    const model = fakeModel(() => valid);
    const { ctx, backend } = aiCtx(aiSeed(), model);
    const out = await runInsights(ctx, ctx.bedrock!, opts);
    expect(out.status).toBe('succeeded');
    expect(model.requests).toHaveLength(1);
    expect(model.requests[0].inferenceConfig.maxTokens).toBeGreaterThanOrEqual(8192);
    const run = backend.rows('ai_runs')[0];
    const report = run.report as { tools: { tool: string }[]; metrics: { tool: string; threads: number }[] };
    expect(report.tools.map((t) => t.tool)).toEqual(['aikido']);
    expect(report.metrics.map((m) => m.tool).sort()).toEqual(['aikido', 'snyk']);
    expect(run).toMatchObject({ kind: 'insights', status: 'succeeded', input_tokens: 100, output_tokens: 20 });
  });
  it('repairs invalid JSON with one more call', async () => {
    const model = fakeModel((_r, n) => (n === 1 ? 'not json at all' : valid));
    const { ctx, backend } = aiCtx(aiSeed(), model);
    const out = await runInsights(ctx, ctx.bedrock!, opts);
    expect(out.status).toBe('succeeded');
    expect(model.requests).toHaveLength(2);
    expect((model.requests[1].messages[0].content[0] as { text: string }).text).toContain('previous reply could not be used');
    expect(backend.rows('ai_runs')[0]).toMatchObject({ input_tokens: 200, output_tokens: 40 });
  });
  it('fails with an error code and no report when the output is invalid twice', async () => {
    const model = fakeModel(() => '{"summary": ""}');
    const { ctx, backend } = aiCtx(aiSeed(), model);
    const out = await runInsights(ctx, ctx.bedrock!, opts);
    expect(out).toMatchObject({ status: 'failed', errorCode: 'invalid_model_output', report: null });
    expect(model.requests).toHaveLength(2);
    expect(backend.rows('ai_runs')[0]).toMatchObject({ status: 'failed', error_code: 'invalid_model_output', report: null });
  });
  it('treats max_tokens as invalid output', async () => {
    const send = async () => ({ output: { message: { content: [{ text: valid }] } }, stopReason: 'max_tokens', usage: {} });
    const { ctx } = aiCtx(aiSeed(), fakeModel(() => valid));
    ctx.bedrock = (await import('./bedrock')).createBedrockInvoker({ guardrail: TEST_GUARDRAIL, send });
    expect((await runInsights(ctx, ctx.bedrock, opts)).errorCode).toBe('invalid_model_output');
  });
  it('fails with no_data when the filters match nothing, without calling the model', async () => {
    const model = fakeModel(() => valid);
    const { ctx } = aiCtx(aiSeed(), model);
    const out = await runInsights(ctx, ctx.bedrock!, { ...opts, filters: { repo: 'none/none' } });
    expect(out).toMatchObject({ status: 'failed', errorCode: 'no_data' });
    expect(model.requests).toHaveLength(0);
  });
  it('maps a denied call to model_access_denied', async () => {
    const { ctx } = aiCtx(aiSeed(), fakeModel(() => awsError('AccessDeniedException')));
    expect((await runInsights(ctx, ctx.bedrock!, opts)).errorCode).toBe('model_access_denied');
  });
  it('guards the data, keeps the repair request outside the guard and the system prompt as plain text', async () => {
    const model = fakeModel((_r, n) => (n === 1 ? 'not json at all' : valid));
    const { ctx } = aiCtx(aiSeed(), model);
    await runInsights(ctx, ctx.bedrock!, opts);
    const [first, second] = model.requests;
    for (const r of model.requests) expect(r.guardrailConfig).toEqual({ guardrailIdentifier: 'gr-test', guardrailVersion: '1', trace: 'disabled' });
    expect(first.messages[0].content).toHaveLength(1);
    expect(second.messages[0].content).toHaveLength(2);
    expect(second.messages[0].content[1]).toEqual({ guardContent: { text: { text: userText(first) } } });
    expect(userText(second)).toBe(userText(first));
    expect(first.system[0]).toHaveProperty('text');
  });
  it.each([
    ['input', GUARDRAIL_BLOCKED_INPUT_MESSAGE, { blockedInput: 1, blockedOutput: 0 }],
    ['output', GUARDRAIL_BLOCKED_OUTPUT_MESSAGE, { blockedInput: 0, blockedOutput: 1 }],
  ])('fails with guardrail_intervened on a blocked %s, without a repair call or a report', async (_d, text, counts) => {
    const model = fakeResponses(() => intervened(text));
    const { ctx, backend, logs } = aiCtx(aiSeed(), model);
    const out = await runInsights(ctx, ctx.bedrock!, opts);
    expect(out).toMatchObject({ status: 'failed', errorCode: 'guardrail_intervened', report: null });
    expect(model.requests).toHaveLength(1);
    const run = backend.rows('ai_runs')[0];
    expect(run).toMatchObject({ status: 'failed', error_code: 'guardrail_intervened', report: null });
    expect((run.stats as { guardrail: object }).guardrail).toMatchObject({ ...counts, policies: { unknown: 1 } });
    const stored = JSON.stringify([run, logs]);
    for (const forbidden of [COMMENT_TEXT, SECRET, text]) expect(stored).not.toContain(forbidden);
  });
  it('uses a masked answer normally and stores the mask count', async () => {
    const model = fakeResponses(() => intervened(valid));
    const { ctx, backend } = aiCtx(aiSeed(), model);
    const out = await runInsights(ctx, ctx.bedrock!, opts);
    expect(out.status).toBe('succeeded');
    expect((backend.rows('ai_runs')[0].stats as { guardrail: { masked: number } }).guardrail.masked).toBe(1);
  });
});
