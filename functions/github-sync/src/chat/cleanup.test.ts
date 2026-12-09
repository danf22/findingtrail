import { describe, expect, it } from 'vitest';
import { createHandler, type Deps } from '../handler';
import type { Db } from '../db';

describe('chat_cleanup scheduled task', () => {
  const make = (rpc: Db['rpc']) => {
    const calls: string[] = [];
    const logs: Record<string, unknown>[] = [];
    const db = { from: () => { throw new Error('unused'); }, rpc: (fn: string, a?: Record<string, unknown>) => (calls.push(fn), rpc(fn, a)) } as unknown as Db;
    const deps: Deps = {
      secrets: async () => { throw new Error('secrets must not be needed'); },
      service: async () => db,
      user: async () => db,
      fetch,
      appSlug: 'x',
      now: () => 0,
      log: (e) => logs.push(e),
    };
    return { handler: createHandler(deps), calls, logs };
  };
  it('purges expired chat rows through the service role without reading secrets', async () => {
    const t = make(async () => ({ data: 7, error: null }));
    const r = await t.handler({ source: 'aws.scheduler', task: 'chat_cleanup' });
    expect(r.statusCode).toBe(200);
    expect(t.calls).toEqual(['chat_purge_expired']);
    expect(t.logs.find((l) => l.event === 'chat_cleanup')).toMatchObject({ removed: 7 });
  });
  it('answers 500 when the purge fails', async () => {
    const t = make(async () => ({ data: null, error: { message: 'x' } }));
    expect((await t.handler({ source: 'aws.scheduler', task: 'chat_cleanup' })).statusCode).toBe(500);
  });
});
