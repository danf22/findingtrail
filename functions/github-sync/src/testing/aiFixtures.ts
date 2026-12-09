import { createHash } from 'node:crypto';
import { devReplyText, mapComment, mapPullRequest, mapThread, type ThreadRow } from '@findingtrail/domain';
import type { Ctx } from '../context';
import type { ConverseRequest, ConverseResponse } from '../ai/bedrock';
import { createBedrockInvoker } from '../ai/bedrock';
import { fakeDb } from './fakeDb';
type Rec = Record<string, unknown>;
export const NOW = Date.parse('2026-02-01T00:00:00Z');
export const SECRET = `ghp_${'A'.repeat(30)}`;
export const COMMENT_TEXT = 'unique-dev-comment-text';
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export function thread(id: string, o: { tool?: string; resolved?: boolean; repo?: string; pr?: number } = {}): Rec {
  return {
    id,
    repo: o.repo ?? 'acme/a',
    pr_number: o.pr ?? 1,
    kind: 'inline',
    tool: o.tool ?? 'aikido',
    finding_type: 'sql_injection',
    severity: 'high',
    resolved: o.resolved ?? false,
    created_at: '2026-01-10T00:00:00Z',
    first_dev_reply_at: '2026-01-10T05:00:00Z',
  };
}
let github = 1000;
export const comment = (threadId: string, role: 'dev' | 'aikido', body: string): Rec => ({
  github_id: ++github,
  thread_id: threadId,
  author: role === 'dev' ? 'bob' : 'scanner[bot]',
  role,
  body,
  created_at: '2026-01-10T01:00:00Z',
  deleted: false,
  url: '',
});
/** Threads t1..t5 as described in classify.test.ts, plus a PR by alice. */
export function aiSeed(extra: Record<string, Rec[]> = {}): Record<string, Rec[]> {
  return {
    repos: [{ full_name: 'acme/a', source: 'github' }],
    pull_requests: [{ repo: 'acme/a', number: 1, title: 'x', author: 'alice', state: 'open', url: '', created_at: '2026-01-09T00:00:00Z' }],
    threads: [thread('t1'), thread('t2'), thread('t3'), thread('t4', { tool: 'snyk' }), thread('t5')],
    comments: [
      comment('t1', 'aikido', 'scanner says injection'),
      comment('t1', 'dev', `${COMMENT_TEXT} token ${SECRET}`),
      comment('t2', 'dev', 'already classified'),
      comment('t3', 'dev', 'admin corrected this'),
      comment('t4', 'dev', 'changed reply'),
      comment('t5', 'aikido', 'no reply here'),
    ],
    app_config: [{ id: 'singleton', ai_model_id: 'us.amazon.ergo-1.0', ai_max_tokens: 8192 }],
    ...extra,
  };
}
/** Hash the Lambda stores for a thread of the seed (its masked dev replies). */
export function hashOf(seed: Record<string, Rec[]>, id: string): string {
  const t = seed.threads.find((x) => x.id === id)!;
  const row: ThreadRow = {
    thread: mapThread(t),
    pr: mapPullRequest(seed.pull_requests[0]),
    comments: seed.comments.filter((c) => c.thread_id === id).map(mapComment),
  };
  return sha256(devReplyText(row));
}
export interface FakeModel {
  requests: ConverseRequest[];
  send(request: ConverseRequest): Promise<ConverseResponse>;
}
/** Converse stand-in: `reply` returns the model text (or throws an error with a given name). */
export function fakeModel(reply: (request: ConverseRequest, n: number) => string | Error, usage = { inputTokens: 100, outputTokens: 20 }): FakeModel {
  const requests: ConverseRequest[] = [];
  return {
    requests,
    async send(request) {
      requests.push(request);
      const r = reply(request, requests.length);
      if (r instanceof Error) throw r;
      return { output: { message: { content: [{ text: r }] } }, stopReason: 'end_turn', usage, metrics: { latencyMs: 50 } };
    },
  };
}
/** Like fakeModel, but `reply` returns the whole Converse response (for stop reasons other than end_turn). */
export function fakeResponses(reply: (request: ConverseRequest, n: number) => ConverseResponse | string): FakeModel {
  const requests: ConverseRequest[] = [];
  return {
    requests,
    async send(request) {
      requests.push(request);
      const r = reply(request, requests.length);
      return typeof r === 'string' ? { output: { message: { content: [{ text: r }] } }, stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 20 }, metrics: { latencyMs: 50 } } : r;
    },
  };
}
export const awsError = (name: string) => Object.assign(new Error('upstream message that must never be kept'), { name });
export const TEST_GUARDRAIL = { id: 'gr-test', version: '1' };
/** The untrusted text of a Converse request: the content of its guardContent block. */
export function userText(request: ConverseRequest): string {
  const block = request.messages[0].content.find((b): b is { guardContent: { text: { text: string } } } => 'guardContent' in b);
  return block ? block.guardContent.text.text : '';
}
export const invokerFor = (m: FakeModel) => createBedrockInvoker({ guardrail: TEST_GUARDRAIL, send: m.send, sleep: async () => undefined, random: () => 0.5, now: () => NOW });
/** Ids listed in the classify prompt's JSON. */
export function promptIds(user: string): string[] {
  const data = JSON.parse(user.slice(user.indexOf('\n') + 1)) as { threads: { id: string }[] };
  return data.threads.map((t) => t.id);
}
/** A guardrail_intervened response carrying the given text. */
export const intervened = (text: string): ConverseResponse => ({ output: { message: { content: [{ text }] } }, stopReason: 'guardrail_intervened', usage: { inputTokens: 5, outputTokens: 0 }, metrics: { latencyMs: 10 } });
export function aiCtx(seed: Record<string, Rec[]>, model: FakeModel, opts: { now?: number } = {}) {
  const backend = fakeDb(seed);
  const logs: Rec[] = [];
  const ctx = { service: backend.db, bedrock: invokerFor(model), now: () => opts.now ?? NOW, log: (e: Rec) => logs.push(e) } as unknown as Ctx;
  return { ctx, backend, logs };
}
