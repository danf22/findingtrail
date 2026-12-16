import { describe, expect, it } from 'vitest';
import type { Ctx } from '../context';
import { fakeDb } from '../testing/fakeDb';
import { reroleComments } from './rerole';
type Rec = Record<string, unknown>;
const NOW = Date.parse('2026-02-01T00:00:00Z');
const GL = 'gitlab.example/grp/proj';
const BOT = 'project_42_bot_a1b2c3';
const comment = (id: number, thread: string, author: string, role: string, at: string, extra: Rec = {}): Rec => ({ github_id: id, thread_id: thread, author, role, body: 'x', created_at: at, deleted: false, ...extra });
const thread = (id: string, extra: Rec = {}): Rec => ({ id, repo: id.split('#')[0], pr_number: 1, kind: 'conversation', tool: 'aikido', resolved: false, first_dev_reply_at: null, resolved_by_kind: null, ...extra });
function setup(seed: Record<string, Rec[]>, clock = { now: NOW }) {
  const db = fakeDb({
    app_config: [{ id: 'singleton', non_developer_accounts: ['ci-helper'] }],
    repos: [{ full_name: 'acme/a', source: 'github' }, { full_name: GL, source: 'gitlab' }],
    ...seed,
  });
  const logs: Rec[] = [];
  const ctx = { service: db.db, now: () => clock.now, log: (e: Rec) => logs.push(e) } as unknown as Ctx;
  return { ctx, db, logs, clock };
}
const body = (r: { body: unknown }) => r.body as Rec;
const roles = (db: ReturnType<typeof fakeDb>) => Object.fromEntries(db.rows('comments').map((c) => [c.github_id, c.role]));
const seed = (): Record<string, Rec[]> => ({
  threads: [
    thread('acme/a#1:c', { first_dev_reply_at: '2026-01-02T00:00:00Z' }),
    thread(`${GL}#1:c`, { first_dev_reply_at: '2026-01-02T00:00:00Z', resolved_by_kind: 'person', resolved_by: BOT, resolved: true }),
    thread('acme/a#2:c', { first_dev_reply_at: '2026-01-02T00:00:00Z', resolved_by_kind: 'person', resolved_by: 'ci-helper', resolved: true }),
    thread('acme/a#3:c', { first_dev_reply_at: '2026-01-02T00:00:00Z' }),
    thread('acme/a#4:c', { first_dev_reply_at: '2026-01-02T00:00:00Z' }),
  ],
  comments: [
    comment(1, 'acme/a#1:c', 'scanner', 'aikido', '2026-01-01T00:00:00Z'),
    comment(2, 'acme/a#1:c', 'ci-helper', 'dev', '2026-01-02T00:00:00Z'),
    comment(3, 'acme/a#1:c', 'maria', 'dev', '2026-01-03T00:00:00Z'),
    comment(4, 'acme/a#1:c', 'maria', 'dev', '2026-01-01T12:00:00Z', { deleted: true }),
    comment(5, `${GL}#1:c`, BOT, 'dev', '2026-01-02T00:00:00Z'),
    comment(6, `${GL}#1:c`, 'grp-user', 'dev', '2026-01-05T00:00:00Z'),
    comment(7, 'acme/a#2:c', 'ci-helper', 'dev', '2026-01-02T00:00:00Z'),
    comment(8, 'acme/a#3:c', 'olduser', 'other_bot', '2026-01-02T00:00:00Z'),
    comment(9, 'acme/a#3:c', 'dependabot[bot]', 'other_bot', '2026-01-04T00:00:00Z'),
    comment(10, `${GL}#1:c`, 'project_9_bot_zz', 'other_bot', '2026-01-02T00:00:00Z'),
    comment(11, 'acme/a#4:c', 'lib-bot[bot]', 'dev', '2026-01-02T00:00:00Z'),
  ],
  reply_classifications: [
    { thread_id: 'acme/a#2:c', label: 'x', source: 'ai' },
    { thread_id: 'acme/a#4:c', label: 'x', source: 'admin' },
    { thread_id: 'acme/a#1:c', label: 'x', source: 'ai' },
  ],
});
describe('reroleComments', () => {
  it('recomputes roles, first dev reply, resolver kind and AI labels, and is idempotent', async () => {
    const s = setup(seed());
    const r = await reroleComments(s.ctx, {}, NOW + 300_000);
    expect(r.statusCode).toBe(200);
    expect(body(r)).toMatchObject({ status: 'ok', next: null, removed: 1 });
    expect(roles(s.db)).toEqual({ 1: 'aikido', 2: 'other_bot', 3: 'dev', 4: 'dev', 5: 'other_bot', 6: 'dev', 7: 'other_bot', 8: 'dev', 9: 'other_bot', 10: 'other_bot', 11: 'other_bot' });
    const t = (id: string) => s.db.rows('threads').find((x) => x.id === id)!;
    expect(t('acme/a#1:c').first_dev_reply_at).toBe('2026-01-03T00:00:00Z');
    expect(t(`${GL}#1:c`)).toMatchObject({ first_dev_reply_at: '2026-01-05T00:00:00Z', resolved_by_kind: 'aikido' });
    expect(t('acme/a#2:c')).toMatchObject({ first_dev_reply_at: null, resolved_by_kind: 'aikido' });
    expect(t('acme/a#3:c').first_dev_reply_at).toBe('2026-01-02T00:00:00Z');
    expect(t('acme/a#4:c').first_dev_reply_at).toBeNull();
    // The AI label of the thread without developer reply goes; the admin label and the label of a thread with a reply stay.
    expect(s.db.rows('reply_classifications').map((c) => c.thread_id).sort()).toEqual(['acme/a#1:c', 'acme/a#4:c']);
    const again = await reroleComments(s.ctx, {}, NOW + 300_000);
    expect(body(again)).toMatchObject({ status: 'ok', changed: 0, removed: 0 });
    expect(JSON.stringify(s.logs)).not.toContain('ci-helper');
  });
  it('keeps a listed scanner account as a scanner and does not touch scanner rows', async () => {
    const s = setup({
      app_config: [{ id: 'singleton', non_developer_accounts: ['aikido-security[bot]'] }],
      threads: [thread('acme/a#1:c')],
      comments: [comment(1, 'acme/a#1:c', 'aikido-security[bot]', 'aikido', '2026-01-01T00:00:00Z'), comment(2, 'acme/a#1:c', 'aikido-security[bot]', 'dev', '2026-01-02T00:00:00Z')],
    });
    await reroleComments(s.ctx, {}, NOW + 300_000);
    expect(roles(s.db)).toEqual({ 1: 'aikido', 2: 'aikido' });
  });
  it('pauses at the time budget with a cursor and a resumed run reaches the same final state', async () => {
    const full = setup(seed());
    await reroleComments(full.ctx, {}, NOW + 300_000);
    const s = setup(seed());
    let calls = 0;
    const tick = { now: NOW };
    const ctx = { ...s.ctx, now: () => (++calls > 12 ? NOW + 1_000_000 : tick.now) } as Ctx;
    const first = await reroleComments(ctx, {}, NOW + 300_000);
    expect(body(first)).toMatchObject({ status: 'partial' });
    let next = body(first).next;
    expect(next).toBeTruthy();
    for (let i = 0; i < 10 && next; i++) {
      const r = body(await reroleComments(s.ctx, { next }, NOW + 300_000));
      next = r.next;
    }
    expect(next).toBeNull();
    expect(s.db.rows('comments')).toEqual(full.db.rows('comments'));
    expect(s.db.rows('threads')).toEqual(full.db.rows('threads'));
    expect(s.db.rows('reply_classifications')).toEqual(full.db.rows('reply_classifications'));
  });
  it('rejects a bad cursor', async () => {
    const s = setup({});
    for (const next of ['x', { phase: 'nope' }, { phase: 'comments', after: 'a' }, { phase: 'threads', after: 5 }]) {
      const r = await reroleComments(s.ctx, { next }, NOW + 300_000);
      expect(r.statusCode).toBe(400);
      expect(r.body).toEqual({ error: 'invalid_request' });
    }
  });
});
