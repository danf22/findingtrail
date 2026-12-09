import type { Db, DbQuery, DbResult } from '../db';

type Rec = Record<string, unknown>;
const PK: Record<string, string> = { repos: 'full_name', github_installations: 'installation_id', webhook_deliveries: 'delivery_id' };
const same = (a: Rec, b: Rec, cols: string) => cols.split(',').every((c) => a[c] === b[c]);

/** In-memory backend with PostgREST-like insert/upsert (merge) semantics for the tables the Lambda writes. */
export function fakeDb(seed: Record<string, Rec[]> = {}, opts: { whoami?: unknown } = {}) {
  const tables: Record<string, Rec[]> = {};
  for (const [k, v] of Object.entries(seed)) tables[k] = v.map((r) => ({ ...r }));
  const writes: string[] = [];
  const rows = (t: string) => (tables[t] ??= []);

  function query<T>(run: (eqs: [string, unknown][]) => DbResult<T>): DbQuery<T> {
    const eqs: [string, unknown][] = [];
    const q: DbQuery<T> = {
      eq(c, v) {
        eqs.push([c, v]);
        return q;
      },
      then: (ok, bad) => Promise.resolve(run(eqs)).then(ok, bad),
    };
    return q;
  }
  const arr = (r: Rec | Rec[]) => (Array.isArray(r) ? r : [r]);

  const db: Db = {
    from(table) {
      return {
        select: () => query<Rec[]>((eqs) => ({ data: rows(table).filter((r) => eqs.every(([c, v]) => r[c] === v)).map((r) => ({ ...r })), error: null })),
        insert: (input) =>
          query<null>(() => {
            writes.push(`insert:${table}`);
            const pk = PK[table];
            for (const r of arr(input)) {
              if (pk && rows(table).some((x) => x[pk] === r[pk])) return { data: null, error: { message: 'duplicate' } };
              rows(table).push({ ...r });
            }
            return { data: null, error: null };
          }),
        upsert: (input, o) =>
          query<null>(() => {
            writes.push(`upsert:${table}`);
            for (const r of arr(input)) {
              const hit = rows(table).find((x) => same(x, r, o.onConflict));
              if (hit) Object.assign(hit, r);
              else rows(table).push({ ...r });
            }
            return { data: null, error: null };
          }),
        delete: () =>
          query<null>((eqs) => {
            writes.push(`delete:${table}`);
            tables[table] = rows(table).filter((r) => !eqs.every(([c, v]) => r[c] === v));
            return { data: null, error: null };
          }),
        update: (values) =>
          query<null>((eqs) => {
            writes.push(`update:${table}`);
            for (const r of rows(table)) if (eqs.every(([c, v]) => r[c] === v)) Object.assign(r, values);
            return { data: null, error: null };
          }),
      };
    },
    rpc: async (fn) => (fn === 'whoami' ? { data: opts.whoami ?? { is_admin: true }, error: null } : { data: null, error: { message: 'unknown' } }),
  };
  return { db, tables, writes, rows };
}
