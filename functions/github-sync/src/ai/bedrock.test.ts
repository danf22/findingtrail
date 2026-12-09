import { describe, expect, it } from 'vitest';
import { awsError, fakeModel, invokerFor } from '../testing/aiFixtures';
import { AiError, createBedrockInvoker } from './bedrock';
const input = { modelId: 'us.amazon.ergo-1.0', system: 'SYS', user: 'USER', maxTokens: 123 };
describe('invokeModel', () => {
  it('sends maxTokens, system and user, and returns text and usage', async () => {
    const m = fakeModel(() => 'hello', { inputTokens: 7, outputTokens: 3 });
    const r = await invokerFor(m).invokeModel(input);
    expect(m.requests).toEqual([
      {
        modelId: 'us.amazon.ergo-1.0',
        system: [{ text: 'SYS' }],
        messages: [{ role: 'user', content: [{ text: 'USER' }] }],
        inferenceConfig: { maxTokens: 123 },
      },
    ]);
    expect(r).toEqual({ text: 'hello', inputTokens: 7, outputTokens: 3, latencyMs: 50, stopReason: 'end_turn' });
  });
  it('sends reasoning.effort to Ergo only', async () => {
    const send = async () => ({ output: { message: { content: [{ text: 'x' }] } }, stopReason: 'end_turn', usage: {} });
    const reqs: unknown[] = [];
    const inv = createBedrockInvoker({ send: async (r) => (reqs.push(r), send()) });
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
    expect((await createBedrockInvoker({ send }).invokeModel(input)).inputTokens).toBe(914);
  });
  it('ignores reasoning blocks and keeps only text blocks', async () => {
    const send = async () => ({
      output: { message: { content: [{ reasoningContent: { reasoningText: { text: 'thinking' } } }, { text: '{"a":1}' }] } },
      stopReason: 'end_turn',
      usage: { inputTokens: 1, outputTokens: 2 },
    });
    const r = await createBedrockInvoker({ send }).invokeModel(input);
    expect(r.text).toBe('{"a":1}');
  });
  it('retries throttling and then succeeds, with jittered backoff', async () => {
    const sleeps: number[] = [];
    const m = fakeModel((_r, n) => (n < 3 ? awsError('ThrottlingException') : 'ok'));
    const inv = createBedrockInvoker({ send: m.send, sleep: async (ms) => void sleeps.push(ms), random: () => 0.5 });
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
