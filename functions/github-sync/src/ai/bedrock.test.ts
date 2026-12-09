import { afterEach, describe, expect, it, vi } from 'vitest';
import { GUARDRAIL_BLOCKED_INPUT_MESSAGE, GUARDRAIL_BLOCKED_OUTPUT_MESSAGE } from '@findingtrail/domain';
import { awsError, fakeModel, intervened, invokerFor, TEST_GUARDRAIL } from '../testing/aiFixtures';
import { AiError, createBedrockInvoker, defaultBedrock, GuardrailBlocked } from './bedrock';
const input = { modelId: 'us.amazon.ergo-1.0', system: 'SYS', user: 'USER', maxTokens: 123 };
describe('invokeModel', () => {
  it('sends maxTokens, system and user, and returns text and usage', async () => {
    const m = fakeModel(() => 'hello', { inputTokens: 7, outputTokens: 3 });
    const r = await invokerFor(m).invokeModel(input);
    expect(m.requests).toEqual([
      {
        modelId: 'us.amazon.ergo-1.0',
        system: [{ text: 'SYS' }],
        messages: [{ role: 'user', content: [{ guardContent: { text: { text: 'USER' } } }] }],
        inferenceConfig: { maxTokens: 123 },
        guardrailConfig: { guardrailIdentifier: 'gr-test', guardrailVersion: '1', trace: 'disabled' },
      },
    ]);
    expect(r).toEqual({ text: 'hello', inputTokens: 7, outputTokens: 3, latencyMs: 50, stopReason: 'end_turn' });
  });
  it('sends reasoning.effort to Ergo only', async () => {
    const send = async () => ({ output: { message: { content: [{ text: 'x' }] } }, stopReason: 'end_turn', usage: {} });
    const reqs: unknown[] = [];
    const inv = createBedrockInvoker({ guardrail: TEST_GUARDRAIL, send: async (r) => (reqs.push(r), send()) });
    await inv.invokeModel({ ...input, reasoningEffort: 'low' });
    await inv.invokeModel({ ...input, modelId: 'us.anthropic.claude-sonnet-4-6', reasoningEffort: 'low' });
    expect((reqs[0] as { additionalModelRequestFields?: unknown }).additionalModelRequestFields).toEqual({ reasoning: { effort: 'low' } });
    expect((reqs[1] as { additionalModelRequestFields?: unknown }).additionalModelRequestFields).toBeUndefined();
  });
  it('counts cached input tokens as input', async () => {
    const send = async () => ({
      output: { message: { content: [{ text: 'x' }] } },
      stopReason: 'end_turn',
      usage: { inputTokens: 4, outputTokens: 2, cacheReadInputTokens: 10, cacheWriteInputTokens: 900 },
    });
    expect((await createBedrockInvoker({ guardrail: TEST_GUARDRAIL, send }).invokeModel(input)).inputTokens).toBe(914);
  });
  it('ignores reasoning blocks and keeps only text blocks', async () => {
    const send = async () => ({
      output: { message: { content: [{ reasoningContent: { reasoningText: { text: 'thinking' } } }, { text: '{"a":1}' }] } },
      stopReason: 'end_turn',
      usage: { inputTokens: 1, outputTokens: 2 },
    });
    const r = await createBedrockInvoker({ guardrail: TEST_GUARDRAIL, send }).invokeModel(input);
    expect(r.text).toBe('{"a":1}');
  });
  it('retries throttling and then succeeds, with jittered backoff', async () => {
    const sleeps: number[] = [];
    const m = fakeModel((_r, n) => (n < 3 ? awsError('ThrottlingException') : 'ok'));
    const inv = createBedrockInvoker({ guardrail: TEST_GUARDRAIL, send: m.send, sleep: async (ms) => void sleeps.push(ms), random: () => 0.5 });
    expect((await inv.invokeModel(input)).text).toBe('ok');
    expect(m.requests).toHaveLength(3);
    expect(sleeps).toEqual([250, 500]);
  });
  it.each(['ServiceUnavailableException', 'ModelTimeoutException'])('retries %s', async (name) => {
    const m = fakeModel((_r, n) => (n < 2 ? awsError(name) : 'ok'));
    expect((await invokerFor(m).invokeModel(input)).text).toBe('ok');
    expect(m.requests).toHaveLength(2);
  });
  it('gives up after 4 attempts with a throttled error', async () => {
    const m = fakeModel(() => awsError('ThrottlingException'));
    await expect(invokerFor(m).invokeModel(input)).rejects.toMatchObject({ code: 'throttled' });
    expect(m.requests).toHaveLength(4);
  });
  it.each([
    ['AccessDeniedException', 'access_denied'],
    ['ValidationException', 'invalid_request'],
    ['ResourceNotFoundException', 'model_error'],
    ['SomethingElse', 'model_error'],
  ])('does not retry %s and maps it to %s', async (name, code) => {
    const m = fakeModel(() => awsError(name));
    const err = await invokerFor(m).invokeModel(input).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiError);
    expect((err as AiError).code).toBe(code);
    expect((err as AiError).message).toBe(code);
    expect(m.requests).toHaveLength(1);
  });
});
describe('guardrail', () => {
  it('keeps instructions as a plain block before the guarded data and the system prompt as plain text', async () => {
    const m = fakeModel(() => 'ok');
    await invokerFor(m).invokeModel({ ...input, instructions: 'REPAIR' });
    expect(m.requests[0].system).toEqual([{ text: 'SYS' }]);
    expect(m.requests[0].messages[0].content).toEqual([{ text: 'REPAIR' }, { guardContent: { text: { text: 'USER' } } }]);
    expect(m.requests[0].guardrailConfig).toEqual({ guardrailIdentifier: 'gr-test', guardrailVersion: '1', trace: 'disabled' });
    expect(m.requests[0]).not.toHaveProperty('streamProcessingMode');
  });
  it('throws GuardrailBlocked for a blocked input after one send, with policies from the lookup', async () => {
    const sent: unknown[] = [];
    const inv = createBedrockInvoker({
      guardrail: { id: 'gr-test', version: '1' },
      send: async (r) => (sent.push(r), intervened(GUARDRAIL_BLOCKED_INPUT_MESSAGE)),
      lookupPolicies: async (t) => (t === 'USER' ? ['prompt_attack'] : []),
    });
    const err = await inv.invokeModel(input).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GuardrailBlocked);
    expect(err).toMatchObject({ code: 'guardrail_intervened', direction: 'input', policies: ['prompt_attack'] });
    expect(sent).toHaveLength(1);
  });
  it('throws GuardrailBlocked for a blocked output with policy unknown', async () => {
    const inv = createBedrockInvoker({ guardrail: { id: 'g', version: '1' }, send: async () => intervened(GUARDRAIL_BLOCKED_OUTPUT_MESSAGE), lookupPolicies: async () => ['word'] });
    expect(await inv.invokeModel(input).catch((e: unknown) => e)).toMatchObject({ direction: 'output', policies: ['unknown'] });
  });
  it('treats an intervention without a blocked message as masking', async () => {
    const inv = createBedrockInvoker({ guardrail: { id: 'g', version: '1' }, send: async () => intervened('answer with {EMAIL} inside') });
    expect(await inv.invokeModel(input)).toMatchObject({ text: 'answer with {EMAIL} inside', stopReason: 'guardrail_intervened', guardrail: { masked: true } });
  });
  it('falls back to unknown when the policy lookup fails', async () => {
    const inv = createBedrockInvoker({
      guardrail: { id: 'g', version: '1' },
      send: async () => intervened(GUARDRAIL_BLOCKED_INPUT_MESSAGE),
      lookupPolicies: async () => {
        throw awsError('AccessDeniedException');
      },
    });
    expect(await inv.invokeModel(input).catch((e: unknown) => e)).toMatchObject({ direction: 'input', policies: ['unknown'] });
  });
  afterEach(() => vi.unstubAllEnvs());
  it('defaultBedrock fails closed without a numbered guardrail version', () => {
    vi.stubEnv('GUARDRAIL_ID', '');
    vi.stubEnv('GUARDRAIL_VERSION', '');
    expect(defaultBedrock()).toBeUndefined();
    vi.stubEnv('GUARDRAIL_ID', 'gr-1');
    vi.stubEnv('GUARDRAIL_VERSION', 'DRAFT');
    expect(defaultBedrock()).toBeUndefined();
    vi.stubEnv('GUARDRAIL_VERSION', '2');
    expect(defaultBedrock()).toBeDefined();
  });
});
