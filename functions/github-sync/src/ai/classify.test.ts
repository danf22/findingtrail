import { describe, expect, it } from 'vitest';
import { GUARDRAIL_BLOCKED_INPUT_MESSAGE, GUARDRAIL_BLOCKED_OUTPUT_MESSAGE } from '@findingtrail/domain';
import { aiCtx, aiSeed, comment, COMMENT_TEXT, fakeModel, fakeResponses, hashOf, intervened, invokerFor, NOW, promptIds, SECRET, thread, userText } from '../testing/aiFixtures';
import { runClassify } from './classify';
const answer = (user: string, label = 'fixed') =>
  JSON.stringify({ classifications: promptIds(user).map((id) => ({ id, label, confidence: 0.9 })) });
const opts = { trigger: 'manual' as const, requestedBy: 'u1', deadline: NOW + 250_000 };
function seeded() {
  const base = aiSeed();
  return aiSeed({
    reply_classifications: [
      { thread_id: 't2', label: 'other', confidence: 0.5, source: 'ai', ai_label: 'other', input_hash: hashOf(base, 't2') },
      { thread_id: 't3', label: 'risk_accepted', confidence: 1, source: 'admin', ai_label: 'fixed', input_hash: 'stale' },
      { thread_id: 't4', label: 'question', confidence: 0.5, source: 'ai', ai_label: 'question', input_hash: 'stale' },
    ],
  });
}
describe('runClassify', () => {
  it('classifies only new or changed threads, keeps admin rows, sends masked text, records tokens', async () => {
    const model = fakeModel((r) => {
      const ids = promptIds(userText(r));
      return JSON.stringify({
        classifications: [
          { id: ids[0], label: 'false_positive', confidence: 0.8 },
          { id: ids[1], label: 'not-a-label', confidence: 0.8 },
          { id: 'unknown', label: 'fixed', confidence: 1 },
        ],
      });
    });
    const { ctx, backend } = aiCtx(seeded(), model);
    const out = await runClassify(ctx, ctx.bedrock!, opts);
    const user = userText(model.requests[0]);
    expect(promptIds(user).sort()).toEqual(['t1', 't4']);
    expect(user).toContain('[REDACTED]');
    expect(user).not.toContain(SECRET);
    expect(out.stats).toEqual({ classified: 1, skipped: 1, remaining: 0, skippedIds: ['t4'] });
    expect(out.status).toBe('succeeded');
    const rc = Object.fromEntries(backend.rows('reply_classifications').map((r) => [r.thread_id, r]));
    expect(rc.t1).toMatchObject({ label: 'false_positive', source: 'ai', model_id: 'us.amazon.ergo-1.0' });
    expect(rc.t3).toMatchObject({ label: 'risk_accepted', source: 'admin', input_hash: 'stale' });
    expect(rc.t4).toMatchObject({ label: 'question', input_hash: 'stale' });
    expect(backend.rows('ai_runs')[0]).toMatchObject({ kind: 'classify', status: 'succeeded', input_tokens: 100, output_tokens: 20, trigger: 'manual', requested_by: 'u1' });
  });
  it('does not overwrite a correction made while the model was running', async () => {
    let backendRef: ReturnType<typeof aiCtx>['backend'] | undefined;
    const model = fakeModel((r) => {
      const hit = backendRef!.rows('reply_classifications').find((x) => x.thread_id === 't1');
      const corrected = { thread_id: 't1', label: 'risk_accepted', confidence: 1, source: 'admin', ai_label: null };
      if (hit) Object.assign(hit, corrected);
      else backendRef!.rows('reply_classifications').push(corrected);
      return answer(userText(r));
    });
    const { ctx, backend } = aiCtx(seeded(), model);
    backendRef = backend;
    await runClassify(ctx, ctx.bedrock!, opts);
    const t1 = backend.rows('reply_classifications').find((r) => r.thread_id === 't1');
    expect(t1).toMatchObject({ label: 'risk_accepted', source: 'admin' });
  });
  it('stops as partial when less than 60 s remain before the deadline', async () => {
    const model = fakeModel((r) => answer(userText(r)));
    const { ctx, backend } = aiCtx(aiSeed(), model);
    const out = await runClassify(ctx, ctx.bedrock!, { ...opts, deadline: NOW + 30_000 });
    expect(model.requests).toHaveLength(0);
    expect(out.status).toBe('partial');
    expect(out.stats.remaining).toBe(4);
    expect(backend.rows('ai_runs')[0]).toMatchObject({ status: 'partial' });
  });
  it('caps one invocation at 150 threads in batches of 15', async () => {
    const seed = aiSeed();
    for (let i = 0; i < 160; i++) {
      seed.threads.push(thread(`n${i}`));
      seed.comments.push(comment(`n${i}`, 'dev', `reply ${i}`));
    }
    const model = fakeModel((r) => answer(userText(r)));
    const { ctx, backend } = aiCtx(seed, model);
    const out = await runClassify(ctx, ctx.bedrock!, opts);
    expect(model.requests).toHaveLength(10);
    expect(out.stats).toEqual({ classified: 150, skipped: 0, remaining: 14 });
    expect(out.status).toBe('partial');
    expect(backend.rows('reply_classifications')).toHaveLength(150);
  });
  it('puts threads skipped or blocked in recent runs last, so 20 blocked threads never starve the other 180', async () => {
    const seed = aiSeed();
    seed.threads = [];
    seed.comments = [];
    const blockedIds = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const id = `n${String(i).padStart(3, '0')}`;
      // Blocked threads are the newest, so the old order would put all of them first in every run.
      const stamp = `2026-01-10T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z`;
      seed.threads.push({ ...thread(id), created_at: stamp });
      const blockedThread = i >= 180;
      seed.comments.push(comment(id, 'dev', blockedThread ? `BLOCKME ${id}` : `reply ${id}`));
      if (blockedThread) blockedIds.add(id);
    }
    const model = fakeResponses((r) => (userText(r).includes('BLOCKME') ? intervened(GUARDRAIL_BLOCKED_INPUT_MESSAGE) : answer(userText(r))));
    const { ctx, backend } = aiCtx(seed, model);
    const first = await runClassify(ctx, ctx.bedrock!, opts);
    // No history yet: the 150 newest are tried, the 20 blocked ones among them.
    expect(first.stats.classified).toBe(130);
    expect(first.stats.skipped).toBe(20);
    expect(first.stats.blocked?.map((b) => b.thread).sort()).toEqual([...blockedIds].sort());
    expect(first.stats.remaining).toBe(50);
    const second = await runClassify(ctx, ctx.bedrock!, opts);
    // The blocked ones go last now, so the 50 never-tried threads are classified first.
    expect(second.stats.classified).toBe(50);
    const stored = new Set(backend.rows('reply_classifications').map((r) => r.thread_id as string));
    expect([...stored].filter((id) => !blockedIds.has(id))).toHaveLength(180);
    for (const id of blockedIds) expect(stored.has(id)).toBe(false);
    const third = await runClassify(ctx, ctx.bedrock!, opts);
    expect(third.stats.classified).toBe(0);
    expect(third.stats.skipped).toBe(20);
  });
  it('records skipped ids and orders them after fresh threads on the next run', async () => {
    const seed = aiSeed();
    seed.threads = [thread('a'), thread('b')];
    seed.comments = [comment('a', 'dev', 'reply a'), comment('b', 'dev', 'reply b')];
    // The model never labels thread a.
    const model = fakeModel((r) => JSON.stringify({ classifications: promptIds(userText(r)).filter((id) => id !== 'a').map((id) => ({ id, label: 'fixed', confidence: 1 })) }));
    const { ctx, backend } = aiCtx(seed, model);
    const out = await runClassify(ctx, ctx.bedrock!, opts);
    expect(out.stats.skippedIds).toEqual(['a']);
    expect(backend.rows('ai_runs').find((r) => r.id === out.runId)?.stats).toMatchObject({ skippedIds: ['a'] });
    backend.rows('threads').push(thread('c'));
    backend.rows('comments').push(comment('c', 'dev', 'reply c'));
    const next = fakeModel((r) => answer(userText(r)));
    await runClassify(ctx, invokerFor(next), opts);
    // One batch: c (never tried) comes before a (skipped last time).
    expect(promptIds(userText(next.requests[0]))).toEqual(['c', 'a']);
  });
  it('ignores a thread whose stored first_dev_reply_at has no developer comment left', async () => {
    const seed = aiSeed();
    seed.threads = [thread('x')];
    seed.comments = [{ ...comment('x', 'dev', 'ci helper text'), role: 'other_bot' }];
    const model = fakeModel((r) => answer(userText(r)));
    const { ctx } = aiCtx(seed, model);
    const out = await runClassify(ctx, ctx.bedrock!, opts);
    expect(model.requests).toHaveLength(0);
    expect(out.stats).toEqual({ classified: 0, skipped: 0, remaining: 0 });
  });
  it('gives Ergo at least 8192 output tokens and other models at most 2000', async () => {
    const model = fakeModel((r) => answer(userText(r)));
    const a = aiCtx(aiSeed(), model);
    await runClassify(a.ctx, a.ctx.bedrock!, opts);
    expect(model.requests[0].inferenceConfig.maxTokens).toBeGreaterThanOrEqual(8192);
    const other = fakeModel((r) => answer(userText(r)));
    const seed = aiSeed({ app_config: [{ id: 'singleton', ai_model_id: 'us.anthropic.claude-sonnet-4-6', ai_max_tokens: 6000 }] });
    const b = aiCtx(seed, other);
    await runClassify(b.ctx, invokerFor(other), opts);
    expect(other.requests[0].inferenceConfig.maxTokens).toBe(2000);
  });
  it('records a failed run with an error code when the first call is denied', async () => {
    const model = fakeModel(() => Object.assign(new Error('x'), { name: 'AccessDeniedException' }));
    const { ctx, backend, logs } = aiCtx(aiSeed(), model);
    const out = await runClassify(ctx, ctx.bedrock!, opts);
    expect(out).toMatchObject({ status: 'failed', errorCode: 'model_access_denied' });
    expect(backend.rows('ai_runs')[0]).toMatchObject({ status: 'failed', error_code: 'model_access_denied' });
    expect(JSON.stringify(logs)).not.toContain(COMMENT_TEXT);
  });
  it('sends every request through the guardrail with the data guarded and the instructions as plain system text', async () => {
    const model = fakeModel((r) => answer(userText(r)));
    const { ctx } = aiCtx(aiSeed(), model);
    await runClassify(ctx, ctx.bedrock!, opts);
    const req = model.requests[0];
    expect(req.guardrailConfig).toEqual({ guardrailIdentifier: 'gr-test', guardrailVersion: '1', trace: 'disabled' });
    expect(req.messages[0].content).toEqual([{ guardContent: { text: { text: userText(req) } } }]);
    expect(req.system).toHaveLength(1);
    expect(req.system[0]).toHaveProperty('text');
  });
  describe('guardrail', () => {
    const many = () => {
      const seed = aiSeed();
      for (let i = 0; i < 20; i++) {
        seed.threads.push(thread(`n${i}`));
        seed.comments.push(comment(`n${i}`, 'dev', `reply ${i}`));
      }
      return seed;
    };
    it('splits a blocked batch until only the flagged thread is skipped, without parsing blocked text', async () => {
      const flagged = (r: Parameters<typeof userText>[0]) => userText(r).includes('reply 13');
      const model = fakeResponses((r) => (flagged(r) ? intervened(GUARDRAIL_BLOCKED_INPUT_MESSAGE) : answer(userText(r))));
      const { ctx, backend, logs } = aiCtx(many(), model);
      const out = await runClassify(ctx, ctx.bedrock!, opts);
      expect(model.requests.length).toBeGreaterThan(2);
      // Only a refused thread is left out and nothing remains: the run succeeded, the block is still counted.
      expect(out.errorCode).toBeNull();
      expect(out.status).toBe('succeeded');
      expect(out.stats).toEqual({
        classified: 23,
        skipped: 1,
        remaining: 0,
        guardrail: { blockedInput: 1, blockedOutput: 0, masked: 0, toolResultsWithheld: 0, policies: { unknown: 1 } },
        blocked: [{ thread: 'n13', direction: 'input', policies: ['unknown'] }],
      });
      expect(backend.rows('reply_classifications')).toHaveLength(23);
      expect(backend.rows('reply_classifications').map((r) => r.thread_id)).not.toContain('n13');
      const run = backend.rows('ai_runs')[0];
      expect(run).toMatchObject({ status: 'succeeded', error_code: null });
      expect(run.stats).toMatchObject({ guardrail: { blockedInput: 1 } });
      const stored = JSON.stringify([run, logs]);
      for (const forbidden of [COMMENT_TEXT, SECRET, GUARDRAIL_BLOCKED_INPUT_MESSAGE]) expect(stored).not.toContain(forbidden);
      expect(logs.find((l) => l.event === 'ai_run')).toMatchObject({ guardrailBlockedInput: 1, guardrailBlockedOutput: 0, guardrailMasked: 0 });
    });
    it('succeeds with every thread refused on its own, counting an output block per thread', async () => {
      const model = fakeResponses(() => intervened(GUARDRAIL_BLOCKED_OUTPUT_MESSAGE));
      const { ctx, backend } = aiCtx(aiSeed(), model);
      const out = await runClassify(ctx, ctx.bedrock!, opts);
      expect(out).toMatchObject({ status: 'succeeded', errorCode: null });
      expect(out.stats.classified).toBe(0);
      expect(out.stats.skipped).toBeGreaterThan(0);
      // Every thread ends up alone in a refused request: one output block per thread.
      expect(out.stats.guardrail).toMatchObject({ blockedInput: 0, blockedOutput: out.stats.skipped });
      expect(model.requests).toHaveLength(2 * out.stats.skipped - 1);
      expect(backend.rows('reply_classifications')).toHaveLength(0);
      expect(backend.rows('ai_runs')[0]).toMatchObject({ status: 'succeeded', error_code: null });
    });
    it('uses a masked answer normally and counts it', async () => {
      const model = fakeResponses((r) => ({ ...intervened(answer(userText(r))) }));
      const { ctx, backend } = aiCtx(aiSeed(), model);
      const out = await runClassify(ctx, ctx.bedrock!, opts);
      expect(out.status).toBe('succeeded');
      expect(out.errorCode).toBeNull();
      expect(out.stats.classified).toBe(4);
      expect(out.stats.guardrail).toMatchObject({ masked: 1, blockedInput: 0 });
      expect(backend.rows('reply_classifications')).toHaveLength(4);
    });
    it('leaves stats without a guardrail key when nothing happened', async () => {
      const { ctx } = aiCtx(aiSeed(), fakeModel((r) => answer(userText(r))));
      expect((await runClassify(ctx, ctx.bedrock!, opts)).stats).not.toHaveProperty('guardrail');
    });
  });
});
