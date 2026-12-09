import type { ChatModel, ChatModelRequest, ChatStreamResult, StreamedToolUse } from './converse';

export type Step = Partial<ChatStreamResult> & { chunks?: string[]; tools?: Partial<StreamedToolUse>[]; error?: unknown };

/** Scripted model: each call consumes one step. Records every request it receives. */
export function scriptedModel(steps: Step[], repeatLast = false) {
  const requests: ChatModelRequest[] = [];
  let i = 0;
  const model: ChatModel = {
    async stream(request, onText) {
      requests.push(JSON.parse(JSON.stringify(request)) as ChatModelRequest);
      const step = steps[Math.min(i++, repeatLast ? steps.length - 1 : Infinity)];
      if (!step) throw new Error('script exhausted');
      if (step.error) throw step.error;
      const chunks = step.chunks ?? (step.text ? [step.text] : []);
      for (const c of chunks) onText(c);
      return {
        text: chunks.join(''),
        toolUses: (step.tools ?? []).map((t, n) => ({ id: t.id ?? `tu${i}-${n}`, name: t.name ?? 'get_metrics_summary', input: t.input ?? {}, invalid: t.invalid ?? false })),
        stopReason: step.stopReason ?? (step.tools?.length ? 'tool_use' : 'end_turn'),
        inputTokens: step.inputTokens ?? 100,
        outputTokens: step.outputTokens ?? 20,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      };
    },
  };
  return { model, requests };
}
