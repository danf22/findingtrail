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
/**
 * Tables whose rows carry GitHub text (comment bodies, PR titles, file paths). The Amplify managed firewall blocks
 * request bodies that look like XSS, path traversal or SSRF, which security findings quote all the time, so these
 * rows travel base64-encoded to public.service_upsert_b64 (see migrations/20260112000000_service_upsert_b64.sql).
 */
export const ENCODED_TABLES = new Set(['comments', 'threads', 'pull_requests', 'chat_messages']);
export const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
/** Updates one row by id with base64 JSON values (public.service_update_b64): for text that may quote attacks. */
export async function updateEncoded(db: Db, table: 'chat_conversations' | 'ai_runs', id: string, values: Rec): Promise<void> {
  await ok(db.rpc('service_update_b64', { p_table: table, p_id: id, p_values: b64(values) }));
}
async function writeBatch(db: Db, table: string, batch: Rec[], onConflict: string): Promise<void> {
  if (!ENCODED_TABLES.has(table)) {
    await ok(db.from(table).upsert(batch, { onConflict }));
    return;
  }
  // The function takes its column list from the first row, like a PostgREST upsert: send one call per key set so a
  // row never gets NULL for a column it did not mean to set.
  const groups = new Map<string, Rec[]>();
  for (const row of batch) {
    const key = Object.keys(row).sort().join(',');
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const group of groups.values()) {
    const p_rows = b64(group);
    await ok(db.rpc('service_upsert_b64', { p_table: table, p_conflict: onConflict, p_rows }));
  }
}
export async function upsertBatches(db: Db, table: string, rows: Rec[], onConflict: string): Promise<void> {
  let batch: Rec[] = [];
  let size = 0;
  for (const row of rows) {
    const n = JSON.stringify(row).length;
    if (batch.length > 0 && (batch.length >= BATCH || size + n > BATCH_CHARS)) {
      await writeBatch(db, table, batch, onConflict);
      batch = [];
      size = 0;
    }
    batch.push(row);
    size += n;
  }
  if (batch.length > 0) await writeBatch(db, table, batch, onConflict);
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
