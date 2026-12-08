import type { Db } from '../db';
type Rec = Record<string, unknown>;
const BATCH = 200;
/** Throws a body-free `db_error` when the backend rejects the call. */
export async function ok<T>(q: PromiseLike<{ data: T | null; error: unknown }>): Promise<T | null> {
  const r = await q;
  if (r.error) throw new Error('db_error');
  return r.data;
}
export async function upsertBatches(db: Db, table: string, rows: Rec[], onConflict: string): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH) await ok(db.from(table).upsert(rows.slice(i, i + BATCH), { onConflict }));
}
