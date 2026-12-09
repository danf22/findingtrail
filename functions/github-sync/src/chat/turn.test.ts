import { describe, expect, it } from 'vitest';
import { GUARDRAIL_BLOCKED_INPUT_MESSAGE, GUARDRAIL_BLOCKED_OUTPUT_MESSAGE, GUARDRAIL_TOOL_WITHHELD_TEXT, runTool, type ThreadRow } from '@findingtrail/domain';
import { row } from '../../../../packages/domain/src/ai/testRows';
import { AiError } from '../ai/bedrock';
import type { GuardrailApplier, GuardrailVerdict } from '../ai/guardrail';
import type { ChatMessage } from './converse';
import { scriptedModel, type Step } from './testing';
import { createDeltaFilter, flattenToolBlocks, MAX_ITERATIONS, normalizeHistory, runChatTurn, TurnBlocked, TurnError, TURN_TOKEN_BUDGET, type TurnEmit } from './turn';

const SECRET = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
const QUESTION = 'How many critical findings?';
const CONTEXT = 'Today (UTC): 2026-01-10';
const rows: ThreadRow[] = [row({ severity: 'critical', replyH: 2, reply: `use ${SECRET}` }), row({ severity: 'low' })];

/** Guard that records every text it is asked to check and answers from `verdict`. */
function fakeGuard(verdict: (text: string, n: number) => GuardrailVerdict | Error = () => ({ action: 'none' })) {
  const seen: string[] = [];
  const guard: GuardrailApplier = {
    async apply(text) {
      seen.push(text);
      const v = verdict(text, seen.length);
      if (v instanceof Error) throw v;
      return v;
    },
  };
  return { guard, seen };
}

function run(steps: Step[], opts: { guard?: GuardrailApplier; repeatLast?: boolean; deadline?: number; now?: () => number; history?: { role: 'user' | 'assistant'; text: string }[] } = {}) {
  const { model, requests } = scriptedModel(steps, opts.repeatLast);
  const events: Parameters<TurnEmit>[0][] = [];
  const result = runChatTurn(
    {
      model,
      modelId: 'us.anthropic.claude-sonnet-4-6',
      maxTokens: 2048,
      system: 'SYS',
      runTool: (n, i) => runTool(n, i, { rows, insightsRun: null, now: new Date('2026-01-10T00:00:00Z') }),
      history: opts.history ?? [],
      contextLine: CONTEXT,
      userMessage: QUESTION,
      guard: opts.guard ?? fakeGuard().guard,
      deadline: opts.deadline ?? Number.MAX_SAFE_INTEGER,
      now: opts.now ?? (() => 0),
    },
    (e) => events.push(e),
  );
  return { result, requests, events };
}
const toolResultsOf = (m: ChatMessage) => m.content.flatMap((b) => ('toolResult' in b ? [b.toolResult] : []));

describe('runChatTurn', () => {
  it('selects a tool, returns its result to the model and streams the final answer', async () => {
    const { result, requests, events } = run([
      { tools: [{ name: 'get_metrics_summary', input: { filters: { severity: 'critical' } } }] },
      { chunks: ['There is ', '1 critical finding.'] },
    ]);
    const r = await result;
    expect(r.text).toBe('There is 1 critical finding.');
    expect(r.toolCalls).toBe(1);
    expect(r.toolNames).toEqual(['get_metrics_summary']);
    expect(r.inputTokens).toBe(200);
    expect(events).toEqual([{ type: 'tool', name: 'get_metrics_summary' }, { type: 'delta', text: 'There is ' }, { type: 'delta', text: '1 critical finding.' }]);
    expect(requests).toHaveLength(2);
    const sent = toolResultsOf(requests[1].messages.at(-1)!)[0];
    expect(sent.status).toBe('success');
    expect(JSON.parse(sent.content[0].text).totalFindings).toBe(1);
    expect(requests[1].tools).not.toBeNull();
  });

  it('returns invalid arguments to the model as an error result and lets it recover', async () => {
    const { result, requests } = run([
      { tools: [{ name: 'search_threads', input: { filters: { severity: 'urgent' } } }] },
      { tools: [{ name: 'search_threads', input: { filters: { severity: 'critical' } } }] },
      { text: 'Done.' },
    ]);
    expect((await result).text).toBe('Done.');
    const first = toolResultsOf(requests[1].messages.at(-1)!)[0];
    expect(first.status).toBe('error');
    expect(first.content[0].text).toMatch(/severity/);
    expect(toolResultsOf(requests[2].messages.at(-1)!)[0].status).toBe('success');
  });

  it('stops after two consecutive invalid tool calls', async () => {
    const { result } = run([{ tools: [{ name: 'nope', input: {} }] }, { tools: [{ name: 'search_threads', input: { bad: 1 } }] }, { text: 'never' }]);
    await expect(result).rejects.toMatchObject({ code: 'invalid_tool_use' });
  });

  it('treats unparseable tool JSON as an invalid call', async () => {
    const { result, requests } = run([{ tools: [{ name: 'search_threads', invalid: true, input: undefined }] }, { text: 'ok' }]);
    await result;
    expect(toolResultsOf(requests[1].messages.at(-1)!)[0].status).toBe('error');
  });

  it('never sends a secret from a comment to the model', async () => {
    const id = rows[0].thread.id;
    const { result, requests } = run([{ tools: [{ name: 'get_thread', input: { id } }] }, { text: 'ok' }]);
    await result;
    const body = JSON.stringify(requests[1].messages);
    expect(body).toContain('[REDACTED]');
    expect(body).not.toContain(SECRET);
  });

  it('stops at the iteration bound with one final call without tools', async () => {
    const { result, requests } = run([{ tools: [{ name: 'get_metrics_summary' }], inputTokens: 10, outputTokens: 1 }, { text: 'Summary.' }].flatMap((s, i) => (i === 0 ? Array(MAX_ITERATIONS).fill(s) : [s])));
    const r = await result;
    expect(r.bounded).toBe(true);
    expect(r.text).toBe('Summary.');
    expect(requests).toHaveLength(MAX_ITERATIONS + 1);
    const last = requests.at(-1)!;
    expect(last.tools).toBeNull();
    expect(JSON.stringify(last.messages)).not.toContain('toolUse');
    expect(JSON.stringify(last.messages)).not.toContain('toolResult');
    expect(last.messages.at(-1)!.role).toBe('user');
  });

  it('stops at the token budget', async () => {
    const big = { tools: [{ name: 'get_metrics_summary' }], inputTokens: TURN_TOKEN_BUDGET, outputTokens: 0 };
    const { result, requests } = run([big, { text: 'Partial summary.' }]);
    const r = await result;
    expect(r.bounded).toBe(true);
    expect(requests).toHaveLength(2);
    expect(requests[1].tools).toBeNull();
  });

  it('stops at the deadline', async () => {
    let t = 0;
    const { result, requests } = run([{ tools: [{ name: 'get_metrics_summary' }] }, { text: 'Out of time summary.' }], { deadline: 1000, now: () => (t += 600) });
    const r = await result;
    expect(r.bounded).toBe(true);
    expect(requests.map((q) => q.tools === null)).toEqual([false, true]);
  });

  it('reports turn_limit when the final call fails', async () => {
    const steps: Step[] = [...Array(MAX_ITERATIONS).fill({ tools: [{ name: 'get_metrics_summary' }] }), { error: new AiError('model_error') }];
    await expect(run(steps).result).rejects.toMatchObject({ code: 'turn_limit' });
  });

  it('propagates model errors', async () => {
    await expect(run([{ error: new AiError('access_denied') }]).result).rejects.toMatchObject({ code: 'access_denied' });
    expect(new TurnError('turn_limit').code).toBe('turn_limit');
  });

  it('sends only the last 12 history messages as plain text', async () => {
    const history = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 === 0 ? ('user' as const) : ('assistant' as const), text: `m${i}` }));
    const { result, requests } = run([{ text: 'x' }], { history });
    await result;
    const msgs = requests[0].messages;
    expect(msgs).toHaveLength(13);
    expect(msgs[0]).toEqual({ role: 'user', content: [{ text: 'm18' }] });
    expect(msgs.at(-1)).toEqual({ role: 'user', content: [{ text: CONTEXT }, { guardContent: { text: { text: QUESTION } } }] });
  });

  it('separates preamble text from the answer', async () => {
    const { result, events } = run([{ chunks: ['Let me check.'], tools: [{ name: 'get_metrics_summary' }] }, { chunks: ['Answer.'] }]);
    expect((await result).text).toBe('Let me check.\n\nAnswer.');
    expect(events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text).join('')).toBe('Let me check.\n\nAnswer.');
  });

  it('hides the FOLLOW_UPS line from streamed deltas but keeps it in the text', async () => {
    const { result, events } = run([{ chunks: ['Answer.\n', 'FOLLOW', '_UPS: a | b'] }]);
    const r = await result;
    expect(r.text).toContain('FOLLOW_UPS: a | b');
    expect(events.map((e) => (e as { text: string }).text).join('')).toBe('Answer.\n');
  });
});

describe('runChatTurn guardrail', () => {
  const metrics: Step = { tools: [{ name: 'get_metrics_summary', input: {} }] };

  it('puts the question in a guardContent block and the date line and system outside it', async () => {
    const { result, requests } = run([{ text: 'x' }]);
    await result;
    expect(requests[0].messages.at(-1)!.content).toEqual([{ text: CONTEXT }, { guardContent: { text: { text: QUESTION } } }]);
    expect(requests[0].system).toBe('SYS');
    expect(JSON.stringify(requests[0].system)).not.toContain('guardContent');
  });

  it('checks every successful tool result in order and never puts guardContent inside a toolResult', async () => {
    const g = fakeGuard();
    const { result, requests } = run([{ tools: [{ name: 'get_metrics_summary', input: {} }, { name: 'search_threads', input: {} }] }, { text: 'ok' }], { guard: g.guard });
    const r = await result;
    const sent = toolResultsOf(requests[1].messages.at(-1)!);
    expect(g.seen).toEqual(sent.map((t) => t.content[0].text));
    expect(g.seen).toHaveLength(2);
    expect(JSON.stringify(sent)).not.toContain('guardContent');
    expect(r.guardrail.toolResultsWithheld).toBe(0);
  });

  it('does not send error outcomes through ApplyGuardrail', async () => {
    const g = fakeGuard();
    const { result } = run([{ tools: [{ name: 'search_threads', input: { filters: { severity: 'urgent' } } }] }, { text: 'ok' }], { guard: g.guard });
    await result;
    expect(g.seen).toEqual([]);
  });

  it('replaces a blocked tool result with the withheld text and an error status', async () => {
    const g = fakeGuard(() => ({ action: 'blocked', policies: ['sensitive_information'] }));
    const { result, requests } = run([metrics, { text: 'ok' }], { guard: g.guard });
    const r = await result;
    const sent = toolResultsOf(requests[1].messages.at(-1)!)[0];
    expect(sent.status).toBe('error');
    expect(sent.content).toEqual([{ text: GUARDRAIL_TOOL_WITHHELD_TEXT }]);
    expect(r.guardrail).toMatchObject({ toolResultsWithheld: 1, policies: { sensitive_information: 1 } });
  });

  it('uses the masked text of a tool result in the next request', async () => {
    const g = fakeGuard(() => ({ action: 'masked', text: 'MASKED RESULT' }));
    const { result, requests } = run([metrics, { text: 'ok' }], { guard: g.guard });
    const r = await result;
    expect(toolResultsOf(requests[1].messages.at(-1)!)[0]).toMatchObject({ status: 'success', content: [{ text: 'MASKED RESULT' }] });
    expect(r.guardrail.masked).toBe(1);
  });

  it('fails closed when ApplyGuardrail fails', async () => {
    const g = fakeGuard(() => new AiError('throttled'));
    const { result, requests } = run([metrics, { text: 'never' }], { guard: g.guard });
    await expect(result).rejects.toMatchObject({ code: 'throttled' });
    expect(requests).toHaveLength(1);
  });

  it('keeps the guarded question and plain tool text in the final call without tools', async () => {
    const steps: Step[] = [...Array(MAX_ITERATIONS).fill(metrics), { text: 'Summary.' }];
    const { result, requests } = run(steps);
    await result;
    const last = requests.at(-1)!;
    expect(JSON.stringify(last.messages)).toContain(JSON.stringify({ guardContent: { text: { text: QUESTION } } }));
    expect(JSON.stringify(last.messages)).not.toContain('toolResult');
  });

  it('ends the turn with TurnBlocked(output) and makes no further model call', async () => {
    const { result, requests } = run([{ text: GUARDRAIL_BLOCKED_OUTPUT_MESSAGE, stopReason: 'guardrail_intervened' }, { text: 'never' }]);
    const e = await result.catch((x: unknown) => x);
    expect(e).toBeInstanceOf(TurnBlocked);
    expect(e).toMatchObject({ direction: 'output', guardrail: { blockedOutput: 1, blockedInput: 0, policies: { unknown: 1 } } });
    expect(requests).toHaveLength(1);
  });

  it('ends the turn with TurnBlocked(input) and resolves policy names for the question only', async () => {
    const g = fakeGuard(() => ({ action: 'blocked', policies: ['prompt_attack'] }));
    const { result, requests } = run([{ text: GUARDRAIL_BLOCKED_INPUT_MESSAGE, stopReason: 'guardrail_intervened' }, { text: 'never' }], { guard: g.guard });
    const e = await result.catch((x: unknown) => x);
    expect(e).toMatchObject({ direction: 'input', guardrail: { blockedInput: 1, policies: { prompt_attack: 1 } } });
    expect(g.seen).toEqual([QUESTION]);
    expect(requests).toHaveLength(1);
    expect(JSON.stringify(e)).not.toContain(QUESTION);
  });

  it('records unknown policies when the policy lookup fails', async () => {
    const g = fakeGuard(() => new AiError('throttled'));
    const { result } = run([{ text: GUARDRAIL_BLOCKED_INPUT_MESSAGE, stopReason: 'guardrail_intervened' }], { guard: g.guard });
    await expect(result).rejects.toMatchObject({ direction: 'input', guardrail: { policies: { unknown: 1 } } });
  });

  it('treats intervened without a blocked message as masking and continues', async () => {
    const { result } = run([{ text: 'Masked answer.', stopReason: 'guardrail_intervened' }]);
    const r = await result;
    expect(r.text).toBe('Masked answer.');
    expect(r.guardrail.masked).toBe(1);
    expect(r.guardrail.blockedInput + r.guardrail.blockedOutput).toBe(0);
  });

  it('propagates a block of the final call instead of reporting turn_limit', async () => {
    const steps: Step[] = [...Array(MAX_ITERATIONS).fill(metrics), { text: GUARDRAIL_BLOCKED_OUTPUT_MESSAGE, stopReason: 'guardrail_intervened' }];
    await expect(run(steps).result).rejects.toBeInstanceOf(TurnBlocked);
  });

  it('still never sends the secret sentinel to the model', async () => {
    const id = rows[0].thread.id;
    const { result, requests } = run([{ tools: [{ name: 'get_thread', input: { id } }] }, { text: 'ok' }]);
    await result;
    expect(JSON.stringify(requests)).not.toContain(SECRET);
  });
});

describe('runChatTurn propose_dashboard', () => {
  const proposal: Step = { tools: [{ name: 'propose_dashboard', input: { title: 'Risk', widgets: [{ id: 'trend', type: 'trend' }] } }] };
  it('emits a dashboard event after the guardrail passes and performs no write', async () => {
    const { result, events } = run([proposal, { text: 'Preview ready.' }]);
    await result;
    expect(events.map((e) => e.type)).toEqual(['tool', 'dashboard', 'delta']);
    expect(events[1]).toMatchObject({ type: 'dashboard', draft: { title: 'Risk' } });
  });
  it('emits the dashboard when the result was only masked', async () => {
    const g = fakeGuard(() => ({ action: 'masked', text: 'MASKED' }));
    const { result, events } = run([proposal, { text: 'ok' }], { guard: g.guard });
    await result;
    expect(events.some((e) => e.type === 'dashboard')).toBe(true);
  });
  it('emits no dashboard when the guardrail blocks the tool result', async () => {
    const g = fakeGuard(() => ({ action: 'blocked', policies: ['sensitive_information'] }));
    const { result, events } = run([proposal, { text: 'ok' }], { guard: g.guard });
    await result;
    expect(events.some((e) => e.type === 'dashboard')).toBe(false);
  });
  it('returns an invalid proposal to the model as an error and lets it retry', async () => {
    const bad: Step = { tools: [{ name: 'propose_dashboard', input: { title: 'Risk', widgets: [{ id: 'x', type: 'sql' }] } }] };
    const { result, requests, events } = run([bad, proposal, { text: 'Done.' }]);
    expect((await result).text).toBe('Done.');
    expect(toolResultsOf(requests[1].messages.at(-1)!)[0].status).toBe('error');
    expect(events.filter((e) => e.type === 'dashboard')).toHaveLength(1);
  });
  it('keeps the loop bounds', async () => {
    const { result, requests } = run([proposal], { repeatLast: true });
    const r = await result;
    expect(r.bounded).toBe(true);
    expect(requests).toHaveLength(MAX_ITERATIONS + 1);
  });
});
describe('createDeltaFilter', () => {
  const collect = (chunks: string[]) => {
    const out: string[] = [];
    const f = createDeltaFilter((t) => out.push(t));
    chunks.forEach((c) => f.push(c));
    f.flush();
    return out.join('');
  };
  it('passes normal text and releases held prefixes', () => {
    expect(collect(['Hello ', 'wor', 'ld'])).toBe('Hello world');
    expect(collect(['A\n', 'FOLLOW', ' me home'])).toBe('A\nFOLLOW me home');
    expect(collect(['A\n**', 'FOLLOW_UPS:** x | y'])).toBe('A\n');
    expect(collect(['A\n\n', 'follow_ups: q'])).toBe('A\n\n');
  });
});

describe('normalizeHistory / flattenToolBlocks', () => {
  it('drops a leading assistant message, merges same roles and drops a trailing user message', () => {
    expect(normalizeHistory([{ role: 'assistant', text: 'a' }, { role: 'user', text: 'u1' }, { role: 'user', text: 'u2' }, { role: 'assistant', text: 'a2' }, { role: 'user', text: 'dangling' }])).toEqual([
      { role: 'user', content: [{ text: 'u1\n\nu2' }] },
      { role: 'assistant', content: [{ text: 'a2' }] },
    ]);
  });
  it('turns tool blocks into text', () => {
    const out = flattenToolBlocks([
      { role: 'assistant', content: [{ toolUse: { toolUseId: '1', name: 'x', input: {} } }] },
      { role: 'user', content: [{ toolResult: { toolUseId: '1', content: [{ text: 'R' }] } }] },
    ]);
    expect(JSON.stringify(out)).not.toMatch(/toolUse|toolResult/);
    expect(JSON.stringify(out)).toContain('R');
  });
});
