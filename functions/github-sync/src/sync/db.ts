import type { Db } from '../db';
type Rec = Record<string, unknown>;
const BATCH = 200;
/** Rough request-size ceiling per write (JSON characters); keeps one upsert well below the backend's body limit. */
const BATCH_CHARS = 1_000_000;
/** Throws a body-free `db_error` when the backend rejects the call. */
export async function ok<T>(q: PromiseLike<{ data: T | null; error: unknown }>): Promise<T | null> {
  const r = await q;
  if (r.error) throw new Error('db_error');
  return r.data;
}
export async function upsertBatches(db: Db, table: string, rows: Rec[], onConflict: string): Promise<void> {
  let batch: Rec[] = [];
  let size = 0;
  for (const row of rows) {
    const n = JSON.stringify(row).length;
    if (batch.length > 0 && (batch.length >= BATCH || size + n > BATCH_CHARS)) {
      await ok(db.from(table).upsert(batch, { onConflict }));
      batch = [];
      size = 0;
    }
    batch.push(row);
    size += n;
  }
  if (batch.length > 0) await ok(db.from(table).upsert(batch, { onConflict }));
}
const PAGE = 1000;
/** Reads every row of a table in blocks of 1000, ordered by the given columns so pages are stable. */
export async function listAll(db: Db, table: string, orderBy: string[]): Promise<Rec[]> {
  const out: Rec[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = db.from(table).select('*');
    for (const col of orderBy) q = q.order(col);
    const data = await ok(q.range(from, from + PAGE - 1));
    if (!data) throw new Error('db_error');
    out.push(...data);
    if (data.length < PAGE) return out;
  }
}
