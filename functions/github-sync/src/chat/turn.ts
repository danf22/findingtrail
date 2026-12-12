import {
  addPolicies,
  CHAT_TOOL_SPECS,
  detectGuardrailBlock,
  emptyGuardrailStats,
  GUARDRAIL_TOOL_WITHHELD_TEXT,
  isChatToolName,
  type ChatErrorCode,
  type DashboardDraft,
  type GuardrailPolicy,
  type GuardrailStats,
  type ToolOutcome,
} from '@findingtrail/domain';
import type { GuardrailApplier } from '../ai/guardrail';
import type { ChatMessage, ChatModel, ChatStreamResult, ContentBlock } from './converse';

export const MAX_ITERATIONS = 6;
export const TURN_TOKEN_BUDGET = 60_000;
export const MAX_HISTORY_MESSAGES = 12;
const MAX_CONSECUTIVE_INVALID = 2;
const FOLLOW_MARKER = 'FOLLOW_UPS:';

/** A turn that stopped for a reason of its own (not a model error). `code` goes to the client. */
export class TurnError extends Error {
  constructor(readonly code: ChatErrorCode) {
    super(code);
    this.name = 'TurnError';
  }
}

/**
 * The guardrail stopped the turn (a blocked-message constant came back). Carries counts and policy names only,
 * never the question, the tool results or the blocked text.
 */
export class TurnBlocked extends Error {
  constructor(
    readonly direction: 'input' | 'output',
    readonly guardrail: GuardrailStats,
  ) {
    super('guardrail_blocked');
    this.name = 'TurnBlocked';
  }
}

export interface HistoryMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface TurnInput {
  model: ChatModel;
  modelId: string;
  maxTokens: number;
  system: string;
  /** Tools offered to the model; all of them when absent. The dashboard builder gets a smaller set. */
  tools?: typeof CHAT_TOOL_SPECS;
  runTool(name: string, input: unknown): ToolOutcome;
  history: HistoryMessage[];
  /** Trusted line with the current date. It stays outside the guard. */
  contextLine: string;
  /** The user's text only. It goes into a guardContent block. */
  userMessage: string;
  /** Checks tool results (toolResult blocks cannot carry guardContent) and resolves the policies of a blocked question. */
  guard: GuardrailApplier;
  /** Absolute time in ms (same clock as `now`). */
  deadline: number;
  now(): number;
}

export type TurnEmit = (event: { type: 'tool'; name: string } | { type: 'delta'; text: string } | { type: 'dashboard'; draft: DashboardDraft }) => void;

export interface TurnResult {
  /** Everything that was streamed, including the FOLLOW_UPS line. */
  text: string;
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
  iterations: number;
  toolNames: string[];
  /** True when a bound (iterations, tokens or time) ended the tool loop and the answer is a summary of what was gathered. */
  bounded: boolean;
  /** Interventions seen during the turn (counts and policy names only). */
  guardrail: GuardrailStats;
}

/** Last N text messages, starting with a user message, roles alternating. Tool blocks of earlier turns are not replayed. */
export function normalizeHistory(history: HistoryMessage[], max = MAX_HISTORY_MESSAGES): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of history.slice(-max)) {
    if (!m.text) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) (last.content[0] as { text: string }).text += `\n\n${m.text}`;
    else if (last || m.role === 'user') out.push({ role: m.role, content: [{ text: m.text }] });
  }
  if (out[out.length - 1]?.role === 'user') out.pop();
  return out;
}

/**
 * Hides the `FOLLOW_UPS:` line from the streamed text: the tail of the current line is held back while it could still become
 * the marker, and everything after a confirmed marker is dropped. The full text is kept elsewhere for `parseFollowUps`.
 */
export function createDeltaFilter(emit: (text: string) => void) {
  let held = '';
  let suppressed = false;
  const upper = (s: string) => s.toUpperCase();
  return {
    push(chunk: string) {
      if (suppressed) return;
      const buf = held + chunk;
      const nl = buf.lastIndexOf('\n');
      const head = buf.slice(0, nl + 1);
      const tail = buf.slice(nl + 1);
      const t = upper(tail.replace(/^[\s*]*/, ''));
      if (t.startsWith('FOLLOW_UPS')) {
        suppressed = true;
        held = '';
        if (head) emit(head);
      } else if (t === '' || FOLLOW_MARKER.startsWith(t)) {
        held = tail;
        if (head) emit(head);
      } else {
        held = '';
        emit(buf);
      }
    },
    flush() {
      if (!suppressed && held) emit(held);
      held = '';
    },
  };
}

const toolResultText = (o: ToolOutcome): string => (o.ok ? o.text : `Error: ${o.message}`);

/** Replaces tool blocks by plain text so a call without `toolConfig` is valid (Bedrock requires toolConfig when tool blocks exist). */
export function flattenToolBlocks(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((m) => ({
    role: m.role,
    content: m.content.map((b): ContentBlock => {
      if ('toolUse' in b) return { text: `[Called tool ${b.toolUse.name}]` };
      if ('toolResult' in b) return { text: `[Tool result]\n${b.toolResult.content.map((c) => c.text).join('\n')}` };
      return b; // text and guardContent blocks (the guarded question) stay as they are
    }),
  }));
}

const FINAL_INSTRUCTION =
  'Stop calling tools now. Using only the tool results above, answer the question as well as the data allows. Say clearly what you could not check. End with the FOLLOW_UPS line.';

/**
 * The tool loop: stream the model, run the tools it asks for, send the results back, repeat until it answers.
 * Bounded by iterations, a token budget and a deadline; on a bound it makes one final call without tools.
 * Throws `AiError` (model failure) or `TurnError`.
 */
export async function runChatTurn(input: TurnInput, emit: TurnEmit): Promise<TurnResult> {
  const messages: ChatMessage[] = [
    ...normalizeHistory(input.history),
    { role: 'user', content: [{ text: input.contextLine }, { guardContent: { text: { text: input.userMessage } } }] },
  ];
  const guardrail = emptyGuardrailStats();
  const total = { in: 0, out: 0 };
  const toolNames: string[] = [];
  let text = '';
  let iterations = 0;
  let consecutiveInvalid = 0;

  const call = async (tools: typeof CHAT_TOOL_SPECS | null, msgs: ChatMessage[]): Promise<ChatStreamResult> => {
    const filter = createDeltaFilter((t) => emit({ type: 'delta', text: t }));
    // Separate the text of this call from the text of earlier calls (preamble before a tool call).
    let first = text !== '';
    const res = await input.model.stream({ modelId: input.modelId, system: input.system, messages: msgs, tools, maxTokens: input.maxTokens }, (t) => {
      if (first) {
        first = false;
        filter.push('\n\n');
        text += '\n\n';
      }
      text += t;
      filter.push(t);
    });
    filter.flush();
    iterations++;
    total.in += res.inputTokens;
    total.out += res.outputTokens;
    if (res.stopReason === 'guardrail_intervened') {
      // The same stop reason is used for masking; only our own blocked messages mean the turn was blocked.
      const direction = detectGuardrailBlock(res.text);
      if (!direction) guardrail.masked++;
      else {
        let policies: GuardrailPolicy[] = ['unknown'];
        if (direction === 'input') {
          try {
            const v = await input.guard.apply(input.userMessage);
            if (v.action === 'blocked') policies = v.policies;
          } catch {
            // Keep 'unknown': the policy lookup is only for the record.
          }
        }
        if (direction === 'input') guardrail.blockedInput++;
        else guardrail.blockedOutput++;
        addPolicies(guardrail, policies);
        throw new TurnBlocked(direction, guardrail);
      }
    }
    return res;
  };

  const result = (bounded: boolean): TurnResult => ({
    text,
    inputTokens: total.in,
    outputTokens: total.out,
    toolCalls: toolNames.length,
    iterations,
    toolNames,
    bounded,
    guardrail,
  });

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    if (input.now() >= input.deadline || total.in + total.out >= TURN_TOKEN_BUDGET) break;
    const res = await call(input.tools ?? CHAT_TOOL_SPECS, messages);
    if (res.toolUses.length === 0) return result(false);

    const assistant: ContentBlock[] = [];
    if (res.text) assistant.push({ text: res.text });
    const results: ContentBlock[] = [];
    for (const tu of res.toolUses) {
      assistant.push({ toolUse: { toolUseId: tu.id, name: tu.name, input: tu.invalid ? {} : tu.input ?? {} } });
      let outcome: ToolOutcome;
      if (tu.invalid) outcome = { ok: false, message: 'arguments were not valid JSON', invalid: true };
      else {
        try {
          outcome = input.runTool(tu.name, tu.input);
        } catch {
          outcome = { ok: false, message: 'the tool failed', invalid: false };
        }
      }
      toolNames.push(isChatToolName(tu.name) ? tu.name : 'unknown');
      emit({ type: 'tool', name: isChatToolName(tu.name) ? tu.name : 'unknown' });
      consecutiveInvalid = !outcome.ok && outcome.invalid ? consecutiveInvalid + 1 : 0;
      let resultText = toolResultText(outcome);
      let status: 'success' | 'error' = outcome.ok ? 'success' : 'error';
      if (outcome.ok) {
        // Fails closed: an ApplyGuardrail failure throws and the turn ends before unchecked text reaches the model.
        const verdict = await input.guard.apply(outcome.text);
        if (verdict.action === 'masked') {
          resultText = verdict.text;
          guardrail.masked++;
        } else if (verdict.action === 'blocked') {
          resultText = GUARDRAIL_TOOL_WITHHELD_TEXT;
          status = 'error';
          guardrail.toolResultsWithheld++;
          addPolicies(guardrail, verdict.policies);
        }
        // Only after the guardrail passed (or masked) the result; a withheld result never reaches the user.
        if (outcome.dashboard && verdict.action !== 'blocked') emit({ type: 'dashboard', draft: outcome.dashboard });
      }
      results.push({ toolResult: { toolUseId: tu.id, content: [{ text: resultText }], status } });
      if (consecutiveInvalid >= MAX_CONSECUTIVE_INVALID) throw new TurnError('invalid_tool_use');
    }
    messages.push({ role: 'assistant', content: assistant }, { role: 'user', content: results });
  }

  // A bound was hit with the model still asking for tools: one last call without tools.
  const flat = flattenToolBlocks(messages);
  const last = flat[flat.length - 1];
  if (last.role === 'user') last.content = [...last.content, { text: FINAL_INSTRUCTION }];
  else flat.push({ role: 'user', content: [{ text: FINAL_INSTRUCTION }] });
  try {
    await call(null, flat);
  } catch (e) {
    if (e instanceof TurnBlocked) throw e;
    throw new TurnError('turn_limit');
  }
  return result(true);
}
