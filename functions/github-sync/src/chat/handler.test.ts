import { PassThrough, type Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { GUARDRAIL_ASSISTANT_BLOCKED_TEXT, GUARDRAIL_BLOCKED_INPUT_MESSAGE, GUARDRAIL_BLOCKED_OUTPUT_MESSAGE, type ChatEvent, type GuardrailStats } from '@findingtrail/domain';
import { row } from '../../../../packages/domain/src/ai/testRows';
import { AiError } from '../ai/bedrock';
import type { GuardrailApplier, GuardrailVerdict } from '../ai/guardrail';
import { fakeDb } from '../testing/fakeDb';
import { createChatHandler, type ChatDeps } from './handler';
import { createChatStore, type ChatStore, type Reservation } from './store';
import { scriptedModel, type Step } from './testing';
import type { HistoryMessage } from './turn';

const NOW = Date.parse('2026-02-01T10:00:00Z');
const jwtFor = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.s`;
const SECRET = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
const QUESTION = 'What is the secret banana question?';
const CONV = '11111111-1111-4111-8111-111111111111';

/** In-memory ChatStore with the same rules as the SQL functions: per-user count, foreign conversations not found. */
function memoryStore(limit = 30, used: Record<string, number> = {}, globalLimit = Infinity) {
  const convs = new Map<string, { userId: string; title?: string }>();
  const messages: { id: string; conversationId: string; userId: string; role: string; content: string; guardrail?: GuardrailStats | null }[] = [];
  const quota = new Map(Object.entries(used));
  const global = { used: 0, limit: globalLimit };
  let n = 0;
  const store: ChatStore = {
    async reserve(userId, conversationId, text): Promise<Reservation> {
      const u = quota.get(userId) ?? 0;
      if (conversationId && convs.get(conversationId)?.userId !== userId) return { allowed: false, reason: 'not_found', used: u, limit };
      if (u >= limit) return { allowed: false, reason: 'quota_exceeded', used: u, limit };
      if (global.used >= global.limit) return { allowed: false, reason: 'capacity_exceeded', used: u, limit };
      global.used++;
      const cid = conversationId ?? `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
      if (!conversationId) convs.set(cid, { userId });
      const id = `m${++n}`;
      messages.push({ id, conversationId: cid, userId, role: 'user', content: text });
      quota.set(userId, u + 1);
      return { allowed: true, used: u + 1, limit, conversationId: cid, messageId: id };
    },
    async release(userId, messageId) {
      const i = messages.findIndex((m) => m.id === messageId && m.userId === userId);
      if (i >= 0) {
        messages.splice(i, 1);
        quota.set(userId, Math.max(0, (quota.get(userId) ?? 1) - 1));
        global.used = Math.max(0, global.used - 1);
      }
    },
    async saveAssistant(i) {
      const id = `a${++n}`;
      messages.push({ id, conversationId: i.conversationId, userId: i.userId, role: 'assistant', content: i.content, guardrail: i.guardrail ?? null });
      if (i.title) convs.get(i.conversationId)!.title = i.title;
      return id;
    },
    async loadHistory(userId, conversationId): Promise<HistoryMessage[]> {
      return messages.filter((m) => m.conversationId === conversationId && m.userId === userId).map((m) => ({ role: m.role as 'user' | 'assistant', text: m.content }));
    },
  };
  return { store, messages, convs, quota, global };
}

function setup(opts: { steps?: Step[]; whoami?: unknown; limit?: number; used?: Record<string, number>; globalLimit?: number; noModel?: boolean; noGuard?: boolean; guardError?: Error; verdict?: GuardrailVerdict; dataError?: boolean } = {}) {
  const mem = memoryStore(opts.limit, opts.used, opts.globalLimit);
  const { model, requests } = scriptedModel(opts.steps ?? [{ chunks: ['Hello ', 'there.\nFOLLOW_UPS: One? | Two?'] }]);
  const guardSeen: string[] = [];
  const guard: GuardrailApplier = {
    async apply(text) {
      guardSeen.push(text);
      if (opts.guardError) throw opts.guardError;
      return opts.verdict ?? { action: 'none' };
    },
  };
  const logs: Record<string, unknown>[] = [];
  const started: { statusCode: number; headers: Record<string, string> }[] = [];
  const rows = [row({ severity: 'critical', reply: `leak ${SECRET}` })];
  const deps: ChatDeps = {
    user: async () => fakeDb({}, { whoami: opts.whoami === undefined ? { is_admin: true, can_read: true } : opts.whoami }).db,
    service: async () => fakeDb({ app_config: [{ id: 'singleton', ai_model_id: 'us.anthropic.claude-sonnet-4-6', ai_max_tokens: 2048 }] }).db,
    store: async () => mem.store,
    model: opts.noModel ? undefined : model,
    guard: opts.noGuard ? undefined : guard,
    data: async () => {
      if (opts.dataError) throw new Error('db_error');
      return { rows, insightsRun: null };
    },
    start: (s, meta) => {
      started.push(meta);
      return s;
    },
    now: () => NOW,
    log: (e) => logs.push(e),
  };
  const handler = createChatHandler(deps);
  const call = async (over: { method?: string; path?: string; token?: string | null; body?: unknown; raw?: string } = {}) => {
    const token = over.token === undefined ? jwtFor('u1') : over.token;
    const chunks: string[] = [];
    const stream = new PassThrough();
    stream.on('data', (c: Buffer) => chunks.push(c.toString('utf8')));
    await handler(
      {
        requestContext: { http: { method: over.method ?? 'POST', path: over.path ?? '/chat/message' }, requestId: 'req-1' },
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: over.raw ?? JSON.stringify(over.body ?? { message: QUESTION }),
      },
      stream as unknown as Writable,
      { getRemainingTimeInMillis: () => 120_000 },
    );
    await new Promise((r) => setImmediate(r));
    const text = chunks.join('');
    return { meta: started.at(-1)!, text, events: text.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as ChatEvent) };
  };
  return { call, mem, requests, logs, started, guardSeen };
}
const err = (r: { text: string }) => JSON.parse(r.text) as { error: string; used?: number; limit?: number };

describe('chat handler: before streaming', () => {
  it('401 without a token or with a rejected token, and never calls the model', async () => {
    const s = setup({ whoami: false });
    const a = await s.call({ token: null });
    expect([a.meta.statusCode, err(a).error]).toEqual([401, 'unauthorized']);
    expect(s.requests).toHaveLength(0);
    const s2 = setup({ whoami: false });
    expect((await s2.call()).meta.statusCode).toBe(401);
    const s3 = setup();
    expect((await s3.call({ token: 'not-a-jwt' })).meta.statusCode).toBe(401);
  });
  it('404 and 405 for wrong path or method', async () => {
    const s = setup();
    expect((await s.call({ path: '/nope' })).meta.statusCode).toBe(404);
    const s2 = setup();
    expect((await s2.call({ method: 'GET' })).meta.statusCode).toBe(405);
  });
  it('400 for a bad body', async () => {
    for (const body of [{ message: '' }, { message: 'x'.repeat(2001) }, { message: 5 }, { message: 'hi', conversationId: 'nope' }]) {
      const s = setup();
      expect((await s.call({ body })).meta.statusCode).toBe(400);
    }
    const s = setup();
    expect((await s.call({ raw: 'not json' })).meta.statusCode).toBe(400);
  });
  it('503 when Bedrock is not configured, before reserving quota', async () => {
    const s = setup({ noModel: true });
    const r = await s.call();
    expect([r.meta.statusCode, err(r).error]).toEqual([503, 'ai_unavailable']);
    expect(s.mem.quota.size).toBe(0);
  });
  it('503 when the guardrail is not configured, before reserving quota', async () => {
    const s = setup({ noGuard: true });
    const r = await s.call();
    expect([r.meta.statusCode, err(r).error]).toEqual([503, 'ai_unavailable']);
    expect(s.requests).toHaveLength(0);
    expect(s.mem.quota.size).toBe(0);
  });
  it('429 with used and limit when the daily quota is exceeded, with no model call and no assistant message', async () => {
    const s = setup({ limit: 30, used: { u1: 30 } });
    const r = await s.call();
    expect(r.meta.statusCode).toBe(429);
    expect(err(r)).toEqual({ error: 'quota_exceeded', used: 30, limit: 30 });
    expect(s.requests).toHaveLength(0);
    expect(s.mem.messages).toHaveLength(0);
  });
  it('404 for a conversation that belongs to someone else', async () => {
    const s = setup();
    const first = await s.call({ token: jwtFor('owner') });
    const convId = (first.events[0] as { conversationId: string }).conversationId;
    const other = await s.call({ token: jwtFor('intruder'), body: { message: 'hi', conversationId: convId } });
    expect([other.meta.statusCode, err(other).error]).toEqual([404, 'not_found']);
    expect(s.requests).toHaveLength(1);
  });
});

describe('chat handler: streaming', () => {
  it('refuses a signed-in account the read gate refuses, before the quota or the model', async () => {
    const s = setup({ whoami: { is_admin: false, can_read: false } });
    const r = await s.call();
    expect([r.meta.statusCode, err(r).error]).toEqual([403, 'forbidden']);
    expect(s.requests).toHaveLength(0);
  });
  it('fails closed when whoami does not say can_read is exactly true', async () => {
    for (const whoami of [{ is_admin: true }, { is_admin: true, can_read: null }, { is_admin: true, can_read: 'true' }]) {
      const s = setup({ whoami });
      const r = await s.call();
      expect([r.meta.statusCode, err(r).error]).toEqual([403, 'forbidden']);
      expect(s.requests).toHaveLength(0);
    }
  });
  it('lets a non-admin viewer chat and streams meta, deltas, followups and done', async () => {
    const s = setup({ whoami: { is_admin: false, can_read: true, role: 'viewer' } });
    const r = await s.call();
    expect(r.meta.statusCode).toBe(200);
    expect(r.meta.headers['content-type']).toContain('application/x-ndjson');
    const types = r.events.map((e) => e.type);
    expect(types).toEqual(['meta', 'delta', 'delta', 'followups', 'done']);
    expect(r.events[0]).toMatchObject({ type: 'meta', quota: { used: 1, limit: 30 } });
    expect(r.events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text).join('')).toBe('Hello there.\n');
    expect(r.events[3]).toEqual({ type: 'followups', items: ['One?', 'Two?'] });
    expect(r.events[4]).toMatchObject({ type: 'done', quota: { used: 1, limit: 30 }, usage: { toolCalls: 0 } });
    const saved = s.mem.messages.filter((m) => m.role === 'assistant');
    expect(saved).toHaveLength(1);
    expect(saved[0].content).toBe('Hello there.');
    expect([...s.mem.convs.values()][0].title).toBe(QUESTION);
    expect(s.requests[0].modelId).toBe('us.anthropic.claude-sonnet-4-6');
    expect(JSON.stringify(s.requests[0].messages)).toContain('Today (UTC): 2026-02-01');
    expect(s.requests[0].messages.at(-1)!.content).toEqual([{ text: 'Today (UTC): 2026-02-01' }, { guardContent: { text: { text: QUESTION } } }]);
    expect(saved[0]).toMatchObject({ guardrail: null });
  });
  it('continues an existing conversation with its history', async () => {
    const s = setup({ steps: [{ text: 'First.' }, { text: 'Second.' }] });
    const first = await s.call();
    const convId = (first.events[0] as { conversationId: string }).conversationId;
    const second = await s.call({ body: { message: 'And now?', conversationId: convId } });
    expect(second.events.at(-1)).toMatchObject({ type: 'done', quota: { used: 2 } });
    const sent = s.requests[1].messages.map((m) => m.role);
    expect(sent).toEqual(['user', 'assistant', 'user']);
  });
  it('emits tool events and counts tool calls', async () => {
    const s = setup({ steps: [{ tools: [{ name: 'get_metrics_summary', input: {} }] }, { text: 'Total is 1.' }] });
    const r = await s.call();
    expect(r.events.map((e) => e.type)).toEqual(['meta', 'tool', 'delta', 'done']);
    expect(r.events.at(-1)).toMatchObject({ usage: { toolCalls: 1, inputTokens: 200 } });
  });
  it('streams a dashboard event from propose_dashboard, stores nothing but the text and the answer', async () => {
    const s = setup({ steps: [{ tools: [{ name: 'propose_dashboard', input: { title: 'Risk', widgets: [{ id: 'trend', type: 'trend' }] } }] }, { text: 'Preview ready.' }] });
    const r = await s.call();
    expect(r.events.map((e) => e.type)).toEqual(['meta', 'tool', 'dashboard', 'delta', 'done']);
    expect(JSON.stringify(s.mem.messages)).not.toContain('"widgets"');
  });
  it('dashboard builder mode: its own prompt, only its tools, and other tools are refused', async () => {
    const s = setup({ steps: [{ tools: [{ name: 'search_threads', input: {} }] }, { text: 'Here I only build dashboards.' }] });
    const r = await s.call({ body: { message: QUESTION, mode: 'dashboards' } });
    expect(r.meta.statusCode).toBe(200);
    expect(s.requests[0]!.system).toMatch(/Dashboard builder mode/);
    expect(s.requests[0]!.tools!.map((t) => t.toolSpec.name).sort()).toEqual(['get_app_help', 'get_developer_tracking', 'get_metrics_summary', 'get_tool_aggregates', 'propose_dashboard']);
    expect(JSON.stringify(s.requests[1]!.messages.at(-1))).toContain('not available in the dashboard builder');
    const general = setup();
    await general.call();
    expect(general.requests[0]!.system).not.toMatch(/Dashboard builder mode/);
    expect(general.requests[0]!.tools!.length).toBeGreaterThan(5);
    expect((await setup().call({ body: { message: QUESTION, mode: 'admin' } })).meta.statusCode).toBe(400);
  });
  it('passes a draft to the model inside the guarded block and does not store it', async () => {
    const draft = { title: 'Old board', spec: { version: 1, widgets: [{ id: 'trend', type: 'trend', weeks: 12, filters: {} }] } };
    const s = setup();
    const r = await s.call({ body: { message: 'add a kpi', draft } });
    expect(r.events.at(-1)).toMatchObject({ type: 'done' });
    const guarded = s.requests[0].messages.at(-1)!.content.find((b) => 'guardContent' in b) as { guardContent: { text: { text: string } } };
    expect(guarded.guardContent.text.text).toContain('add a kpi');
    expect(guarded.guardContent.text.text).toContain('Current dashboard draft the user wants to change:');
    expect(guarded.guardContent.text.text).toContain('"Old board"');
    expect(s.mem.messages.find((m) => m.role === 'user')!.content).toBe('add a kpi');
    expect([...s.mem.convs.values()][0].title).toBe('add a kpi');
  });
  it('400 for an invalid draft', async () => {
    for (const draft of [{ title: 'x', spec: { version: 1, widgets: [{ id: 'a', type: 'sql' }] } }, 'nope', { title: '', spec: { version: 1, widgets: [] } }]) {
      const s = setup();
      expect((await s.call({ body: { message: 'hi', draft } })).meta.statusCode).toBe(400);
      expect(s.requests).toHaveLength(0);
    }
  });
  it('releases the quota when Bedrock refuses the call before running the model', async () => {
    const cases: [AiError, string][] = [
      [new AiError('access_denied'), 'model_access_denied'],
      [new AiError('throttled'), 'throttled'],
    ];
    for (const [e, code] of cases) {
      const s = setup({ steps: [{ error: e }] });
      const r = await s.call();
      expect(r.meta.statusCode).toBe(200);
      expect(r.events.at(-1)).toEqual({ type: 'error', code });
      expect(s.mem.messages).toHaveLength(0);
      expect(s.mem.quota.get('u1')).toBe(0);
      expect(s.mem.global.used).toBe(0);
    }
  });
  it('keeps the user and global quota when a model call failed in a way that may have billed tokens', async () => {
    const s = setup({ steps: [{ error: new AiError('model_error') }] });
    const r = await s.call();
    expect(r.events.at(-1)).toEqual({ type: 'error', code: 'model_error' });
    expect(s.mem.quota.get('u1')).toBe(1);
    expect(s.mem.global.used).toBe(1);
    expect(s.logs.find((l) => l.event === 'chat_quota_kept')).toMatchObject({ code: 'model_error' });
  });
  it('emits an error event when the stream fails midway, keeping the text already sent and the quota', async () => {
    const s = setup({ steps: [{ chunks: ['partial'], error: new AiError('model_error') }] });
    const r = await s.call();
    expect(r.events.at(-1)).toEqual({ type: 'error', code: 'model_error' });
    expect(s.mem.quota.get('u1')).toBe(1);
  });
  it('keeps the quota for invalid_tool_use, which happens after a model call was billed', async () => {
    const s = setup({ steps: [{ tools: [{ name: 'nope' }] }, { tools: [{ name: 'nope2' }] }] });
    const r = await s.call();
    expect(r.events.at(-1)).toEqual({ type: 'error', code: 'invalid_tool_use' });
    expect(s.mem.quota.get('u1')).toBe(1);
    expect(s.mem.global.used).toBe(1);
  });
  it('releases the quota when loading data fails, before any model call', async () => {
    const s = setup({ dataError: true });
    const r = await s.call();
    expect(r.events.at(-1)).toEqual({ type: 'error', code: 'internal_error' });
    expect(s.requests).toHaveLength(0);
    expect(s.mem.quota.get('u1')).toBe(0);
    expect(s.mem.global.used).toBe(0);
  });
  it('429 capacity_exceeded when the global daily ceiling is reached, with no model call', async () => {
    const s = setup({ globalLimit: 1 });
    expect((await s.call()).meta.statusCode).toBe(200);
    const r = await s.call({ token: jwtFor('u2') });
    expect([r.meta.statusCode, err(r)]).toEqual([429, { error: 'capacity_exceeded' }]);
    expect(s.requests).toHaveLength(1);
    expect(s.mem.quota.get('u2')).toBeUndefined();
    expect(s.logs.find((l) => l.event === 'chat_capacity_exceeded')).toBeDefined();
  });
  it('treats an empty model answer as an error', async () => {
    const s = setup({ steps: [{ chunks: [] }] });
    expect((await s.call()).events.at(-1)).toEqual({ type: 'error', code: 'model_error' });
    expect(s.mem.quota.get('u1')).toBe(1);
  });
  it('masks secrets in the stored answer', async () => {
    const s = setup({ steps: [{ text: `Found ${SECRET} in a comment.` }] });
    await s.call();
    expect(s.mem.messages.find((m) => m.role === 'assistant')!.content).not.toContain(SECRET);
  });
  it('logs no prompt, question, answer or comment text', async () => {
    const s = setup({ steps: [{ tools: [{ name: 'get_thread', input: { id: 'r/x#1:t' } }] }, { chunks: ['Answer with banana.\nFOLLOW_UPS: q'] }] });
    await s.call();
    const bad = setup({ steps: [{ error: new Error(`upstream echoed ${QUESTION}`) }] });
    await bad.call();
    const all = JSON.stringify([...s.logs, ...bad.logs]);
    for (const needle of [QUESTION, 'banana', SECRET, 'leak', 'FindingTrail assistant', 'Today (UTC)']) expect(all).not.toContain(needle);
    expect(s.logs.find((l) => l.event === 'chat_turn')).toMatchObject({ correlationId: 'req-1', modelId: 'us.anthropic.claude-sonnet-4-6' });
  });
});

describe('chat handler: guardrail', () => {
  const blockedEvent = (r: { events: ChatEvent[] }) => r.events.at(-1) as Extract<ChatEvent, { type: 'blocked' }>;

  it.each([
    ['input', GUARDRAIL_BLOCKED_INPUT_MESSAGE],
    ['output', GUARDRAIL_BLOCKED_OUTPUT_MESSAGE],
  ] as const)('ends a blocked %s turn with a blocked event, keeps the quota and stores counts only', async (direction, message) => {
    const s = setup({ steps: [{ text: message, stopReason: 'guardrail_intervened' }], verdict: { action: 'blocked', policies: ['prompt_attack'] } });
    const r = await s.call();
    expect(r.events.some((e) => e.type === 'error')).toBe(false);
    expect(blockedEvent(r)).toMatchObject({ type: 'blocked', direction, quota: { used: 1, limit: 30 } });
    expect(s.requests).toHaveLength(1);
    expect(s.mem.quota.get('u1')).toBe(1);
    const saved = s.mem.messages.find((m) => m.role === 'assistant')!;
    expect(saved.content).toBe(GUARDRAIL_ASSISTANT_BLOCKED_TEXT);
    expect(saved.guardrail).toMatchObject(direction === 'input' ? { blockedInput: 1, policies: { prompt_attack: 1 } } : { blockedOutput: 1, policies: { unknown: 1 } });
    expect(blockedEvent(r).messageId).toMatch(/^a\d+$/);
    expect(JSON.stringify(saved)).not.toContain(QUESTION);
    expect(s.mem.messages.filter((m) => m.role === 'assistant')).toHaveLength(1);
    expect([...s.mem.convs.values()][0].title).toBe(QUESTION);
    const entry = s.logs.find((l) => l.event === 'chat_guardrail');
    expect(entry).toMatchObject({ direction, blockedInput: direction === 'input' ? 1 : 0, blockedOutput: direction === 'output' ? 1 : 0, modelId: 'us.anthropic.claude-sonnet-4-6' });
    const all = JSON.stringify(s.logs);
    for (const needle of [QUESTION, 'banana', SECRET, message]) expect(all).not.toContain(needle);
    expect(s.logs.some((l) => l.event === 'chat_error')).toBe(false);
  });

  it('saves a masked tool result with stats.masked and leaves the turn normal', async () => {
    const s = setup({ steps: [{ tools: [{ name: 'get_metrics_summary', input: {} }] }, { text: 'Total is 1.' }], verdict: { action: 'masked', text: 'MASKED' } });
    const r = await s.call();
    expect(r.events.at(-1)).toMatchObject({ type: 'done' });
    const saved = s.mem.messages.find((m) => m.role === 'assistant')!;
    expect(saved.guardrail).toMatchObject({ masked: 1, blockedInput: 0, blockedOutput: 0 });
    expect(JSON.stringify(s.requests[1].messages)).toContain('MASKED');
    expect(s.logs.find((l) => l.event === 'chat_turn')).toMatchObject({ guardrailMasked: 1 });
  });

  it('keeps the quota and reports an error when ApplyGuardrail fails on a tool result (a model call was billed)', async () => {
    const s = setup({ steps: [{ tools: [{ name: 'get_metrics_summary', input: {} }] }, { text: 'never' }], guardError: new AiError('throttled') });
    const r = await s.call();
    expect(r.events.at(-1)).toEqual({ type: 'error', code: 'throttled' });
    expect(s.requests).toHaveLength(1);
    expect(s.mem.quota.get('u1')).toBe(1);
  });
});

describe('createChatStore', () => {
  it('stores the guardrail counts on the assistant row', async () => {
    const f = fakeDb({ chat_messages: [], chat_conversations: [{ id: 'c' }] });
    const store = createChatStore(f.db, () => NOW);
    const g = { blockedInput: 1, blockedOutput: 0, masked: 0, toolResultsWithheld: 0, policies: { prompt_attack: 1 } };
    await store.saveAssistant({ conversationId: 'c', userId: 'u', content: 'x', modelId: 'm', inputTokens: 0, outputTokens: 0, toolCalls: 0, guardrail: g });
    await store.saveAssistant({ conversationId: 'c', userId: 'u', content: 'y', modelId: 'm', inputTokens: 0, outputTokens: 0, toolCalls: 0 });
    const rows = f.tables.chat_messages as { guardrail: unknown }[];
    expect(rows.map((r) => r.guardrail)).toEqual([g, null]);
  });
  it('drops a blocked assistant message together with the question before it', async () => {
    const t = (n: number) => `2026-01-01T00:00:0${n}Z`;
    const exp = '2026-03-01T00:00:00Z';
    const blocked = { blockedInput: 1, blockedOutput: 0, masked: 0, toolResultsWithheld: 0, policies: { unknown: 1 } };
    const masked = { blockedInput: 0, blockedOutput: 0, masked: 1, toolResultsWithheld: 0, policies: {} };
    const f = fakeDb({
      chat_messages: [
        { id: '1', conversation_id: 'c', user_id: 'u', role: 'user', content: 'q1', created_at: t(0), expires_at: exp },
        { id: '2', conversation_id: 'c', user_id: 'u', role: 'assistant', content: 'a1', created_at: t(1), expires_at: exp, guardrail: masked },
        { id: '3', conversation_id: 'c', user_id: 'u', role: 'user', content: 'ATTACK', created_at: t(2), expires_at: exp },
        { id: '4', conversation_id: 'c', user_id: 'u', role: 'assistant', content: 'blocked text', created_at: t(3), expires_at: exp, guardrail: blocked },
        { id: '5', conversation_id: 'c', user_id: 'u', role: 'user', content: 'q3', created_at: t(4), expires_at: exp },
        { id: '6', conversation_id: 'c', user_id: 'u', role: 'assistant', content: 'a3', created_at: t(5), expires_at: exp, guardrail: null },
      ],
    });
    const store = createChatStore(f.db, () => NOW);
    const h = await store.loadHistory('u', 'c');
    expect(h.map((m) => m.text)).toEqual(['q1', 'a1', 'q3', 'a3']);
    expect(JSON.stringify(h)).not.toContain('ATTACK');
  });
  it('maps the rpc results and throws a body-free error on failure', async () => {
    const calls: { fn: string; args: Record<string, unknown> }[] = [];
    const db = {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        calls.push({ fn, args });
        return fn === 'chat_reserve_message_b64'
          ? { data: { allowed: false, reason: 'quota_exceeded', used: 30, limit: 30 }, error: null }
          : { data: null, error: { message: 'secret detail' } };
      },
    };
    const store = createChatStore(db as never);
    expect(await store.reserve('u', null, 'Explain <script>alert(1)</script>')).toEqual({ allowed: false, reason: 'quota_exceeded', used: 30, limit: 30 });
    // The question travels base64-encoded so the managed firewall does not block it.
    expect(JSON.stringify(calls[0])).not.toContain('<script>');
    expect(Buffer.from(String(calls[0]!.args.p_content_b64), 'base64').toString('utf8')).toBe('Explain <script>alert(1)</script>');
    await expect(store.release('u', 'm')).rejects.toThrow('db_error');
  });
  it('maps the global ceiling reason', async () => {
    const db = { rpc: async () => ({ data: { allowed: false, reason: 'capacity_exceeded', used: 3, limit: 30 }, error: null }) };
    expect(await createChatStore(db as never).reserve('u', null, 'hi')).toEqual({ allowed: false, reason: 'capacity_exceeded', used: 3, limit: 30 });
  });
  it('saves the answer and the conversation title base64-encoded', async () => {
    const f = fakeDb({ chat_conversations: [{ id: 'c1', user_id: 'u', title: null }] });
    const store = createChatStore(f.db, () => NOW);
    const answer = 'XSS looks like <script>alert(1)</script> and traversal like ../../etc/passwd';
    await store.saveAssistant({ conversationId: 'c1', userId: 'u', content: answer, modelId: 'm', inputTokens: 1, outputTokens: 1, toolCalls: 0, title: 'What is <script>?' } as never);
    expect(f.rows('chat_messages')[0]).toMatchObject({ role: 'assistant', content: answer });
    expect(f.rows('chat_conversations')[0]).toMatchObject({ title: 'What is <script>?' });
    const wire = JSON.stringify(f.rpcCalls);
    for (const needle of ['<script>', '../../']) expect(wire).not.toContain(needle);
    expect(f.writes).not.toContain('insert:chat_messages');
  });
  it('loads only the own, unexpired history, oldest first', async () => {
    const f = fakeDb({
      chat_messages: [
        { id: '1', conversation_id: 'c', user_id: 'u', role: 'user', content: 'q1', created_at: '2026-01-01T00:00:00Z', expires_at: '2026-03-01T00:00:00Z' },
        { id: '2', conversation_id: 'c', user_id: 'u', role: 'assistant', content: 'a1', created_at: '2026-01-01T00:00:01Z', expires_at: '2026-03-01T00:00:00Z' },
        { id: '3', conversation_id: 'c', user_id: 'other', role: 'user', content: 'x', created_at: '2026-01-01T00:00:02Z', expires_at: '2026-03-01T00:00:00Z' },
        { id: '4', conversation_id: 'c', user_id: 'u', role: 'user', content: 'old', created_at: '2025-01-01T00:00:00Z', expires_at: '2025-02-01T00:00:00Z' },
      ],
    });
    const store = createChatStore(f.db, () => NOW);
    expect(await store.loadHistory('u', 'c')).toEqual([{ role: 'user', text: 'q1' }, { role: 'assistant', text: 'a1' }]);
  });
});
