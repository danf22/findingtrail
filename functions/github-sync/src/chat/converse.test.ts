import { describe, expect, it } from 'vitest';
import { CHAT_TOOL_SPECS } from '@findingtrail/domain';
import { AiError } from '../ai/bedrock';
import { buildConverseRequest, createChatModel, supportsPromptCaching, type ChatModelRequest, type ConverseStreamRequest, type StreamEvent } from './converse';

const base = (modelId: string, over: Partial<ChatModelRequest> = {}): ChatModelRequest => ({
  modelId,
  system: 'SYS',
  messages: [{ role: 'user', content: [{ text: 'hi' }] }],
  tools: CHAT_TOOL_SPECS,
  maxTokens: 2048,
  ...over,
});
async function* events(list: StreamEvent[]) {
  for (const e of list) yield e;
}
const REF = { id: 'gr-test', version: '3' };
const build = (r: ChatModelRequest) => buildConverseRequest(r, REF);
const named = (name: string) => Object.assign(new Error('boom: secret prompt text'), { name });

describe('buildConverseRequest', () => {
  it('adds cache points only for Claude and Nova', () => {
    for (const id of ['us.anthropic.claude-sonnet-4-6', 'us.amazon.nova-pro-v1:0']) {
      const r = build(base(id));
      expect(supportsPromptCaching(id)).toBe(true);
      expect(r.system).toEqual([{ text: 'SYS' }, { cachePoint: { type: 'default' } }]);
      expect(r.toolConfig?.tools.at(-1)).toEqual({ cachePoint: { type: 'default' } });
    }
    const ergo = build(base('us.amazon.ergo-1.0'));
    expect(supportsPromptCaching('us.amazon.ergo-1.0')).toBe(false);
    expect(ergo.system).toEqual([{ text: 'SYS' }]);
    expect(JSON.stringify(ergo.toolConfig)).not.toContain('cachePoint');
  });
  it('always sends the guardrail in sync mode with trace disabled and keeps guardContent out of the system prompt', () => {
    for (const id of ['us.anthropic.claude-sonnet-4-6', 'us.amazon.nova-pro-v1:0', 'us.amazon.ergo-1.0']) {
      const r = build(base(id));
      expect(r.guardrailConfig).toEqual({ guardrailIdentifier: 'gr-test', guardrailVersion: '3', trace: 'disabled', streamProcessingMode: 'sync' });
      expect(r.guardrailConfig.streamProcessingMode).not.toBe('async');
      expect(r.guardrailConfig.guardrailVersion).toMatch(/^[1-9]\d*$/);
      expect(JSON.stringify(r.system)).not.toContain('guardContent');
    }
  });
  it('sets reasoning effort only for Ergo', () => {
    expect(build(base('us.amazon.ergo-1.0')).additionalModelRequestFields).toEqual({ reasoning: { effort: 'low' } });
    expect(build(base('us.anthropic.claude-sonnet-4-6')).additionalModelRequestFields).toBeUndefined();
    expect(build(base('us.amazon.nova-pro-v1:0')).additionalModelRequestFields).toBeUndefined();
  });
  it('always sets maxTokens and omits toolConfig when there are no tools', () => {
    expect(build(base('us.anthropic.claude-sonnet-4-6')).inferenceConfig.maxTokens).toBe(2048);
    expect(build(base('us.amazon.ergo-1.0', { maxTokens: 1000 })).inferenceConfig.maxTokens).toBe(8192);
    expect(build(base('us.anthropic.claude-sonnet-4-6', { tools: null })).toolConfig).toBeUndefined();
  });
});

describe('createChatModel', () => {
  const stubs = { guardrail: REF, sleep: async () => {}, random: () => 0.5 };
  it('forwards text, accumulates tool input, ignores reasoning and sums usage with cache tokens', async () => {
    const seen: string[] = [];
    const model = createChatModel({
      ...stubs,
      send: async () => ({
        stream: events([
          { contentBlockDelta: { contentBlockIndex: 0, delta: { reasoningContent: { text: 'thinking' } } } },
          { contentBlockDelta: { contentBlockIndex: 1, delta: { text: 'Hel' } } },
          { contentBlockDelta: { contentBlockIndex: 1, delta: { text: 'lo' } } },
          { contentBlockStop: { contentBlockIndex: 1 } },
          { contentBlockStart: { contentBlockIndex: 2, start: { toolUse: { toolUseId: 't1', name: 'search_threads' } } } },
          { contentBlockDelta: { contentBlockIndex: 2, delta: { toolUse: { input: '{"limit"' } } } },
          { contentBlockDelta: { contentBlockIndex: 2, delta: { toolUse: { input: ': 3}' } } } },
          { contentBlockStop: { contentBlockIndex: 2 } },
          { messageStop: { stopReason: 'tool_use' } },
          { metadata: { usage: { inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 100, cacheWriteInputTokens: 20 } } },
        ]),
      }),
    });
    const r = await model.stream(base('us.anthropic.claude-sonnet-4-6'), (t) => seen.push(t));
    expect(seen.join('')).toBe('Hello');
    expect(r.text).toBe('Hello');
    expect(r.toolUses).toEqual([{ id: 't1', name: 'search_threads', input: { limit: 3 }, invalid: false }]);
    expect(r.stopReason).toBe('tool_use');
    expect([r.inputTokens, r.outputTokens, r.cacheReadTokens, r.cacheWriteTokens]).toEqual([130, 5, 100, 20]);
  });
  it('marks tool input that is not valid JSON as invalid', async () => {
    const model = createChatModel({
      ...stubs,
      send: async () => ({
        stream: events([
          { contentBlockStart: { contentBlockIndex: 0, start: { toolUse: { toolUseId: 't1', name: 'search_threads' } } } },
          { contentBlockDelta: { contentBlockIndex: 0, delta: { toolUse: { input: '{"limit":' } } } },
          { contentBlockStop: { contentBlockIndex: 0 } },
        ]),
      }),
    });
    const r = await model.stream(base('us.amazon.ergo-1.0'), () => {});
    expect(r.toolUses[0]).toMatchObject({ invalid: true, input: undefined });
  });
  it('retries throttling before the first event, then succeeds', async () => {
    let calls = 0;
    const model = createChatModel({
      ...stubs,
      send: async () => {
        if (++calls < 3) throw named('ThrottlingException');
        return { stream: events([{ contentBlockDelta: { delta: { text: 'ok' } } }]) };
      },
    });
    expect((await model.stream(base('us.amazon.ergo-1.0'), () => {})).text).toBe('ok');
    expect(calls).toBe(3);
  });
  it('maps errors without keeping the upstream message', async () => {
    const cases: [string, string][] = [
      ['AccessDeniedException', 'access_denied'],
      ['ValidationException', 'invalid_request'],
      ['ThrottlingException', 'throttled'],
      ['SomethingElse', 'model_error'],
    ];
    for (const [name, code] of cases) {
      const model = createChatModel({ ...stubs, send: async () => { throw named(name); } });
      const err = await model.stream(base('us.amazon.ergo-1.0'), () => {}).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AiError);
      expect((err as AiError).code).toBe(code);
      expect((err as AiError).message).not.toContain('secret');
    }
  });
  it('does not retry once events were received', async () => {
    let calls = 0;
    async function* broken(): AsyncGenerator<StreamEvent> {
      yield { contentBlockDelta: { delta: { text: 'partial' } } };
      throw named('ThrottlingException');
    }
    const model = createChatModel({ ...stubs, send: async (_r: ConverseStreamRequest) => { calls++; return { stream: broken() }; } });
    await expect(model.stream(base('us.amazon.ergo-1.0'), () => {})).rejects.toMatchObject({ code: 'throttled' });
    expect(calls).toBe(1);
  });
});
